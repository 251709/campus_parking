#!/usr/bin/env python3
"""Verify the HTTP app and route-data mismatch recovery using isolated fixtures."""
import json
import math
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
sys.path.insert(0, str(ROOT_DIR / "scripts"))

from drill_setup import _build_database, _write_fixtures


def _request(url, expected, headers=None):
    request = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            status, response_headers, body = response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        status, response_headers, body = error.code, error.headers, error.read()
    if status != expected:
        raise AssertionError(f"{url}: expected HTTP {expected}, got {status}: {body[:300]!r}")
    return response_headers, body


def _wait_for_server(base_url, process):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Uvicorn exited early with status {process.returncode}")
        try:
            _request(f"{base_url}/", 200)
            return
        except (OSError, urllib.error.URLError, AssertionError):
            time.sleep(0.1)
    raise TimeoutError("Uvicorn did not become ready within 15 seconds")


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _coordinates_match(actual, expected):
    return all(
        math.isclose(value, target, rel_tol=0, abs_tol=1e-9)
        for value, target in zip(actual, expected)
    )


def main():
    with tempfile.TemporaryDirectory(prefix="campus-parking-smoke-") as directory:
        root = Path(directory)
        data_dir = root / "data"
        data_dir.mkdir()
        log_path = root / "app.jsonl"
        server_output = root / "server-output.txt"
        _write_fixtures(data_dir)
        _build_database(data_dir)

        port = _free_port()
        base_url = f"http://127.0.0.1:{port}"
        env = os.environ.copy()
        env["CAMPUS_PARKING_DATA_DIR"] = str(data_dir)
        env["CAMPUS_PARKING_LOG_FILE"] = str(log_path)
        with server_output.open("w", encoding="utf-8") as output:
            process = subprocess.Popen(
                [
                    sys.executable, "-m", "uvicorn", "main:app",
                    "--app-dir", str(BACKEND_DIR),
                    "--host", "127.0.0.1", "--port", str(port),
                ],
                cwd=ROOT_DIR,
                env=env,
                stdout=output,
                stderr=subprocess.STDOUT,
            )
            try:
                _wait_for_server(base_url, process)

                _, page = _request(f"{base_url}/", 200)
                assert b"<html" in page.lower()
                _, points_body = _request(f"{base_url}/api/v1/points", 200)
                assert len(json.loads(points_body)) == 2
                _, grouped_body = _request(
                    f"{base_url}/api/v1/parking-zones/by-object", 200
                )
                assert set(json.loads(grouped_body)["parkingsByObjectId"]) == {"1", "2"}

                route_url = f"{base_url}/api/v1/points/1/walking-route?parking_id=77"
                request_id = "seminar16-smoke-route"
                headers, route_body = _request(
                    route_url, 200, {"X-Request-ID": request_id}
                )
                assert headers["X-Request-ID"] == request_id
                original_route = json.loads(route_body)
                assert _coordinates_match(
                    original_route["geometry"]["coordinates"][-1], [37.511, 55.71]
                )

                points_path = data_dir / "points.json"
                points = json.loads(points_path.read_text(encoding="utf-8"))
                points[0]["entranceCoords"][0] += 0.01
                points_path.write_text(
                    json.dumps(points, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
                mismatch_id = "seminar16-smoke-mismatch"
                _request(route_url, 503, {"X-Request-ID": mismatch_id})
                assert any(
                    row.get("event") == "route_data_mismatch"
                    and row.get("request_id") == mismatch_id
                    for row in map(json.loads, log_path.read_text(encoding="utf-8").splitlines())
                )

                _build_database(data_dir)
                _, rebuilt_body = _request(route_url, 200)
                rebuilt = json.loads(rebuilt_body)
                assert _coordinates_match(
                    rebuilt["geometry"]["coordinates"][-1], [37.521, 55.71]
                )

                _, metrics = _request(f"{base_url}/metrics", 200)
                assert b"http_requests_total" in metrics
                assert b"dependency_calls_total" in metrics
                print("OK: site, points, grouped parking, route, mismatch 503, rebuild, and /metrics")
            finally:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)


if __name__ == "__main__":
    main()
