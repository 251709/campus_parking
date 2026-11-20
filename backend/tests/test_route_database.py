import io
import json
import sqlite3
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

    def test_compact_metrics_match_routes_and_do_not_read_geometry(self):
        self.build()
        with patch.object(routes, 'DATA_DIR', self.directory), patch.object(walking, 'urlopen', side_effect=AssertionError('Network forbidden')):
            full = routes.point_walking_route(1, '77')
            # Even invalid stored geometry cannot affect the compact response.
            with sqlite3.connect(self.path) as db:
                db.execute("UPDATE routes SET geometry='not JSON' WHERE object_id='1'")
            result = routes.point_walking_metrics(1)
            self.assertEqual(result, {'objectId': '1', 'distanceType': 'walking', 'metricsByParkingId': {
                '77': {'status': 'ready', 'distanceMeters': full['distanceMeters'], 'durationSeconds': full['durationSeconds']}}})
            self.assertNotIn('geometry', json.dumps(result))

    def test_metrics_distinguish_missing_route_empty_object_and_unknown_object(self):
        self.raw['features'][0]['properties']['objectIds'] = [1]
        self.write_sources()
        def missing(*args):
            raise HTTPException(404, 'no path')
        self.build(missing)
        self.assertEqual(walking.stored_metrics(self.directory, 1)['metricsByParkingId'], {
            '77': {'status': 'not_found', 'distanceMeters': None, 'durationSeconds': None}})
        self.assertEqual(walking.stored_metrics(self.directory, 2)['metricsByParkingId'], {})
        with self.assertRaises(HTTPException) as error:
            walking.stored_metrics(self.directory, 999)
        self.assertEqual(error.exception.status_code, 404)

    def test_metrics_missing_and_stale_database_are_errors_without_network_fallback(self):
        with patch.object(walking, 'urlopen', side_effect=AssertionError('Network forbidden')):
            with self.assertRaises(HTTPException) as error:
                walking.stored_metrics(self.directory, 1)
            self.assertEqual(error.exception.status_code, 503)
            self.build()
            self.points[0]['entranceCoords'][0] += .01
            self.write_sources()
            with self.assertRaises(HTTPException) as error:
                walking.stored_metrics(self.directory, 1)
            self.assertEqual(error.exception.status_code, 503)

    def test_metrics_are_scoped_by_object_and_preserve_zero(self):
        def calculate(origin, destination):
            route = self.calculate(origin, destination)
            distance = 0 if destination == self.points[0]['entranceCoords'] else 500
            return {**route, 'distanceMeters': distance, 'durationSeconds': distance * 2}
        self.build(calculate)
        first = walking.stored_metrics(self.directory, 1)['metricsByParkingId']['77']
        second = walking.stored_metrics(self.directory, 2)['metricsByParkingId']['77']
        self.assertEqual((first['distanceMeters'], first['durationSeconds']), (0, 0))
        self.assertEqual((second['distanceMeters'], second['durationSeconds']), (500, 1000))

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

    def test_api_center_is_used_for_database_calculation(self):
        expected = routes._parking_zones_by_object(self.raw)['parkingsByObjectId']['1'][0]['properties']['center']
        calls = self.build()
        self.assertEqual(calls.call_args_list[0].args[0], expected)
        self.assertEqual(walking.stored_route(self.directory, 1, '77')['geometry']['coordinates'][0], expected)

    def test_line_and_area_centers(self):
        cases = [
            ({'type': 'LineString', 'coordinates': [[0, 0], [.001, 0], [.01, 0]]}, [.005, 0]),
            ({'type': 'MultiLineString', 'coordinates': [[[0, 0], [.002, 0]], [[.01, 0], [.016, 0]]]}, [.012, 0]),
            ({'type': 'MultiLineString', 'coordinates': [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]], [[4, 0], [5, 0], [5, 1], [4, 1], [4, 0]]]}, [1.7, .9]),
            ({'type': 'LineString', 'coordinates': [[37, 55], [37, 55]]}, [37, 55]),
        ]
        for geometry, expected in cases:
            before = json.dumps(geometry)
            self.raw['features'][0]['geometry'] = geometry
            result = routes._parking_zones_to_geojson(self.raw)['features'][0]
            for actual, value in zip(result['properties']['center'], expected):
                self.assertAlmostEqual(actual, value, places=10)
            self.assertEqual(json.dumps(geometry), before)
            self.assertEqual(result['geometry'], geometry)
