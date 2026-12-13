#!/usr/bin/env python3
"""Create or rebuild the Seminar 14 route drill fixture in a temporary directory."""
import argparse
import json
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch


ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import run_routes
import walking


def _fixture_points():
    return [
        {
            "id": point_id,
            "coords": [37.5, 55.7],
            "entranceCoords": [37.51 + point_id * 0.001, 55.71],
        }
        for point_id in (1, 2)
    ]


def _fixture_parking_zones():
    return {
        "searchArea": "circle",
        "searchRadiusMeters": 500,
        "objectIds": [1, 2],
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "LineString",
                    "coordinates": [[37.5, 55.7], [37.51, 55.7]],
                },
                "properties": {
                    "objectIds": [1, 2],
                    "attributes": {"ID": 77, "Tariffs": []},
                },
            }
        ],
    }


def _fake_valhalla_route(origin, destination):
    return {
        "geometry": {
            "type": "LineString",
            "coordinates": [origin, destination],
        },
        "distanceMeters": 123.4,
        "durationSeconds": 98.7,
        "distanceType": "walking",
    }


def _temporary_directory(path):
    path = path.expanduser().resolve()
    temp_root = Path(tempfile.gettempdir()).resolve()
    if path == temp_root or temp_root not in path.parents:
        raise ValueError(f"Drill data directory must be below {temp_root}")
    return path


def _write_fixtures(data_dir):
    (data_dir / "points.json").write_text(
        json.dumps(_fixture_points(), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (data_dir / "parking_zones_api.json").write_text(
        json.dumps(_fixture_parking_zones(), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def _build_database(data_dir):
    with patch.object(run_routes, "walking_route", side_effect=_fake_valhalla_route):
        run_routes.main(data_dir)
    route = walking.stored_route(data_dir, 1, "77")
    endpoint = route["geometry"]["coordinates"][-1]
    print(f"ROUTE_ENDPOINT={json.dumps(endpoint)}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path)
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()

    if args.rebuild:
        if args.data_dir is None:
            parser.error("--rebuild requires --data-dir")
        data_dir = _temporary_directory(args.data_dir)
        if not (data_dir / "points.json").is_file() or not (
            data_dir / "parking_zones_api.json"
        ).is_file():
            parser.error("--data-dir must contain the drill fixture JSON files")
    else:
        if args.data_dir is not None:
            parser.error("--data-dir can only be used with --rebuild")
        data_dir = Path(tempfile.mkdtemp(prefix="campus-parking-seminar14-"))
        _write_fixtures(data_dir)
        print(f"DRILL_DATA_DIR={data_dir}", flush=True)

    _build_database(data_dir)


if __name__ == "__main__":
    main()
