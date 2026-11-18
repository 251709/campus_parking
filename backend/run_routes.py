"""Предрасчёт всех привязанных парковок: python backend/run_routes.py."""
import json
import os
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException
from parking_geometry import parking_center
from routes import DATA_DIR, _parking_zones_by_object
from walking import walking_route, valid_coordinate, source_digest, ROUTES_VERSION, VALHALLA_URL


def main(data_dir=DATA_DIR):
    data_dir = Path(data_dir)
    path = data_dir / 'walking_routes.sqlite3'
    lock = data_dir / 'walking_routes.lock'
    # mkdir атомарен: два запуска не могут одновременно заменить рабочую БД.
    lock.mkdir()
    temporary = None
    try:
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
        if path.exists():
            backups = data_dir / 'route_backups'
            backups.mkdir(exist_ok=True)
            backup = backups / f'walking_routes_{stamp}.sqlite3'
            with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as old:
                with closing(sqlite3.connect(backup)) as copy:
                    old.backup(copy)
            print(f'Резервная копия: {backup}', flush=True)

        digest = source_digest(data_dir)
        points = json.loads((data_dir / 'points.json').read_text(encoding='utf-8'))
        groups = _parking_zones_by_object(json.loads(
            (data_dir / 'parking_zones_api.json').read_text(encoding='utf-8')))['parkingsByObjectId']
        destinations = {}
        for point in points:
            identifier = str(point['id'])
            destination = point.get('entranceCoords', point.get('coords'))
            if identifier in destinations or not valid_coordinate(destination):
                raise ValueError(f'Некорректный объект {identifier}')
            destinations[identifier] = destination
        if set(groups) != set(destinations):
            raise ValueError('Набор объектов изменился: сначала запустите backend/run_extractors.py.')
        tasks = [(object_id, str(feature['properties']['id']), parking_center(feature['geometry']),
                  destinations[object_id])
                 for object_id, features in groups.items() for feature in features]
        handle, name = tempfile.mkstemp(prefix='walking_routes_', suffix='.tmp', dir=data_dir)
        os.close(handle)
        temporary = Path(name)
        missing = 0
        with closing(sqlite3.connect(temporary)) as db:
            db.executescript('''
                CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE routes (
                    object_id TEXT NOT NULL, parking_id TEXT NOT NULL,
                    origin TEXT NOT NULL, destination TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('ready', 'not_found')),
                    geometry TEXT, distance_meters REAL, duration_seconds REAL,
                    PRIMARY KEY(object_id, parking_id),
                    CHECK((status='ready' AND geometry IS NOT NULL AND distance_meters >= 0 AND duration_seconds >= 0)
                       OR (status='not_found' AND geometry IS NULL AND distance_meters IS NULL AND duration_seconds IS NULL)));
            ''')
            db.executemany('INSERT INTO metadata VALUES (?, ?)', [
                ('source_digest', digest), ('created_at', stamp),
                ('profile', ROUTES_VERSION), ('valhalla_url', VALHALLA_URL)])
            for index, (object_id, parking_id, origin, destination) in enumerate(tasks, 1):
                try:
                    result = walking_route(origin, destination)
                    status = 'ready'
                except HTTPException as error:
                    if error.status_code != 404:
                        raise RuntimeError(f'Объект {object_id}, парковка {parking_id}: {error.detail}') from error
                    result, status = None, 'not_found'
                    missing += 1
                db.execute('INSERT INTO routes VALUES (?, ?, ?, ?, ?, ?, ?, ?)', (
                    object_id, parking_id, json.dumps(origin), json.dumps(destination), status,
                    json.dumps(result['geometry'], allow_nan=False) if result is not None else None,
                    result['distanceMeters'] if result is not None else None,
                    result['durationSeconds'] if result is not None else None))
                print(f'[{index}/{len(tasks)}] Объект {object_id}, парковка {parking_id}: {status}', flush=True)
            if source_digest(data_dir) != digest:
                raise RuntimeError('Исходные данные изменились во время расчёта. Повторите запуск.')
            db.commit()
            if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise RuntimeError('Проверка целостности новой БД не пройдена.')
        os.replace(temporary, path)
        print(f'Готово: {path}. Маршрутов: {len(tasks)-missing}; не найдено: {missing}.')
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
        lock.rmdir()


if __name__ == '__main__':
    try:
        main()
    except (Exception, KeyboardInterrupt) as error:
        raise SystemExit(f'Расчёт не завершён; рабочая БД не заменена. {error}') from error
