#!/usr/bin/env python3
"""
Генератор учебной нагрузки: шлёт N запросов к URL, пишет CSV и краткий итог.
  python probe.py --url "http://127.0.0.1:8000/api/v1/points/1/walking-route?parking_id=77" -n 60 --interval 0.5 --label normal
Только стандартная библиотека.
"""
import argparse
import csv
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--url", required=True)
    p.add_argument("-n", type=int, default=50)
    p.add_argument("--interval", type=float, default=0.5)
    p.add_argument("--label", default="run")
    p.add_argument("--out", default=None)
    a = p.parse_args()
    out = a.out or f"probe_{a.label}.csv"
    rows = []
    for _ in range(a.n):
        rid = uuid.uuid4().hex[:16]
        req = urllib.request.Request(a.url, headers={"X-Request-ID": rid})
        t0 = time.perf_counter()
        ts = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                status = r.status
                r.read()
        except urllib.error.HTTPError as e:
            status = e.code
        except Exception:
            status = 0  # сеть/таймаут
        dt = (time.perf_counter() - t0) * 1000
        rows.append((ts, rid, status, round(dt, 1), a.label))
        time.sleep(a.interval)
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["ts", "request_id", "status", "duration_ms", "label"])
        w.writerows(rows)
    ok = sum(1 for r in rows if 200 <= r[2] < 400)
    print(f"{a.label}: {len(rows)} запросов, успешных {ok}, "
          f"статусы: { {s: sum(1 for r in rows if r[2]==s) for s in sorted({r[2] for r in rows})} }; CSV: {out}")


if __name__ == "__main__":
    main()
