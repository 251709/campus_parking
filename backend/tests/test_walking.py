import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError, HTTPError
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import walking
import routes
from fastapi import HTTPException


class WalkingTests(unittest.TestCase):
    def response(self):
        # Контракт Valhalla format=osrm, shape_format=geojson:
        # геометрия и метрики находятся в routes[0], расстояние уже в метрах.
        return {'code': 'Ok', 'routes': [{
            'distance': 700.25, 'duration': 560.5,
            'geometry': {'type': 'LineString',
                         'coordinates': [[37.5, 55.7], [37.505, 55.7], [37.51, 55.71]]},
            'legs': [{'distance': 700.25, 'duration': 560.5, 'steps': []}],
        }]}

    def test_request_and_units(self):
        with patch.object(walking, 'urlopen', return_value=io.BytesIO(json.dumps(self.response()).encode())) as call:
            result = walking.walking_route([37.5,55.7], [37.51,55.71])
        request = json.loads(call.call_args.args[0].data)
        self.assertEqual(request['format'], 'osrm')
        self.assertEqual(request['shape_format'], 'geojson')
        self.assertEqual(request['costing'], 'pedestrian')
        self.assertEqual(request['locations'][1]['lon'],37.51)
        self.assertEqual(request['costing_options']['pedestrian']['walking_speed'],4.8)
        self.assertEqual(result['geometry'], self.response()['routes'][0]['geometry'])
        self.assertEqual(result['distanceMeters'], 700.25)
        self.assertEqual(result['durationSeconds'], 560.5)
        self.assertEqual(result['distanceType'], 'walking')

    def test_errors_and_invalid_response(self):
        for error, status in [(URLError('offline'),503), (TimeoutError(),504),
            (HTTPError('route',400,'no route',{},io.BytesIO(b'{"error_code":442}')),404),
            (HTTPError('route',400,'no route',{},io.BytesIO(b'{"code":"NoRoute"}')),404),
            (HTTPError('route',400,'no segment',{},io.BytesIO(b'{"code":"NoSegment"}')),404),
            (HTTPError('route',400,'invalid options',{},io.BytesIO(b'{"code":"InvalidOptions"}')),502)]:
            with self.subTest(status=status), patch.object(walking,'urlopen',side_effect=error):
                with self.assertRaises(HTTPException) as caught:
                    walking.walking_route([37,55],[37.1,55.1])
                self.assertEqual(caught.exception.status_code,status)
        for data in [{}, {'code': 'Ok', 'routes': None}, {'code': 'Ok', 'routes': []},
                     {'code': 'Error', 'routes': []}, self.response()]:
            if data.get('routes'):
                data['routes'][0]['geometry']['coordinates']=[[float('nan'),55],[37,55]]
            with patch.object(walking,'urlopen',return_value=io.BytesIO(json.dumps(data).encode())):
                with self.assertRaises(HTTPException) as caught: walking.walking_route([37,55],[37.1,55.1])
                self.assertEqual(caught.exception.status_code,502)

    def test_invalid_geometry_and_metrics_are_rejected(self):
        for field, value in [
            ('geometry', 'encoded-polyline-is-not-geojson'),
            ('geometry', {'type': 'LineString', 'coordinates': [[37, 55]]}),
            ('geometry', {'type': 'LineString', 'coordinates': [[200, 55], [37, 55]]}),
            ('legs', []), ('legs', [{}, {}]),
            ('distance', -1), ('distance', float('inf')), ('distance', True),
            ('duration', float('nan')), ('duration', '560'), ('duration', None),
        ]:
            data = self.response()
            data['routes'][0][field] = value
            with self.subTest(field=field, value=value), \
                    patch.object(walking, 'urlopen', return_value=io.BytesIO(json.dumps(data).encode())):
                with self.assertRaises(HTTPException) as caught:
                    walking.walking_route([37, 55], [37.1, 55.1])
                self.assertEqual(caught.exception.status_code, 502)

