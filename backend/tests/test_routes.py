import json
import math
from copy import deepcopy
import importlib.util
from types import SimpleNamespace
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import routes
from fastapi import HTTPException
from parking_geometry import search_bbox, intersects_search_circle, EARTH_RADIUS_METERS


def feature(identifier=1):
    return {"type": "Feature", "geometry": {"type": "MultiLineString", "coordinates": [[[37.5, 55.7], [37.6, 55.8]]]},
            "properties": {"attributes": {"ID": identifier, "global_id": identifier + 100,
                "Address": "Тестовый адрес", "Tariffs": [
                    {"TariffType": "фиксированный тариф", "HourPrice": 0, "TimeRange": "00:00-08:00"},
                    {"TariffType": "фиксированный тариф", "HourPrice": 80, "TimeRange": "08:00-21:00"},
                    {"HourPrice": 999, "is_deleted": 1}]}}}


class ParkingRoutesTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name)
        self.patch = patch.object(routes, "DATA_DIR", self.path)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        routes._parking_geojson_bytes.cache_clear()
        routes._parking_groups_bytes.cache_clear()

    def write(self, features):
        (self.path / 'parking_zones_api.json').write_text(json.dumps({"type": "FeatureCollection", "searchRadiusMeters": 750, "features": features}), encoding='utf-8')

    def test_preserves_tariff_periods_zero_and_geometry(self):
        original = feature()
        data = routes._parking_zones_to_geojson({'searchRadiusMeters': 750, 'features': [original]})['features'][0]
        self.assertEqual(data['geometry'], original['geometry'])
        self.assertEqual([t['hourPrice'] for t in data['properties']['tariffs']], [0, 80])
        self.assertEqual(data['properties']['tariffs'][0]['timeRange'], '00:00-08:00')

    def test_invalid_feature_does_not_break_other_parkings(self):
        bad = feature(2)
        bad['geometry']['coordinates'][0][0] = [None, 55]
        data = routes._parking_zones_to_geojson({'searchRadiusMeters': 750, 'features': [None, bad, feature()]})
        self.assertEqual(len(data['features']), 1)

    def test_rejects_nan_and_unsupported_area_input(self):
        bad = feature()
        bad['geometry']['coordinates'][0][0][0] = float('nan')
        polygon = feature(2)
        polygon['geometry']['type'] = 'Polygon'
        self.assertEqual(routes._parking_zones_to_geojson({'searchRadiusMeters': 750, 'features': [bad, polygon]})['features'], [])

    def test_unique_ids_keep_different_records_with_identical_geometry(self):
        data = routes._parking_zones_to_geojson({'searchRadiusMeters': 750, 'features': [feature(), feature(), feature(2)]})
        self.assertEqual([f['properties']['id'] for f in data['features']], [1, 2])

    def test_global_id_fallback(self):
        record = feature()
        record['properties']['attributes'].pop('ID')
        self.assertEqual(routes._parking_zones_to_geojson({'searchRadiusMeters': 750, 'features': [record]})['features'][0]['properties']['id'], 101)

    def test_cached_normalization_updates_when_file_changes(self):
        self.write([feature()])
        with patch.object(routes, '_parking_zones_to_geojson', wraps=routes._parking_zones_to_geojson) as normalize:
            first = routes.parking_zones_geojson_router()
            second = routes.parking_zones_geojson_router()
            self.assertEqual(first.body, second.body)
            self.assertEqual(normalize.call_count, 1)
            self.write([feature(), feature(2)])
            third = routes.parking_zones_geojson_router()
            self.assertEqual(len(json.loads(third.body)['features']), 2)
            self.assertEqual(normalize.call_count, 2)

    def test_missing_or_broken_file_is_an_explicit_503(self):
        for content in [None, '{', '[]']:
            if content is not None:
                (self.path / 'parking_zones_api.json').write_text(content)
            with self.assertRaises(HTTPException) as caught:
                routes.parking_zones_geojson_router()
            self.assertEqual(caught.exception.status_code, 503)

    def test_points_endpoint_uses_backend_json(self):
        path = self.path / 'points.json'
        path.write_text('[{"id":42}]')
        result = routes.points_router()
        self.assertEqual(result.path, path)
        self.assertEqual(result.media_type, 'application/json')

    def test_points_endpoint_rejects_missing_or_invalid_json(self):
        with self.assertRaises(HTTPException) as missing:
            routes.points_router()
        self.assertEqual(missing.exception.status_code, 503)

        path = self.path / 'points.json'
        for content in ('{', '{"id":42}'):
            with self.subTest(content=content):
                path.write_text(content, encoding='utf-8')
                with self.assertRaises(HTTPException) as unavailable:
                    routes.points_router()
                self.assertEqual(unavailable.exception.status_code, 503)

    def test_extractor_deduplicates_identity_instead_of_geometry(self):
        # Изолируем API, .env и геодезию: здесь проверяется только потеря записей
        # при дедупликации, без сети и без установки интеграционных зависимостей.
        spec = importlib.util.spec_from_file_location('_extractor_under_test',
            Path(__file__).resolve().parents[1] / 'extractors/fetch_parking_zones.py')
        extractor = importlib.util.module_from_spec(spec)
        dependencies = {
            'requests': SimpleNamespace(get=Mock(), RequestException=OSError,
                exceptions=SimpleNamespace(JSONDecodeError=json.JSONDecodeError)),
            'dotenv': SimpleNamespace(load_dotenv=Mock())
        }
        with patch.dict(sys.modules, dependencies):
            spec.loader.exec_module(extractor)
        points = self.path / 'points.json'
        points.write_text(json.dumps([{'id': 1, 'kind': 'Кампус', 'coords': [37.5, 55.7]}, {'id': 2, 'kind': 'Общежитие', 'coords': [37.5, 55.7]}]))
        response = Mock(ok=True)
        response.json.return_value = {'searchRadiusMeters': 750, 'features': [feature(), feature(2)]}
        with patch.object(extractor, 'SEARCH_RADIUS_METERS', 750), patch.object(extractor, 'POINTS_FILE_PATH', points), patch.object(extractor, 'load_dotenv'), \
                patch.dict(os.environ, {'API_KEY': 'test-key'}), patch.object(extractor.requests, 'get', return_value=response):
            result = extractor.fetch_parking_zones()
            self.assertEqual(extractor.requests.get.call_count, 2)
            for call in extractor.requests.get.call_args_list:
                self.assertEqual(call.kwargs['params']['bbox'], ','.join(map(str, search_bbox([37.5, 55.7], 750))))
            self.assertEqual(len(result['features']), 2)
            self.assertEqual(result['searchRadiusMeters'], 750)
            for record in result['features']:
                self.assertEqual(record['properties']['objectIds'], [1, 2])
            normalized = routes._parking_zones_to_geojson(result)
            self.assertEqual(normalized['searchRadiusMeters'], 750)
            self.assertEqual(normalized['features'][0]['properties']['objectIds'], [1, 2])
            self.assertEqual(result['objectIds'], [1, 2])
            self.assertEqual(result['searchArea'], 'circle')
            grouped = routes._parking_zones_by_object(result)
            self.assertEqual(len(grouped['parkingsByObjectId']['1']), 2)
            self.assertEqual(len(grouped['parkingsByObjectId']['2']), 2)
            # Даже успешная пустая выгрузка должна обновлять радиус и удалять старые парковки.
            target = self.path / 'parking_zones_api.json'
            target.write_text(json.dumps(result))
            empty = {'type': 'FeatureCollection', 'features': [], 'searchRadiusMeters': 1200}
            with patch.object(extractor, 'PARKING_ZONES_FILE_PATH', target), \
                    patch.object(extractor, 'fetch_parking_zones', return_value=empty):
                extractor.main()
            body = json.loads(routes.parking_zones_geojson_router().body)
            self.assertEqual(body['searchRadiusMeters'], 1200)
            self.assertEqual(body['features'], [])

    def test_radius_must_come_from_dataset(self):
        for radius in [None, 0, -1, True, "750", float('nan')]:
            with self.subTest(radius=radius), self.assertRaises(ValueError):
                routes._parking_zones_to_geojson({'features': [], 'searchRadiusMeters': radius})
        with self.assertRaises(ValueError):
            routes._parking_zones_to_geojson({'features': []})
        for radius in [250, 1200]:
            result = routes._parking_zones_to_geojson({'features': [], 'searchRadiusMeters': radius})
            self.assertEqual(result['searchRadiusMeters'], radius)

    def test_grouped_response_preserves_shared_and_empty_objects_and_radius(self):
        first, second = feature(), feature(2)
        first['properties']['objectIds'] = [1, 2, 2]
        second['properties']['objectIds'] = [2]
        raw = {'features': [first, second], 'objectIds': [1, 2, 3],
               'searchArea': 'circle', 'searchRadiusMeters': 750}
        grouped = routes._parking_zones_by_object(raw)
        self.assertEqual(grouped['searchRadiusMeters'], 750)
        self.assertEqual([f['properties']['id'] for f in grouped['parkingsByObjectId']['1']], [1])
        self.assertEqual([f['properties']['id'] for f in grouped['parkingsByObjectId']['2']], [1, 2])
        self.assertEqual(grouped['parkingsByObjectId']['3'], [])
        self.assertEqual(grouped['parkingsByObjectId']['1'][0]['properties']['tariffs'][0]['hourPrice'], 0)
        self.assertEqual(grouped['parkingsByObjectId']['1'][0]['geometry'], first['geometry'])
        path = self.path / 'parking_zones_api.json'
        path.write_text(json.dumps(raw))
        one = routes.parking_zones_by_object_router().body
        self.assertEqual(one, routes.parking_zones_by_object_router().body)
        raw['searchRadiusMeters'] = 1200
        path.write_text(json.dumps(raw))
        self.assertEqual(json.loads(routes.parking_zones_by_object_router().body)['searchRadiusMeters'], 1200)
        raw.pop('searchArea')
        path.write_text(json.dumps(raw))
        with self.assertRaises(HTTPException) as error:
            routes.parking_zones_by_object_router()
        self.assertEqual(error.exception.status_code, 503)

    def test_circle_filter_runs_before_creating_each_link_and_handles_pages(self):
        spec = importlib.util.spec_from_file_location('_extractor_circle',
            Path(__file__).resolve().parents[1] / 'extractors/fetch_parking_zones.py')
        extractor = importlib.util.module_from_spec(spec)
        requests = SimpleNamespace(get=Mock(), RequestException=OSError,
            exceptions=SimpleNamespace(JSONDecodeError=json.JSONDecodeError))
        with patch.dict(sys.modules, {'requests': requests}):
            spec.loader.exec_module(extractor)
        centers = [{'id': 'a', 'coords': [0, 0]}, {'id': 'b', 'coords': [0.006, 0]},
                   {'id': 'empty', 'coords': [1, 1]}]
        points = self.path / 'points.json'
        points.write_text(json.dumps(centers))
        only_a, shared, corner = feature(), feature(2), feature(3)
        only_a['geometry'] = {'type': 'LineString', 'coordinates': [[0, 0], [0, .0001]]}
        shared['geometry'] = {'type': 'LineString', 'coordinates': [[.003, -.0001], [.003, .0001]]}
        corner['geometry'] = {'type': 'LineString', 'coordinates': [[.004, .004], [.0041, .0041]]}
        # Одинаковый заведомо избыточный ответ API для каждого центра: отбор обязан делать экстрактор.
        def respond(url, params, **kwargs):
            page = [only_a, shared] if params['$skip'] == 0 else [corner]
            return SimpleNamespace(ok=True, json=lambda: {'features': deepcopy(page)})
        with patch.object(extractor, 'POINTS_FILE_PATH', points), \
                patch.object(extractor, 'SEARCH_RADIUS_METERS', 500), \
                patch.object(extractor, 'PAGE_SIZE', 2), patch.object(extractor, 'load_dotenv'), \
                patch.dict(os.environ, {'API_KEY': 'test'}), patch.object(requests, 'get', side_effect=respond) as get:
            result = extractor.fetch_parking_zones()
        self.assertEqual([c.kwargs['params']['$skip'] for c in get.call_args_list], [0, 2, 0, 2, 0, 2])
        grouped = routes._parking_zones_by_object(result)['parkingsByObjectId']
        self.assertEqual([f['properties']['id'] for f in grouped['a']], [1, 2])
        self.assertEqual([f['properties']['id'] for f in grouped['b']], [2, 3])
        self.assertEqual(grouped['empty'], [])
        # Угловая парковка исключена из a, хотя подходит b; общая хранится один раз.
        self.assertEqual(len(result['features']), 3)
        self.assertEqual(next(f for f in result['features'] if f['properties']['attributes']['ID'] == 1)['properties']['objectIds'], ['a'])
        target = self.path / 'parking_zones_api.json'
        target.write_text('previous snapshot')
        with patch.object(extractor, 'PARKING_ZONES_FILE_PATH', target), \
                patch.object(extractor, 'fetch_parking_zones', side_effect=RuntimeError('API failed')):
            with self.assertRaises(RuntimeError):
                extractor.main()
        self.assertEqual(target.read_text(), 'previous snapshot')


class CircleGeometryTests(unittest.TestCase):
    @staticmethod
    def geometry(paths):
        # Метры у экватора -> градусы, без сторонних GIS-зависимостей.
        scale = 180 / (math.pi * EARTH_RADIUS_METERS)
        return {'type': 'MultiLineString', 'coordinates': [[[x * scale, y * scale] for x, y in path] for path in paths]}

    def test_lines_crossing_tangent_outside_and_radius_change(self):
        hit = lambda paths, r=500: intersects_search_circle(self.geometry(paths), [0, 0], r)
        self.assertTrue(hit([[[-800, 0], [800, 0]]]))
        self.assertTrue(hit([[[500, 0], [500, 20]]]))
        self.assertFalse(hit([[[400, 400], [450, 450]]]))
        self.assertFalse(hit([[[600, 0], [650, 0]]]))
        self.assertTrue(hit([[[600, 0], [650, 0]]], 750))

    def test_closed_area_contains_circle_and_open_lines_do_not(self):
        ring = [[-800, -800], [800, -800], [800, 800], [-800, 800], [-800, -800]]
        g = self.geometry([ring])
        before = deepcopy(g)
        self.assertTrue(intersects_search_circle(g, [0, 0], 500))
        self.assertEqual(g, before)
        parts = [ring[:2], list(reversed(ring[1:3])), ring[2:]]
        self.assertTrue(intersects_search_circle(self.geometry(parts), [0, 0], 500))
        self.assertFalse(intersects_search_circle(self.geometry([ring[:3]]), [0, 0], 500))
        self.assertFalse(intersects_search_circle({'type': 'Polygon', 'coordinates': g['coordinates']}, [0, 0], 500))
        self.assertFalse(intersects_search_circle({'type': 'LineString', 'coordinates': [[None, 0], [1, 1]]}, [0, 0], 500))

    def test_bbox_contains_circle_at_moscow_latitude(self):
        lon, lat = map(math.radians, [37.61, 55.75])
        for radius in [500, 750, 1500]:
            west, south, east, north = search_bbox([37.61, 55.75], radius)
            angle = radius / EARTH_RADIUS_METERS
            for bearing in range(360):
                b = math.radians(bearing)
                y = math.asin(math.sin(lat) * math.cos(angle) + math.cos(lat) * math.sin(angle) * math.cos(b))
                x = lon + math.atan2(math.sin(b) * math.sin(angle) * math.cos(lat), math.cos(angle) - math.sin(lat) * math.sin(y))
                self.assertTrue(west - 1e-10 <= math.degrees(x) <= east + 1e-10)
                self.assertTrue(south - 1e-10 <= math.degrees(y) <= north + 1e-10)


if __name__ == '__main__':
    unittest.main()
