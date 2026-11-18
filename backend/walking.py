"""Пешеходный маршрут через локальную Valhalla; без матриц и SQLite."""
import json
import math
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import HTTPException

VALHALLA_URL = os.getenv('VALHALLA_URL', 'http://127.0.0.1:8002').rstrip('/')
VALHALLA_TIMEOUT_SECONDS = 30


def valid_coordinate(value):
    return (isinstance(value, (list, tuple)) and len(value) == 2
            and all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in value)
            and abs(value[0]) <= 180 and abs(value[1]) <= 90)


def walking_route(origin, destination):
    payload = {
        'locations': [{'lon': p[0], 'lat': p[1], 'type': 'break'} for p in (origin, destination)],
        'costing': 'pedestrian',
        'costing_options': {'pedestrian': {'walking_speed': 4.8}},
        # GeoJSON поддерживается в OSRM-формате ответа; обычный JSON возвращает polyline6.
        'units': 'kilometers', 'format': 'osrm', 'shape_format': 'geojson',
    }
    request = Request(f'{VALHALLA_URL}/route', data=json.dumps(payload).encode(),
                      headers={'Content-Type': 'application/json'}, method='POST')
    try:
        with urlopen(request, timeout=VALHALLA_TIMEOUT_SECONDS) as response:
            data = json.load(response)
    except HTTPError as error:
        try:
            detail = json.loads(error.read())
            code = detail.get('code', detail.get('error_code'))
        except (ValueError, AttributeError):
            code = None
        if code in ('NoRoute', 'NoSegment', 171, 442):
            raise HTTPException(404, 'Пешеходный маршрут не найден.') from error
        raise HTTPException(502, 'Valhalla не смогла построить маршрут.') from error
    except TimeoutError as error:
        raise HTTPException(504, 'Расчёт маршрута занял слишком много времени.') from error
    except URLError as error:
        raise HTTPException(503, 'Сервис пешеходных маршрутов недоступен.') from error
    except (OSError, ValueError) as error:
        raise HTTPException(502, 'Некорректный ответ сервиса маршрутов.') from error
    try:
        if data['code'] in ('NoRoute', 'NoSegment'):
            raise HTTPException(404, 'Пешеходный маршрут не найден.')
        if data['code'] != 'Ok':
            raise ValueError()
        route = data['routes'][0]
        if len(route['legs']) != 1:
            raise ValueError()
        geometry = route['geometry']
        coords = geometry['coordinates']
        if geometry['type'] != 'LineString' or len(coords) < 2 or not all(map(valid_coordinate, coords)):
            raise ValueError()
        # OSRM-ответ уже содержит метры и секунды, независимо от units запроса.
        length, seconds = route['distance'], route['duration']
        if not all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x >= 0 for x in (length, seconds)):
            raise ValueError()
        return {'geometry': geometry, 'distanceMeters': length,
                'durationSeconds': seconds, 'distanceType': 'walking'}
    except (KeyError, TypeError, ValueError, IndexError) as error:
        raise HTTPException(502, 'Некорректный маршрут в ответе Valhalla.') from error
