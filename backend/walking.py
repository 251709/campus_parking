"""Модуль расчёта пешеходных маршрутов через Valhalla и чтения готовых маршрутов из SQLite."""
import json
import logging
import math
import os
import sqlite3
from contextlib import closing, contextmanager
from functools import lru_cache
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import HTTPException

from observability import dependency_call, log_event

# URL сервиса Valhalla и таймаут сетевого запроса.
VALHALLA_URL = os.getenv('VALHALLA_URL', 'http://127.0.0.1:8002').rstrip('/')
VALHALLA_TIMEOUT_SECONDS = 30


def valid_coordinate(value):
    """Проверяет валидность пары географических координат [долгота, широта].

    Args:
        value: Проверяемое значение координат.

    Returns:
        True, если значение является парой конечных чисел с допустимыми диапазонами
        долготы ([-180, 180]) и широты ([-90, 90]).
    """
    return (isinstance(value, (list, tuple)) and len(value) == 2
            and all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in value)
            and abs(value[0]) <= 180 and abs(value[1]) <= 90)


def walking_route(origin, destination):
    """Запрашивает пешеходный маршрут между двумя точками у сервиса Valhalla.

    Формирует POST-запрос к эндпоинту /route сервиса Valhalla с пешеходным профилем (pedestrian)
    и скоростью 4.8 км/ч в формате OSRM GeoJSON.

    Args:
        origin: Координаты точки старта [долгота, широта].
        destination: Координаты точки назначения [долгота, широта].

    Returns:
        Словарь с геометрией LineString, расстоянием в метрах (distanceMeters),
        временем в секундах (durationSeconds) и типом distanceType ('walking').

    Raises:
        HTTPException: 404 — если маршрут не найден.
        HTTPException: 502 — при некорректном ответе сервиса маршрутизации.
        HTTPException: 503 — при недоступности сервиса Valhalla.
        HTTPException: 504 — при превышении таймаута ожидания ответа.
    """
    payload = {
        'locations': [{'lon': p[0], 'lat': p[1], 'type': 'break'} for p in (origin, destination)],
        'costing': 'pedestrian',
        'costing_options': {'pedestrian': {'walking_speed': 4.8}},
        # Формат OSRM возвращает геометрию в формате GeoJSON LineString; единицы — метры и секунды.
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
        # Ответ формата OSRM содержит расстояние в метрах и продолжительность в секундах.
        length, seconds = route['distance'], route['duration']
        if not all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x >= 0 for x in (length, seconds)):
            raise ValueError()
        return {'geometry': geometry, 'distanceMeters': length,
                'durationSeconds': seconds, 'distanceType': 'walking'}
    except (KeyError, TypeError, ValueError, IndexError) as error:
        raise HTTPException(502, 'Некорректный маршрут в ответе Valhalla.') from error


# Версия формата базы данных и параметров профиля расчёта маршрутов.
ROUTES_VERSION = '1:pedestrian:4.8'


@lru_cache(maxsize=2)
def _cached_source_digest(data_dir_str: str, signatures: tuple[tuple[int, int], ...]) -> str:
    import hashlib
    data_dir = Path(data_dir_str)
    digest = hashlib.sha256(ROUTES_VERSION.encode())
    for name in ('points.json', 'parking_zones_api.json'):
        digest.update((data_dir / name).read_bytes())
    return digest.hexdigest()


def source_digest(data_dir):
    """Вычисляет контрольный хеш (SHA-256) исходных файлов данных и параметров профиля.

    Хеш строится на основе версии профиля ROUTES_VERSION и содержимого файлов
    points.json и parking_zones_api.json. Используется для валидации актуальности базы SQLite.
    Результат кэшируется в памяти по штампу времени и размеру файлов.

    Args:
        data_dir: Путь к директории данных.

    Returns:
        Шестнадцатеричная строка хеша SHA-256.
    """
    try:
        path = Path(data_dir)
        signatures = tuple(
            ((path / name).stat().st_mtime_ns, (path / name).stat().st_size)
            for name in ('points.json', 'parking_zones_api.json')
        )
        return _cached_source_digest(str(path.resolve()), signatures)
    except (OSError, ValueError):
        import hashlib
        path = Path(data_dir)
        digest = hashlib.sha256(ROUTES_VERSION.encode())
        for name in ('points.json', 'parking_zones_api.json'):
            digest.update((path / name).read_bytes())
        return digest.hexdigest()


@contextmanager
def route_database(data_dir, parking_id=None):
    """Контекстный менеджер для подключения к базе данных SQLite в режиме только для чтения.

    Подключается к файлу walking_routes.sqlite3 и проверяет соответствие контрольного хеша
    исходных файлов значению в таблице metadata. Если база устарела или недоступна, возбуждает HTTPException.

    Args:
        data_dir: Путь к директории с файлом базы данных.

    Yields:
        Активный объект подключения sqlite3.Connection.

    Raises:
        HTTPException: 503 — если база данных маршрутов недоступна или устарела.
    """
    path = data_dir / 'walking_routes.sqlite3'
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
            meta = dict(db.execute('SELECT key, value FROM metadata'))
            current_digest = source_digest(data_dir)
            stored_digest = meta.get('source_digest')
            if stored_digest != current_digest:
                if parking_id is not None:
                    log_event(
                        'routes', logging.ERROR, 'route_data_mismatch',
                        parking_id=str(parking_id), result='error',
                        sqlite_source_digest=stored_digest,
                        current_source_digest=current_digest,
                    )
                raise HTTPException(503, 'База маршрутов устарела. Запустите backend/run_routes.py.')
            yield db
    except (sqlite3.Error, OSError, ValueError) as error:
        raise HTTPException(503, 'База маршрутов недоступна. Запустите backend/run_routes.py.') from error


def stored_route(data_dir, object_id, parking_id):
    """Извлекает сохранённый пешеходный маршрут из SQLite для пары объекта и парковки.

    Args:
        data_dir: Путь к директории с базой данных.
        object_id: Идентификатор объекта университета.
        parking_id: Идентификатор парковки.

    Returns:
        Словарь с геометрией LineString, расстоянием в метрах и временем в секундах.

    Raises:
        HTTPException: 404 — если маршрут не найден или отсутствует в базе.
        HTTPException: 503 — при сбое подключения к базе данных.
    """
    with dependency_call('sqlite', 'select_route'):
        with route_database(data_dir, parking_id=parking_id) as db:
            row = db.execute('SELECT status, geometry, distance_meters, duration_seconds FROM routes WHERE object_id=? AND parking_id=?',
                             (str(object_id), str(parking_id))).fetchone()
    if row is None:
        raise HTTPException(404, 'Для этой пары объекта и парковки нет сохранённого маршрута.')
    if row[0] == 'not_found':
        raise HTTPException(404, 'Пешеходный маршрут не найден.')
    result = {'geometry': json.loads(row[1]), 'distanceMeters': row[2],
              'durationSeconds': row[3], 'distanceType': 'walking'}
    log_event(
        'routes', logging.INFO, 'route_served',
        operation='get_route', parking_id=str(parking_id), result='ok',
    )
    return result


def stored_metrics(data_dir, object_id):
    """Извлекает компактные метрики пеших расстояний и времени для всех парковок объекта.

    Загружает только числовые показатели без геометрии, обеспечивая быструю сортировку
    и отображение карточек парковок в пользовательском интерфейсе.

    Args:
        data_dir: Путь к директории с базой данных.
        object_id: Идентификатор объекта университета.

    Returns:
        Словарь с метриками парковок {objectId, distanceType, metricsByParkingId}.

    Raises:
        HTTPException: 404 — если объект не найден в points.json.
        HTTPException: 503 — при сбое подключения к базе данных.
    """
    with route_database(data_dir) as db:
        points = json.loads((data_dir / 'points.json').read_text(encoding='utf-8'))
        if not any(str(point['id']) == str(object_id) for point in points):
            raise HTTPException(404, 'Объект не найден.')
        # Извлекаются только числовые метрики без загрузки геометрии; пустой словарь допустим для объекта без парковок.
        rows = db.execute('SELECT parking_id, status, distance_meters, duration_seconds FROM routes WHERE object_id=?',
                          (str(object_id),))
        return {'objectId': str(object_id), 'distanceType': 'walking', 'metricsByParkingId': {
            parking_id: {'status': status, 'distanceMeters': meters, 'durationSeconds': seconds}
            for parking_id, status, meters, seconds in rows
        }}
