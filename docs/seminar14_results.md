# Seminar 14: route mismatch drill

## Phase times (UTC; captured with `date -u`)
- before: start `2026-12-07T09:13:28Z`, end `2026-12-07T09:14:00Z`
- during: start `2026-12-07T09:14:18Z`, end `2026-12-07T09:14:50Z`
- after: start `2026-12-07T09:15:05Z`, end `2026-12-07T09:16:30Z`
- Alerts cutoff (during end + 30 seconds): `2026-12-07T09:15:20Z`

## Route endpoint coordinates
- Before rebuild: `[37.510999999999996, 55.71]`
- After rebuild: `[37.520999999999994, 55.71]`

## Probe: before

```text
before: 60 запросов, успешных 60, статусы: {200: 60}; CSV: probe_before.csv
```

## Probe: during

```text
during: 60 запросов, успешных 0, статусы: {503: 60}; CSV: probe_during.csv
```

## Probe: after

```text
after: 60 запросов, успешных 60, статусы: {200: 60}; CSV: probe_after.csv
```

## Timeline command output

```text
начало_интервала_UTC      запросов  5xx  доля5xx  p95_мс  статусы
09:13:29                       58    0     0.0%    16.1  {200: 58}
09:13:59                       21   19    90.5%    25.0  {200: 2, 503: 19}
09:14:29                       41   41   100.0%     8.9  {503: 41}
09:15:29                        1    0     0.0%    30.8  {200: 1}
09:15:59                       58    0     0.0%     8.7  {200: 58}
09:16:29                        1    0     0.0%     9.6  {200: 1}
```

## Alerts command

`python scripts/sli_report.py alerts --log logs/drill.jsonl --window-min 5 --until 2026-12-07T09:15:20Z`

Alerts output

```text
Окно оценки: 2026-12-07T09:10:20+00:00 .. 2026-12-07T09:15:20+00:00  (запросов: 120)
[A1 доля 5xx > 5%, >= 10 запросов] доля=50.0% (60/120) -> СРАБОТАЛО (critical)
[A2 p95 > 1000 мс] p95=9.3 мс -> не сработало
[A3 любой HTTP 503 на маршруте] 503=60 -> СРАБОТАЛО (critical)
```

## SLI command output

```text
Окно: 2026-12-07T09:13:29.108000+00:00 .. 2026-12-07T09:16:29.520000+00:00
Запросов всего: 180; допустимых (без 4xx): 180; хороших: 120
Статусы: {200: 120, 503: 60}
Время, мс: p50=6.6  p95=9.3  max=30.8
SLI = 120/180 = 66.67%  (порог времени 1000 мс)
SLO = 99.00% -> НЕ ДОСТИГНУТ; допустимо плохих: 1.8, фактически: 60
```

## Trace command

`python scripts/sli_report.py trace --log logs/drill.jsonl --request-id b6c644e7bf5c4e6d`

Trace output

```text
{"ts": "2026-12-07T09:14:19.230Z", "level": "ERROR", "component": "campus_parking.routes", "event": "route_data_mismatch", "request_id": "b6c644e7bf5c4e6d", "parking_id": "77", "result": "error", "sqlite_source_digest": "dd1f7af459b8ae33a8f3713ba6d17440b9e203d5d86beb5f4367d3ab1dc4f990", "current_source_digest": "7e90a4af4f64a0b55b99f73badf6116788b2f6d7e12f52acfa8a19e6180ee695"}
{"ts": "2026-12-07T09:14:19.231Z", "level": "ERROR", "component": "campus_parking.dependency", "event": "dependency_failed", "request_id": "b6c644e7bf5c4e6d", "dependency": "sqlite", "operation": "select_route", "result": "error", "duration_ms": 25.3, "error": {"type": "HTTPException", "message": "503: База маршрутов устарела. Запустите backend/run_routes.py."}}
{"ts": "2026-12-07T09:14:19.232Z", "level": "ERROR", "component": "campus_parking.http", "event": "http_error", "request_id": "b6c644e7bf5c4e6d", "operation": "GET /api/v1/points/{point_id}/walking-route", "result": "error", "status": 503, "error": {"type": "HTTPException", "message": "База маршрутов устарела. Запустите backend/run_routes.py."}}
{"ts": "2026-12-07T09:14:19.233Z", "level": "ERROR", "component": "campus_parking.http", "event": "http_request", "request_id": "b6c644e7bf5c4e6d", "operation": "GET /api/v1/points/{point_id}/walking-route", "method": "GET", "route": "/api/v1/points/{point_id}/walking-route", "path": "/api/v1/points/1/walking-route", "status": 503, "result": "error", "duration_ms": 28.5}
```

## Two http_request rows with status 200

```jsonl
{"ts": "2026-12-07T09:13:29.108Z", "level": "INFO", "component": "campus_parking.http", "event": "http_request", "request_id": "fb79d948af2b40b8", "operation": "GET /api/v1/points/{point_id}/walking-route", "method": "GET", "route": "/api/v1/points/{point_id}/walking-route", "path": "/api/v1/points/1/walking-route", "status": 200, "result": "ok", "duration_ms": 21.9}
{"ts": "2026-12-07T09:13:29.661Z", "level": "INFO", "component": "campus_parking.http", "event": "http_request", "request_id": "cd6dad64c9554ef4", "operation": "GET /api/v1/points/{point_id}/walking-route", "method": "GET", "route": "/api/v1/points/{point_id}/walking-route", "path": "/api/v1/points/1/walking-route", "status": 200, "result": "ok", "duration_ms": 22.1}
```

## Two route_served rows

```jsonl
{"ts": "2026-12-07T09:13:29.107Z", "level": "INFO", "component": "campus_parking.routes", "event": "route_served", "request_id": "fb79d948af2b40b8", "operation": "get_route", "parking_id": "77", "result": "ok"}
{"ts": "2026-12-07T09:13:29.643Z", "level": "INFO", "component": "campus_parking.routes", "event": "route_served", "request_id": "cd6dad64c9554ef4", "operation": "get_route", "parking_id": "77", "result": "ok"}
```

## Two route_data_mismatch rows

```jsonl
{"ts": "2026-12-07T09:14:19.230Z", "level": "ERROR", "component": "campus_parking.routes", "event": "route_data_mismatch", "request_id": "b6c644e7bf5c4e6d", "parking_id": "77", "result": "error", "sqlite_source_digest": "dd1f7af459b8ae33a8f3713ba6d17440b9e203d5d86beb5f4367d3ab1dc4f990", "current_source_digest": "7e90a4af4f64a0b55b99f73badf6116788b2f6d7e12f52acfa8a19e6180ee695"}
{"ts": "2026-12-07T09:14:19.759Z", "level": "ERROR", "component": "campus_parking.routes", "event": "route_data_mismatch", "request_id": "9fc1369ad0ab420c", "parking_id": "77", "result": "error", "sqlite_source_digest": "dd1f7af459b8ae33a8f3713ba6d17440b9e203d5d86beb5f4367d3ab1dc4f990", "current_source_digest": "7e90a4af4f64a0b55b99f73badf6116788b2f6d7e12f52acfa8a19e6180ee695"}
```

## Two http_error rows with status 503

```jsonl
{"ts": "2026-12-07T09:14:19.232Z", "level": "ERROR", "component": "campus_parking.http", "event": "http_error", "request_id": "b6c644e7bf5c4e6d", "operation": "GET /api/v1/points/{point_id}/walking-route", "result": "error", "status": 503, "error": {"type": "HTTPException", "message": "База маршрутов устарела. Запустите backend/run_routes.py."}}
{"ts": "2026-12-07T09:14:19.762Z", "level": "ERROR", "component": "campus_parking.http", "event": "http_error", "request_id": "9fc1369ad0ab420c", "operation": "GET /api/v1/points/{point_id}/walking-route", "result": "error", "status": 503, "error": {"type": "HTTPException", "message": "База маршрутов устарела. Запустите backend/run_routes.py."}}
```

## GET /metrics fragment

```text
GET /metrics: HTTP 200
# HELP http_requests_total Количество HTTP-запросов
# TYPE http_requests_total counter
http_requests_total{method="GET",route="/api/v1/points/{point_id}/walking-route",status="200"} 60.0
# HELP dependency_calls_total Обращения к зависимостям
# TYPE dependency_calls_total counter
dependency_calls_total{dependency="sqlite",result="ok"} 60.0
```
