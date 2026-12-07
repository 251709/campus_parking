import importlib
import logging
import sys
from pathlib import Path

import pytest


BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


@pytest.fixture
def api_client(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    monkeypatch.setenv("CAMPUS_PARKING_LOG_FILE", str(tmp_path / "app.jsonl"))
    logger = logging.getLogger("campus_parking")
    previous_handlers = logger.handlers[:]
    previous_level = logger.level
    previous_propagate = logger.propagate
    previous_configured = getattr(logger, "_cp_configured", None)
    for handler in previous_handlers:
        logger.removeHandler(handler)
    if hasattr(logger, "_cp_configured"):
        del logger._cp_configured

    import main

    main = importlib.reload(main)
    try:
        with TestClient(main.app) as client:
            yield client
    finally:
        for handler in logger.handlers[:]:
            logger.removeHandler(handler)
            handler.close()
        for handler in previous_handlers:
            logger.addHandler(handler)
        logger.setLevel(previous_level)
        logger.propagate = previous_propagate
        if previous_configured is not None:
            logger._cp_configured = previous_configured
        elif hasattr(logger, "_cp_configured"):
            del logger._cp_configured


def test_query_secrets_are_not_written_to_json_log(api_client, tmp_path):
    response = api_client.get("/api/v1/points?password=abc123&token=xyz")

    assert response.status_code == 200
    log = (tmp_path / "app.jsonl").read_text(encoding="utf-8")
    assert "abc123" not in log
    assert "xyz" not in log


def test_request_id_header_and_metrics_endpoint(api_client):
    response = api_client.get(
        "/api/v1/points", headers={"X-Request-ID": "observability-test"}
    )
    metrics = api_client.get("/metrics")

    assert response.headers["X-Request-ID"] == "observability-test"
    assert metrics.status_code == 200
    assert "http_requests_total" in metrics.text
