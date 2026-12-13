"""Маршруты API гео-данных объектов университета, парковок и пешеходных маршрутов."""
import json
import math
import os
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response
from parking_geometry import parking_center, area_rings

# Путь к директории хранения файлов данных.
DATA_DIR = Path(os.getenv(
    "CAMPUS_PARKING_DATA_DIR",
    str(Path(__file__).resolve().parent / "data"),
)).expanduser()

# Версия и префикс API.
version_api = "v1"

router = APIRouter(prefix=f"/api/{version_api}", tags=["Гео-данные"])


def _json_file_response(file_name: str, data_name: str) -> FileResponse:
    """Возвращает статический JSON-файл из директории данных с проверкой его существования.

    Args:
        file_name: Имя файла в директории DATA_DIR.
        data_name: Читаемое название данных для сообщения об ошибке при отсутствии файла.

    Returns:
        FileResponse с типом содержимого application/json.

    Raises:
        HTTPException: 503 — если файл данных не найден на диске.
    """
    file_path = DATA_DIR / file_name
    if not file_path.is_file():
        raise HTTPException(
            status_code=503,
            detail=f"Данные '{data_name}' пока недоступны.",
        )

    return FileResponse(path=file_path, media_type="application/json")


def _extract_tariffs(raw_tariffs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Нормализует список тарифов парковки, сохраняя параметры каждого тарифного плана.

    Исключает помеченные на удаление записи (is_deleted) и преобразует поля к единой структуре.

    Args:
        raw_tariffs: Сырой список словарей тарифов из выгрузки.

    Returns:
        Список очищенных словарей тарифов.
    """
    result: list[dict[str, Any]] = []
    for tariff in raw_tariffs:
        if not isinstance(tariff, dict) or tariff.get("is_deleted"):
            continue
        result.append({
            "type": tariff.get("TariffType"),
            "period": tariff.get("TariffPeriod"),
            "timeRange": tariff.get("TimeRange"),
            "vehicleType": tariff.get("VehicleTypeForThisTariff"),
            "hourPrice": tariff.get("HourPrice"),
            "firstMinutesNumber": tariff.get("FirstMinutesNumber"),
            "firstMinutesPrice": tariff.get("FirstMinutesPrice"),
            "firstHoursNumber": tariff.get("FirstHoursNumber"),
            "firstHoursPrice": tariff.get("FirstHoursPrice"),
            "followingHoursNumber": tariff.get("FollowingHoursNumber"),
            "followingHoursPrice": tariff.get("FollowingHoursPrice"),
            "restOfTheDayPrice": tariff.get("RestOfTheDayPrice"),
        })
    return result


def _parking_zones_to_geojson(raw: dict[str, Any]) -> dict[str, Any]:
    """Преобразует сырую выгрузку парковочных зон в нормализованный GeoJSON FeatureCollection.

    Вычисляет координаты центра для каждой парковки (parking_center), очищает тарифы
    и сохраняет привязки к объектам в свойствах объекта (properties).

    Args:
        raw: Исходный словарь FeatureCollection из parking_zones_api.json.

    Returns:
        Нормализованный словарь FeatureCollection с вычисленными центрами.

    Raises:
        ValueError: Если в выгрузке отсутствует корректный радиус поиска.
    """
    radius = raw.get("searchRadiusMeters")
    if (not isinstance(radius, (int, float)) or isinstance(radius, bool)
            or not math.isfinite(radius) or radius <= 0):
        raise ValueError("В выгрузке отсутствует корректный searchRadiusMeters. Повторите сбор парковок.")
    features = []
    seen_ids = set()
    for feature in raw.get("features", []):
        if not isinstance(feature, dict):
            continue
        geometry = feature.get("geometry")
        properties = feature.get("properties") or {}
        attributes = properties.get("attributes") if isinstance(properties, dict) else None
        if not isinstance(geometry, dict) or not isinstance(attributes, dict):
            continue
        record_id = attributes.get("ID")
        if record_id is None:
            record_id = attributes.get("global_id")
        if (not isinstance(record_id, (str, int)) or isinstance(record_id, bool)
                or not str(record_id).strip() or str(record_id) in seen_ids
                or attributes.get("is_deleted")):
            continue

        # Линейная геометрия парковки (LineString/MultiLineString) сохраняется в исходном виде.
        paths = geometry.get("coordinates", [])
        if geometry.get("type") == "LineString":
            paths = [paths]
        elif geometry.get("type") != "MultiLineString":
            continue

        # Проверка валидности всех отрезков и координат точек.
        if (not isinstance(paths, list) or not paths
                or any(not isinstance(path, list) or len(path) < 2 for path in paths)):
            continue
        all_points = [point for path in paths for point in path]
        if any(not _valid_coordinate(point) for point in all_points):
            continue
        center = parking_center(geometry)
        rings = area_rings(paths)

        raw_tariffs = attributes.get("Tariffs")
        tariffs = _extract_tariffs(raw_tariffs if isinstance(raw_tariffs, list) else [])
        seen_ids.add(str(record_id))

        features.append({
            "type": "Feature",
            "geometry": geometry,
            "properties": {
                "id": record_id,
                **({"objectIds": properties["objectIds"]}
                   if isinstance(properties.get("objectIds"), list) else {}),
                "zone": attributes.get("ParkingZoneNumber"),
                "capacity": attributes.get("CarCapacity"),
                "disabledCapacity": attributes.get("CarCapacityDisabled"),
                "address": attributes.get("Address"),
                "center": center,
                "areaRings": rings,
                "tariffs": tariffs,
            },
        })

    return {"type": "FeatureCollection", "features": features,
            "searchRadiusMeters": radius}


def _valid_coordinate(point: Any) -> bool:
    """Проверяет корректность формата и числовых значений координат [долгота, широта].

    Args:
        point: Проверяемый объект координат.

    Returns:
        True, если координаты валидны.
    """
    return (isinstance(point, list) and len(point) >= 2
            and all(isinstance(value, (int, float)) and not isinstance(value, bool)
                    and math.isfinite(value) for value in point)
            and abs(point[0]) <= 180 and abs(point[1]) <= 90)


@lru_cache(maxsize=2)
def _parking_geojson_bytes(path: Path, mtime_ns: int, size: int) -> bytes:
    """Кэширует сериализованный нормализованный GeoJSON в памяти по штампу времени файла.

    Args:
        path: Путь к файлу parking_zones_api.json.
        mtime_ns: Время последней модификации файла в наносекундах.
        size: Размер файла в байтах.

    Returns:
        Сериализованные байты JSON-ответа.

    Raises:
        ValueError: Если структура файла некорректна.
    """
    with path.open(encoding="utf-8") as file:
        raw = json.load(file)
    if not isinstance(raw, dict) or not isinstance(raw.get("features"), list):
        raise ValueError("Ожидался FeatureCollection")
    return json.dumps(_parking_zones_to_geojson(raw), ensure_ascii=False,
                      allow_nan=False, separators=(",", ":")).encode("utf-8")


@router.get("/points", summary="Получить данные о кампусах")
def points_router() -> FileResponse:
    """Возвращает JSON-список объектов университета из локального файла points.json."""
    response = _json_file_response("points.json", "кампусов")
    try:
        with (DATA_DIR / "points.json").open(encoding="utf-8") as file:
            points = json.load(file)
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise HTTPException(
            status_code=503,
            detail="Данные кампусов недоступны или содержат некорректный JSON.",
        ) from error
    if not isinstance(points, list):
        raise HTTPException(
            status_code=503,
            detail="Данные кампусов должны быть JSON-массивом.",
        )
    return response


@router.get("/parking", summary="Получить данные о парковках")
def parking_router() -> FileResponse:
    """Возвращает JSON-список парковок из датасета 622."""
    return _json_file_response("parking_api.json", "парковок")


@router.get("/paid-parking", summary="Получить данные о платных парковках")
def paid_parking_router() -> FileResponse:
    """Возвращает JSON-список платных парковок из датасета 1681."""
    return _json_file_response("paid_parking_api.json", "платных парковок")


@router.get("/parking-zones", summary="Получить данные о парковочных зонах (сырой формат API Москвы)")
def parking_zones_router() -> FileResponse:
    """Возвращает сырой GeoJSON парковочных зон из файла parking_zones_api.json."""
    return _json_file_response("parking_zones_api.json", "парковочных зон")


@router.get("/parking-zones/geojson", summary="Получить парковочные зоны в формате GeoJSON для карты")
def parking_zones_geojson_router() -> Response:
    """Возвращает нормализованный GeoJSON FeatureCollection с центрами парковок для карты.

    Returns:
        Response с нормализованным GeoJSON в формате application/json.

    Raises:
        HTTPException: 503 — если данные парковочных зон недоступны или повреждены.
    """
    file_path = DATA_DIR / "parking_zones_api.json"
    try:
        stat = file_path.stat()
        content = _parking_geojson_bytes(file_path, stat.st_mtime_ns, stat.st_size)
    except (OSError, ValueError, TypeError):
        raise HTTPException(
            status_code=503,
            detail="Данные парковочных зон недоступны или повреждены.",
        ) from None
    return Response(content=content, media_type="application/json")


def _parking_zones_by_object(raw: dict[str, Any]) -> dict[str, Any]:
    """Группирует нормализованные парковочные зоны по идентификаторам объектов университета.

    Проверяет наличие метаданных кругового отбора (searchArea == 'circle') и валидность связей.

    Args:
        raw: Словарь выгрузки парковочных зон.

    Returns:
        Словарь с радиусом поиска и группами парковок по идентификаторам объектов.

    Raises:
        ValueError: Если данные не соответствуют требованиям кругового отбора.
    """
    # Проверяем, что выгрузка сформирована с использованием кругового отбора и содержит список идентификаторов объектов.
    ids = raw.get("objectIds")
    if raw.get("searchArea") != "circle" or not isinstance(ids, list):
        raise ValueError("Повторите сбор парковок: требуется выгрузка с круговым отбором")
    if any(not isinstance(i, (str, int)) or isinstance(i, bool) or not str(i).strip() for i in ids):
        raise ValueError("Некорректные идентификаторы объектов в выгрузке")
    normalized = _parking_zones_to_geojson(raw)
    groups = {str(i): [] for i in ids}
    for feature in normalized["features"]:
        links = feature["properties"].get("objectIds")
        if not isinstance(links, list):
            raise ValueError("В выгрузке нет привязок парковки к объектам")
        for identifier in set(map(str, links)):
            if identifier not in groups:
                raise ValueError("Привязка ссылается на неизвестный объект")
            groups[identifier].append(feature)
    return {"searchRadiusMeters": normalized["searchRadiusMeters"], "parkingsByObjectId": groups}


@lru_cache(maxsize=2)
def _parking_groups_bytes(path: Path, mtime_ns: int, size: int) -> bytes:
    """Кэширует сгруппированные по объектам парковки в памяти на основе штампа времени файла.

    Args:
        path: Путь к файлу выгрузки.
        mtime_ns: Время модификации файла в наносекундах.
        size: Размер файла в байтах.

    Returns:
        Сериализованные байты JSON-ответа.

    Raises:
        ValueError: Если структура выгрузки некорректна.
    """
    with path.open(encoding="utf-8") as file:
        raw = json.load(file)
    if not isinstance(raw, dict) or not isinstance(raw.get("features"), list):
        raise ValueError("Ожидалась выгрузка парковок")
    return json.dumps(_parking_zones_by_object(raw), ensure_ascii=False, allow_nan=False,
                      separators=(",", ":")).encode("utf-8")


@router.get("/parking-zones/by-object", summary="Парковки всех объектов, сгруппированные по ID")
def parking_zones_by_object_router() -> Response:
    """Возвращает парковки, сгруппированные по ID объектов университета, и радиус поиска.

    Returns:
        Response со сгруппированными по объектам парковками в формате application/json.

    Raises:
        HTTPException: 503 — если выгрузка парковочных зон отсутствует или повреждена.
    """
    path = DATA_DIR / "parking_zones_api.json"
    try:
        stat = path.stat()
        content = _parking_groups_bytes(path, stat.st_mtime_ns, stat.st_size)
    except (OSError, ValueError, TypeError):
        raise HTTPException(status_code=503, detail=
            "Нет корректной выгрузки с круговым отбором. Запустите backend/run_extractors.py.") from None
    return Response(content=content, media_type="application/json")


@router.get('/points/{point_id}/walking-route', summary='Готовый пеший маршрут из SQLite')
def point_walking_route(point_id: int, parking_id: str):
    """Возвращает сохранённый в SQLite пешеходный маршрут от парковки до входа в объект.

    Args:
        point_id: Идентификатор объекта университета.
        parking_id: Идентификатор выбранной парковки из параметра запроса.

    Returns:
        Словарь с геометрией LineString, расстоянием в метрах и длительностью ходьбы.

    Raises:
        HTTPException: 404 — если маршрут не найден.
        HTTPException: 503 — если база данных маршрутов недоступна.
    """
    from walking import stored_route
    return stored_route(DATA_DIR, point_id, parking_id)


@router.get('/points/{point_id}/walking-metrics', summary='Пешие расстояния и время без геометрии')
def point_walking_metrics(point_id: int):
    """Возвращает компактный словарь пеших расстояний и длительности ходьбы для парковок объекта.

    Args:
        point_id: Идентификатор объекта университета.

    Returns:
        Словарь с числовыми метриками парковок без геометрии.

    Raises:
        HTTPException: 404 — если объект не найден.
        HTTPException: 503 — если база данных маршрутов недоступна.
    """
    from walking import stored_metrics
    return stored_metrics(DATA_DIR, point_id)
