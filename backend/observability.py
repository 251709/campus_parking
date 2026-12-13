"""
Campus Parking — журналирование и метрики (семинар 14).

Подключение в backend (один раз, при создании приложения FastAPI):

    from observability import setup_logging, install
    setup_logging()
    app = FastAPI(...)
    install(app)

Что даёт модуль:
  * JSON-журнал (одна запись = одна строка): ts, level, component, event,
    request_id, operation, result, duration_ms, error{type,message}.
  * Сквозной request_id (заголовок X-Request-ID принимается или создаётся).
  * Маскирование чувствительных полей (пароли, токены, ключи, e-mail, телефоны).
  * Метрики Prometheus на GET /metrics.
  * Контекстный менеджер dependency_call() для обращений к SQLite / Valhalla / файлам.

Переменные окружения:
  CAMPUS_PARKING_LOG_LEVEL  (по умолчанию INFO)
  CAMPUS_PARKING_LOG_FILE   (по умолчанию ./logs/app.jsonl)
"""
from __future__ import annotations

import contextvars
import json
import logging
import logging.handlers
import os
import re
import sys
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from prometheus_client import (CONTENT_TYPE_LATEST, Counter, Gauge, Histogram,
                               generate_latest)
from starlette.exceptions import HTTPException as StarletteHTTPException

# --------------------------------------------------------------------------
# Контекст запроса
# --------------------------------------------------------------------------
request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar(
    "request_id", default="-")

# --------------------------------------------------------------------------
# Маскирование конфиденциальных данных
# --------------------------------------------------------------------------
_SENSITIVE_KEY = re.compile(
    r"(pass(word|wd)?|secret|token|api[_-]?key|authorization|cookie|"
    r"e-?mail|phone|tel|session)", re.I)
_SENSITIVE_QS = re.compile(
    r"([?&](?:pass(?:word|wd)?|secret|token|api[_-]?key|key|email|phone)=)[^&\s]*",
    re.I)
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
MASK = "***"


def _scrub_value(value):
    if isinstance(value, str):
        value = _SENSITIVE_QS.sub(r"\1" + MASK, value)
        value = _EMAIL.sub(MASK, value)
        return value
    return value


def redact(obj):
    """Рекурсивно маскирует значения по «опасным» ключам и шаблонам в строках."""
    if isinstance(obj, dict):
        return {k: (MASK if _SENSITIVE_KEY.search(str(k)) else redact(v))
                for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [redact(v) for v in obj]
    return _scrub_value(obj)


# --------------------------------------------------------------------------
# Формат записей
# --------------------------------------------------------------------------
class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        ts = datetime.fromtimestamp(record.created, tz=timezone.utc)
        payload = {
            "ts": ts.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "level": record.levelname,
            "component": record.name,
            "event": record.getMessage(),
            "request_id": request_id_var.get(),
        }
        fields = getattr(record, "fields", None)
        if fields:
            payload.update(redact(fields))
        if record.exc_info and record.exc_info[0] is not None:
            payload.setdefault("error", {
                "type": record.exc_info[0].__name__,
                "message": _scrub_value(str(record.exc_info[1]))[:500],
            })
        return json.dumps(payload, ensure_ascii=False, default=str)


def setup_logging() -> None:
    """Идемпотентная настройка: файл с ротацией + stderr."""
    root = logging.getLogger("campus_parking")
    if getattr(root, "_cp_configured", False):
        return
    level = os.getenv("CAMPUS_PARKING_LOG_LEVEL", "INFO").upper()
    path = os.getenv("CAMPUS_PARKING_LOG_FILE", "./logs/app.jsonl")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    fmt = JsonFormatter()
    fh = logging.handlers.RotatingFileHandler(
        path, maxBytes=5_000_000, backupCount=5, encoding="utf-8")
    sh = logging.StreamHandler(sys.stderr)
    for h in (fh, sh):
        h.setFormatter(fmt)
        root.addHandler(h)
    root.setLevel(level)
    root.propagate = False
    root._cp_configured = True  # type: ignore[attr-defined]


def log_event(component: str, level: int, event: str, **fields) -> None:
    """Короткий способ писать структурированные записи из кода сценария."""
    logging.getLogger(f"campus_parking.{component}").log(
        level, event, extra={"fields": fields})


# --------------------------------------------------------------------------
# Метрики
# --------------------------------------------------------------------------
HTTP_REQUESTS = Counter(
    "http_requests_total", "Количество HTTP-запросов",
    ["method", "route", "status"])
HTTP_DURATION = Histogram(
    "http_request_duration_seconds", "Время обработки запроса, с",
    ["method", "route"],
    buckets=(0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0))
HTTP_IN_PROGRESS = Gauge(
    "http_requests_in_progress", "Запросов в обработке сейчас")
DEP_CALLS = Counter(
    "dependency_calls_total", "Обращения к зависимостям",
    ["dependency", "result"])
DEP_DURATION = Histogram(
    "dependency_call_duration_seconds", "Длительность обращений к зависимостям, с",
    ["dependency"], buckets=(0.005, 0.01, 0.05, 0.1, 0.5, 1.0, 5.0))


@contextmanager
def dependency_call(name: str, operation: str = ""):
    """
    with dependency_call("sqlite", "select_route"):
        row = conn.execute(...).fetchone()
    Пишет метрику и запись журнала (DEBUG при успехе, ERROR при сбое).
    """
    t0 = time.perf_counter()
    try:
        yield
    except Exception as exc:
        dt = time.perf_counter() - t0
        DEP_CALLS.labels(name, "error").inc()
        DEP_DURATION.labels(name).observe(dt)
        logging.getLogger("campus_parking.dependency").error(
            "dependency_failed",
            extra={"fields": {"dependency": name, "operation": operation,
                              "result": "error",
                              "duration_ms": round(dt * 1000, 1)}},
            exc_info=True)
        raise
    else:
        dt = time.perf_counter() - t0
        DEP_CALLS.labels(name, "ok").inc()
        DEP_DURATION.labels(name).observe(dt)
        logging.getLogger("campus_parking.dependency").debug(
            "dependency_ok",
            extra={"fields": {"dependency": name, "operation": operation,
                              "result": "ok",
                              "duration_ms": round(dt * 1000, 1)}})


# --------------------------------------------------------------------------
# Подключение к FastAPI
# --------------------------------------------------------------------------
def _route_template(request: Request) -> str:
    route = request.scope.get("route")
    return getattr(route, "path", None) or "unmatched"


def install(app: FastAPI) -> None:
    http_log = logging.getLogger("campus_parking.http")

    @app.exception_handler(StarletteHTTPException)
    async def _http_exc(request: Request, exc: StarletteHTTPException):
        # фиксируем причину (detail) — по ней локализуется 503/404/500
        lvl = logging.ERROR if exc.status_code >= 500 else logging.WARNING
        http_log.log(lvl, "http_error", extra={"fields": {
            "operation": f"{request.method} {_route_template(request)}",
            "result": "error", "status": exc.status_code,
            "error": {"type": "HTTPException", "message": str(exc.detail)[:300]},
        }})
        return JSONResponse({"detail": exc.detail},
                            status_code=exc.status_code,
                            headers=getattr(exc, "headers", None))

    @app.middleware("http")
    async def _observe(request: Request, call_next):
        rid = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:16]
        token = request_id_var.set(rid)
        HTTP_IN_PROGRESS.inc()
        t0 = time.perf_counter()
        status, error = 500, None
        try:
            response = await call_next(request)
            status = response.status_code
        except Exception as exc:  # непредвиденная ошибка
            error = {"type": type(exc).__name__,
                     "message": _scrub_value(str(exc))[:300]}
            response = JSONResponse(
                {"detail": "internal error", "request_id": rid}, status_code=500)
        finally:
            dt = time.perf_counter() - t0
            HTTP_IN_PROGRESS.dec()
        route = _route_template(request)
        HTTP_REQUESTS.labels(request.method, route, str(status)).inc()
        HTTP_DURATION.labels(request.method, route).observe(dt)
        fields = {
            "operation": f"{request.method} {route}",
            "method": request.method, "route": route,
            "path": _scrub_value(request.url.path), "status": status,
            "result": "ok" if status < 400 else
                      ("client_error" if status < 500 else "error"),
            "duration_ms": round(dt * 1000, 1),
        }
        if error:
            fields["error"] = error
        lvl = (logging.DEBUG if route == "/metrics" else
               logging.ERROR if status >= 500 else
               logging.WARNING if status >= 400 else logging.INFO)
        http_log.log(lvl, "http_request", extra={"fields": fields})
        response.headers["X-Request-ID"] = rid
        request_id_var.reset(token)
        return response

    @app.get("/metrics", include_in_schema=False)
    def _metrics() -> Response:
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
