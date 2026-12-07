#!/usr/bin/env python3
"""
Анализ JSON-журнала Campus Parking (семинар 14). Только стандартная библиотека.

  python sli_report.py sli      --log logs/app.jsonl --route '/api/v1/points/{point_id}/walking-route' [--since ISO --until ISO]
  python sli_report.py timeline --log logs/app.jsonl --route '/api/v1/points/{point_id}/walking-route' --bucket-sec 30
  python sli_report.py alerts   --log logs/app.jsonl --route '/api/v1/points/{point_id}/walking-route' --window-min 5
  python sli_report.py trace    --log logs/app.jsonl --request-id <id>

--route — подстрока поля route (шаблон пути FastAPI). Уточните по своему коду.
Время ISO в UTC, например 2026-12-07T10:15:00Z.
"""
import argparse
import json
import math
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone


def parse_ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)


def load(path):
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                r = json.loads(line)
                r["_t"] = parse_ts(r["ts"])
                rows.append(r)
            except (ValueError, KeyError):
                continue
    return rows


def http_rows(rows, route, since=None, until=None):
    out = []
    for r in rows:
        if r.get("event") != "http_request":
            continue
        if route and route not in r.get("route", ""):
            continue
        if since and r["_t"] < since:
            continue
        if until and r["_t"] > until:
            continue
        out.append(r)
    return out


def pct(values, q):
    if not values:
        return float("nan")
    v = sorted(values)
    k = max(0, math.ceil(q * len(v)) - 1)
    return v[k]


def sli(rows, latency_ms):
    """Допустимые события — все запросы, кроме 4xx (ошибки клиента).
    Хорошее событие — статус < 400 и время <= latency_ms."""
    valid = [r for r in rows if not (400 <= r["status"] < 500)]
    good = [r for r in valid if r["status"] < 400 and r["duration_ms"] <= latency_ms]
    return len(good), len(valid)


def cmd_sli(a):
    rows = http_rows(load(a.log), a.route, a.since and parse_ts(a.since),
                     a.until and parse_ts(a.until))
    if not rows:
        sys.exit("Нет записей http_request для заданных условий")
    good, valid = sli(rows, a.latency_ms)
    ratio = good / valid if valid else float("nan")
    d = [r["duration_ms"] for r in rows]
    print(f"Окно: {min(r['_t'] for r in rows).isoformat()} .. {max(r['_t'] for r in rows).isoformat()}")
    print(f"Запросов всего: {len(rows)}; допустимых (без 4xx): {valid}; хороших: {good}")
    print(f"Статусы: {dict(sorted(Counter(r['status'] for r in rows).items()))}")
    print(f"Время, мс: p50={pct(d,.5):.1f}  p95={pct(d,.95):.1f}  max={max(d):.1f}")
    print(f"SLI = {good}/{valid} = {ratio*100:.2f}%  (порог времени {a.latency_ms:g} мс)")
    ok = ratio >= a.slo
    budget = valid * (1 - a.slo)
    bad = valid - good
    print(f"SLO = {a.slo*100:.2f}% -> {'ДОСТИГНУТ' if ok else 'НЕ ДОСТИГНУТ'}; "
          f"допустимо плохих: {budget:.1f}, фактически: {bad}")


def cmd_timeline(a):
    rows = http_rows(load(a.log), a.route, a.since and parse_ts(a.since),
                     a.until and parse_ts(a.until))
    if not rows:
        sys.exit("Нет записей")
    t0 = min(r["_t"] for r in rows)
    b = {}
    for r in rows:
        k = int((r["_t"] - t0).total_seconds() // a.bucket_sec)
        b.setdefault(k, []).append(r)
    print("начало_интервала_UTC      запросов  5xx  доля5xx  p95_мс  статусы")
    for k in sorted(b):
        g = b[k]
        e = sum(1 for r in g if r["status"] >= 500)
        p95 = pct([r["duration_ms"] for r in g], .95)
        st = dict(sorted(Counter(r["status"] for r in g).items()))
        start = (t0 + timedelta(seconds=k * a.bucket_sec)).strftime("%H:%M:%S")
        print(f"{start:<24}  {len(g):>7}  {e:>3}  {e/len(g)*100:6.1f}%  {p95:6.1f}  {st}")


def cmd_alerts(a):
    rows = load(a.log)
    end = parse_ts(a.until) if a.until else max(r["_t"] for r in rows)
    start = end - timedelta(minutes=a.window_min)
    w = http_rows(rows, a.route, start, end)
    print(f"Окно оценки: {start.isoformat()} .. {end.isoformat()}  (запросов: {len(w)})")
    n = len(w)
    e5 = sum(1 for r in w if r["status"] >= 500)
    share = e5 / n if n else 0
    a1 = n >= a.min_requests and share > 0.05
    print(f"[A1 доля 5xx > 5%, >= {a.min_requests} запросов] доля={share*100:.1f}% ({e5}/{n}) -> "
          f"{'СРАБОТАЛО (critical)' if a1 else 'не сработало'}")
    p95 = pct([r["duration_ms"] for r in w], .95)
    a2 = n >= a.min_requests and p95 > a.latency_ms
    print(f"[A2 p95 > {a.latency_ms:g} мс] p95={p95:.1f} мс -> "
          f"{'СРАБОТАЛО (warning)' if a2 else 'не сработало'}")
    c503 = sum(1 for r in w if r["status"] == 503)
    a3 = c503 > 0
    print(f"[A3 любой HTTP 503 на маршруте] 503={c503} -> "
          f"{'СРАБОТАЛО (critical)' if a3 else 'не сработало'}")


def cmd_trace(a):
    rows = [r for r in load(a.log) if r.get("request_id") == a.request_id]
    if not rows:
        sys.exit("Записей с таким request_id нет")
    for r in sorted(rows, key=lambda x: x["_t"]):
        r.pop("_t")
        print(json.dumps(r, ensure_ascii=False))


def main():
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name, fn in (("sli", cmd_sli), ("timeline", cmd_timeline),
                     ("alerts", cmd_alerts), ("trace", cmd_trace)):
        s = sub.add_parser(name)
        s.add_argument("--log", default="logs/app.jsonl")
        s.add_argument("--route", default="/api/v1/points/{point_id}/walking-route")
        s.add_argument("--since")
        s.add_argument("--until")
        s.add_argument("--latency-ms", type=float, default=1000.0)
        s.add_argument("--slo", type=float, default=0.99)
        s.add_argument("--bucket-sec", type=int, default=30)
        s.add_argument("--window-min", type=int, default=5)
        s.add_argument("--min-requests", type=int, default=10)
        s.add_argument("--request-id")
        s.set_defaults(fn=fn)
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
