import io
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi import HTTPException
import routes
import run_routes
import walking
from parking_geometry import parking_center


class RouteDatabaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.directory = Path(self.tmp.name)
        self.path = self.directory / 'walking_routes.sqlite3'
        self.points = [{'id': i, 'coords': [37.5, 55.7], 'entranceCoords': [37.51+i*.001, 55.71]} for i in (1, 2)]
        self.raw = {'searchArea': 'circle', 'searchRadiusMeters': 500, 'objectIds': [1, 2], 'features': [
            {'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': [[37.5, 55.7], [37.51, 55.7]]},
             'properties': {'objectIds': [1, 2], 'attributes': {'ID': 77, 'Tariffs': []}}}]}
        self.write_sources()

    def write_sources(self):
        (self.directory / 'points.json').write_text(json.dumps(self.points))
        (self.directory / 'parking_zones_api.json').write_text(json.dumps(self.raw))

    @staticmethod
    def calculate(origin, destination):
        return {'geometry': {'type': 'LineString', 'coordinates': [origin, destination]},
                'distanceMeters': 123.4, 'durationSeconds': 98.7, 'distanceType': 'walking'}

    def build(self, calculate=None):
        with patch.object(run_routes, 'walking_route', side_effect=calculate or self.calculate) as mock, redirect_stdout(io.StringIO()):
            run_routes.main(self.directory)
        return mock

    def test_all_links_and_api_works_without_valhalla(self):
        calls = self.build()
        self.assertEqual(calls.call_count, 2)
        self.assertEqual(calls.call_args_list[0].args[1], self.points[0]['entranceCoords'])
        with patch.object(routes, 'DATA_DIR', self.directory), patch.object(walking, 'urlopen', side_effect=AssertionError('Network forbidden')):
            result = routes.point_walking_route(1, '77')
            self.assertEqual(result['distanceMeters'], 123.4)
            self.assertEqual(result['durationSeconds'], 98.7)
            self.assertEqual(result['geometry']['coordinates'][-1], self.points[0]['entranceCoords'])
            with self.assertRaises(HTTPException) as error:
                routes.point_walking_route(1, 'unknown')
            self.assertEqual(error.exception.status_code, 404)

    def test_backup_precedes_requests_and_failure_preserves_database(self):
        self.build()
        original = self.path.read_bytes()
        def fail(*args):
            self.assertEqual(len(list((self.directory / 'route_backups').glob('*.sqlite3'))), 1)
            # Old DB remains readable while the next generation is being calculated.
            self.assertEqual(walking.stored_route(self.directory, 1, '77')['distanceMeters'], 123.4)
            raise HTTPException(503, 'offline')
        with self.assertRaises(RuntimeError):
            self.build(fail)
        self.assertEqual(self.path.read_bytes(), original)
        backup = next((self.directory / 'route_backups').glob('*.sqlite3'))
        with sqlite3.connect(backup) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM routes').fetchone()[0], 2)
        self.assertFalse((self.directory / 'walking_routes.lock').exists())
        self.assertFalse(list(self.directory.glob('*.tmp')))

    def test_not_found_is_saved_and_old_links_are_removed(self):
        self.build()
        self.raw['features'][0]['properties']['objectIds'] = [2]
        self.write_sources()
        def missing(*args):
            raise HTTPException(404, 'no path')
        self.build(missing)
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute('SELECT object_id, parking_id, status FROM routes').fetchall(), [('2', '77', 'not_found')])
        with self.assertRaises(HTTPException) as error:
            walking.stored_route(self.directory, 2, '77')
        self.assertEqual(error.exception.status_code, 404)

    def test_missing_and_stale_database_do_not_make_network_requests(self):
        with patch.object(walking, 'urlopen', side_effect=AssertionError('Network forbidden')):
            with self.assertRaises(HTTPException) as error:
                walking.stored_route(self.directory, 1, '77')
            self.assertEqual(error.exception.status_code, 503)
            self.assertFalse(self.path.exists())
            self.build()
            self.points[0]['entranceCoords'][0] += .001
            self.write_sources()
            with self.assertRaises(HTTPException) as error:
                walking.stored_route(self.directory, 1, '77')
            self.assertEqual(error.exception.status_code, 503)

    def test_interruption_and_changed_inputs_never_publish_partial_database(self):
        self.build()
        original = self.path.read_bytes()
        def interrupt(*args):
            raise KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            self.build(interrupt)
        self.assertEqual(self.path.read_bytes(), original)
        def change(origin, destination):
            self.points[0]['coords'][0] += .001
            self.write_sources()
            return self.calculate(origin, destination)
        with self.assertRaises(RuntimeError):
            self.build(change)
        self.assertEqual(self.path.read_bytes(), original)

    def test_parallel_build_is_rejected(self):
        lock = self.directory / 'walking_routes.lock'
        lock.mkdir()
        with self.assertRaises(FileExistsError):
            self.build()
        self.assertTrue(lock.exists())
        self.assertFalse(self.path.exists())

    def test_centers_match_frontend_on_real_dataset(self):
        root = Path(__file__).resolve().parents[2]
        geometries = [self.raw['features'][0]['geometry']]
        source = root / 'backend/data/parking_zones_api.json'
        if source.exists():
            features = routes._parking_zones_to_geojson(json.loads(source.read_text()))['features']
            geometries += [f['geometry'] for f in features]
        geometries += [
            {'type': 'MultiLineString', 'coordinates': [[[0, 0], [.001, 0]], [[.001, .001], [.001, 0]], [[.001, .001], [0, .001], [0, 0]]]},
            {'type': 'MultiLineString', 'coordinates': [[[0, 0], [.001, 0]], [[1, 1], [1.001, 1]]]},
        ]
        script = "import {parkingCenter} from './app/parking-geometry.js'; let s=''; for await (const c of process.stdin) s+=c; console.log(JSON.stringify(JSON.parse(s).map(parkingCenter)));"
        centers = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', script], cwd=root, input=json.dumps(geometries), text=True))
        for geometry, expected in zip(geometries, centers):
            for actual, value in zip(parking_center(geometry), expected):
                self.assertAlmostEqual(actual, value, places=10)
