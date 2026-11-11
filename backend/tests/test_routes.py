import json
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

    def write(self, features):
        (self.path / 'parking_zones_api.json').write_text(json.dumps({"type": "FeatureCollection", "features": features}), encoding='utf-8')

    def test_preserves_tariff_periods_zero_and_geometry(self):
        original = feature()
        data = routes._parking_zones_to_geojson({'features': [original]})['features'][0]
        self.assertEqual(data['geometry'], original['geometry'])
        self.assertEqual([t['hourPrice'] for t in data['properties']['tariffs']], [0, 80])
        self.assertEqual(data['properties']['tariffs'][0]['timeRange'], '00:00-08:00')

    def test_invalid_feature_does_not_break_other_parkings(self):
        bad = feature(2)
        bad['geometry']['coordinates'][0][0] = [None, 55]
        data = routes._parking_zones_to_geojson({'features': [None, bad, feature()]})
        self.assertEqual(len(data['features']), 1)

    def test_rejects_nan_and_unsupported_area_input(self):
        bad = feature()
        bad['geometry']['coordinates'][0][0][0] = float('nan')
        polygon = feature(2)
        polygon['geometry']['type'] = 'Polygon'
        self.assertEqual(routes._parking_zones_to_geojson({'features': [bad, polygon]})['features'], [])

    def test_unique_ids_keep_different_records_with_identical_geometry(self):
        data = routes._parking_zones_to_geojson({'features': [feature(), feature(), feature(2)]})
        self.assertEqual([f['properties']['id'] for f in data['features']], [1, 2])

    def test_global_id_fallback(self):
        record = feature()
        record['properties']['attributes'].pop('ID')
        self.assertEqual(routes._parking_zones_to_geojson({'features': [record]})['features'][0]['properties']['id'], 101)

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

    def test_extractor_deduplicates_identity_instead_of_geometry(self):
        # Изолируем API, .env и геодезию: здесь проверяется только потеря записей
        # при дедупликации, без сети и без установки интеграционных зависимостей.
        spec = importlib.util.spec_from_file_location('_extractor_under_test',
            Path(__file__).resolve().parents[1] / 'extractors/fetch_parking_zones.py')
        extractor = importlib.util.module_from_spec(spec)
        dependencies = {
            'requests': SimpleNamespace(get=Mock(), RequestException=OSError,
                exceptions=SimpleNamespace(JSONDecodeError=json.JSONDecodeError)),
            'dotenv': SimpleNamespace(load_dotenv=Mock()),
            'get_box': SimpleNamespace(get_diagonal_points_gps=Mock(return_value=((55.6, 37.4), (55.8, 37.6))))
        }
        with patch.dict(sys.modules, dependencies):
            spec.loader.exec_module(extractor)
        points = self.path / 'points.json'
        points.write_text(json.dumps([{'id': 1, 'coords': [37.5, 55.7]}, {'id': 2, 'coords': [37.5, 55.7]}]))
        response = Mock(ok=True)
        response.json.return_value = {'features': [feature(), feature(2)]}
        with patch.object(extractor, 'POINTS_FILE_PATH', points), patch.object(extractor, 'load_dotenv'), \
                patch.dict(os.environ, {'API_KEY': 'test-key'}), patch.object(extractor.requests, 'get', return_value=response):
            self.assertEqual(len(extractor.fetch_parking_zones()['features']), 2)


if __name__ == '__main__':
    unittest.main()
