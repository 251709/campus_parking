import json
import sys
import tempfile
import unittest
from importlib import import_module
from pathlib import Path
from unittest.mock import patch

# Load the same modules as a server started from the backend directory.
BACKEND = Path(__file__).resolve().parents[2] / "backend"
sys.path.insert(0, str(BACKEND))
routes = import_module("routes")
app = import_module("main").app


async def get(path):
    """Call the actual ASGI app without starting a listening server."""
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "query_string": b"",
        "headers": [],
    }
    events = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(event):
        events.append(event)

    await app(scope, receive, send)
    start = next(event for event in events if event["type"] == "http.response.start")
    body = b"".join(event.get("body", b"") for event in events
                    if event["type"] == "http.response.body")
    return start["status"], dict(start["headers"]), body


class PointsApiTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.points_file = Path(directory.name) / "points.json"
        path_override = patch.object(routes, "POINTS_FILE_PATH", str(self.points_file))
        path_override.start()
        self.addCleanup(path_override.stop)

    async def test_serves_points_from_json_file(self):
        points = [{"id": 7, "kind": "Кампус", "coords": [37.6, 55.7]}]
        self.points_file.write_text(json.dumps(points, ensure_ascii=False), encoding="utf-8")

        status, headers, body = await get("/api/v1/points")

        self.assertEqual(status, 200)
        self.assertEqual(headers[b"content-type"].split(b";", 1)[0], b"application/json")
        self.assertEqual(json.loads(body), points)

    async def test_missing_points_file_returns_error(self):
        status, _, body = await get("/api/v1/points")

        self.assertEqual(status, 500)
        self.assertIn("не найден", json.loads(body)["detail"])

    async def test_unknown_path_does_not_prevent_serving_points(self):
        self.points_file.write_text("[]", encoding="utf-8")

        unknown_status, _, _ = await get("/api/v1/unknown")
        points_status, _, points_body = await get("/api/v1/points")

        self.assertEqual(unknown_status, 404)
        self.assertEqual(points_status, 200)
        self.assertEqual(json.loads(points_body), [])

    async def test_invalid_points_file_returns_error(self):
        self.points_file.write_text("[", encoding="utf-8")

        status, headers, body = await get("/api/v1/points")

        self.assertEqual(status, 500, f"Ответ с повреждёнными данными: {body!r}")
        self.assertEqual(headers[b"content-type"].split(b";", 1)[0], b"application/json")
        self.assertTrue(json.loads(body)["detail"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
