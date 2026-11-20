"""Скрипт предрасчёта пешеходных маршрутов от парковок до объектов университета в SQLite."""
import json
import os
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException
from routes import DATA_DIR, _parking_zones_by_object
from walking import walking_route, valid_coordinate, source_digest, ROUTES_VERSION, VALHALLA_URL


def main(data_dir=DATA_DIR):
    """Выполняет пакетный расчёт пешеходных маршрутов между всеми привязанными парковками и объектами.

    Последовательность действий:
    1. Создаёт атомарную директорию-блокировку walking_routes.lock, предотвращая параллельные запуски.
    2. При наличии существующей рабочей базы создаёт её резервную копию средствами SQLite в route_backups/.
    3. Вычисляет контрольный хеш исходных данных (source_digest) и сопоставляет идентификаторы объектов.
    4. Во временном файле создаёт таблицы metadata и routes с проверками целостности (CHECK constraints).
    5. Для каждой связки (объект, парковка) запрашивает пешеходный маршрут от центра парковки
       до входа в здание через Valhalla (скорость 4.8 км/ч, пешеходный профиль).
    6. Сохраняет статус маршрута ('ready' либо 'not_found'), GeoJSON-геометрию, дистанцию и время.
    7. Проверяет неизменность исходных файлов и целостность базы (PRAGMA integrity_check).
    8. Атомарно заменяет рабочий файл walking_routes.sqlite3 новым снимком.

    Args:
        data_dir: Путь к рабочей директории данных.

    Raises:
        ValueError: Если объекты или их координаты некорректны либо не соответствуют выгрузке.
        RuntimeError: При ошибках вызова Valhalla, изменении исходников во время сборки или повреждении БД.
    """
    data_dir = Path(data_dir)
    path = data_dir / 'walking_routes.sqlite3'
    lock = data_dir / 'walking_routes.lock'

    # Атомарное создание блокировки: исключает одновременную сборку несколькими процессами.
    lock.mkdir()
    temporary = None
    try:
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
        if path.exists():
            # Резервное копирование текущей базы данных перед началом пересчёта.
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

        # Извлечение целевых координат входов для каждого объекта.
        destinations = {}
        for point in points:
            identifier = str(point['id'])
            destination = point.get('entranceCoords', point.get('coords'))
            if identifier in destinations or not valid_coordinate(destination):
                raise ValueError(f'Некорректный объект {identifier}')
            destinations[identifier] = destination
        if set(groups) != set(destinations):
            raise ValueError('Набор объектов изменился: сначала запустите backend/run_extractors.py.')

        # Формирование списка задач: (id объекта, id парковки, координаты центра парковки, координаты входа).
        tasks = [(object_id, str(feature['properties']['id']), feature['properties']['center'],
                  destinations[object_id])
                 for object_id, features in groups.items() for feature in features]

        # Создание временного файла новой базы данных в той же директории для последующей атомарной замены.
        handle, name = tempfile.mkstemp(prefix='walking_routes_', suffix='.tmp', dir=data_dir)
        os.close(handle)
        temporary = Path(name)
        missing = 0

        with closing(sqlite3.connect(temporary)) as db:
            # Инициализация схемы таблиц метаданных и маршрутов.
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

            # Расчёт маршрутов через сервис Valhalla и сохранение результатов.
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

            # Валидация неизменности исходных файлов во время длительного расчёта.
            if source_digest(data_dir) != digest:
                raise RuntimeError('Исходные данные изменились во время расчёта. Повторите запуск.')
            db.commit()

            # Проверка целостности созданного файла SQLite.
            if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise RuntimeError('Проверка целостности новой БД не пройдена.')

        # Атомарная замена рабочей базы данных подготовленным временным файлом.
        os.replace(temporary, path)
        print(f'Готово: {path}. Маршрутов: {len(tasks)-missing}; не найдено: {missing}.')
    finally:
        # Удаление временного файла и снятие блокировки при любом исходе.
        if temporary is not None:
            temporary.unlink(missing_ok=True)
        lock.rmdir()


if __name__ == '__main__':
    try:
        main()
    except (Exception, KeyboardInterrupt) as error:
        raise SystemExit(f'Расчёт не завершён; рабочая БД не заменена. {error}') from error
