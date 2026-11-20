"""Экстрактор платных парковок (датасет 1681) с портала открытых данных Москвы (apidata.mos.ru)."""
import json
import os
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv

from get_box import get_diagonal_points_gps

# Пути к директории данных и файлам объектов и платных парковок.
DATA_DIR = Path(__file__).resolve().parent.parent / "data"
POINTS_FILE_PATH = DATA_DIR / "points.json"
PAID_PARKING_FILE_PATH = DATA_DIR / "paid_parking_api.json"

# Параметры запросов к API портала открытых данных Москвы.
API_URL = "https://apidata.mos.ru/v1/datasets/1681/features"
REQUEST_TIMEOUT_SECONDS = 30
PAGE_SIZE = 1000


def fetch_paid_parking() -> dict[str, Any]:
    """Выгружает данные платных парковок из датасета 1681 портала открытых данных Москвы.

    Для каждого объекта из points.json выполняет выборку по ограничивающему прямоугольнику (bbox).
    Исключает дубликаты записей по global_id и сериализованному ключу геометрии.

    Returns:
        Словарь в формате GeoJSON FeatureCollection.

    Raises:
        RuntimeError: При отсутствии ключа API_KEY или сбоях при выполнении запросов.
    """
    load_dotenv(Path(__file__).resolve().parent / ".env")
    api_key = os.getenv("API_KEY")
    if not api_key:
        raise RuntimeError(
            "API_KEY не задан. Укажите ключ в backend/extractors/.env "
            "или переменной окружения."
        )

    with POINTS_FILE_PATH.open(encoding="utf-8") as points_file:
        points: list[dict[str, Any]] = json.load(points_file)

    features: list[dict[str, Any]] = []
    seen_ids: set[Any] = set()
    seen_geometries: set[str] = set()

    for point in points:
        longitude, latitude = point["coords"]
        p1, p2 = get_diagonal_points_gps(latitude, longitude)
        bbox = ",".join(
            str(coordinate) for corner in (p1, p2) for coordinate in corner[::-1]
        )
        skip = 0

        # Постраничная загрузка данных для каждого ограничивающего прямоугольника.
        while True:
            try:
                response = requests.get(
                    API_URL,
                    params={
                        "api_key": api_key,
                        "bbox": bbox,
                        "$top": PAGE_SIZE,
                        "$skip": skip,
                    },
                    timeout=REQUEST_TIMEOUT_SECONDS,
                )
            except requests.RequestException as error:
                raise RuntimeError(
                    f"Не удалось получить данные платных парковок для точки "
                    f"{point.get('id')} (смещение {skip})."
                ) from error

            if not response.ok:
                raise RuntimeError(
                    f"API Москвы вернул HTTP {response.status_code} "
                    f"для точки {point.get('id')} (смещение {skip})."
                )

            try:
                page = response.json()
            except requests.exceptions.JSONDecodeError as error:
                raise RuntimeError(
                    f"API Москвы вернул некорректный JSON "
                    f"для точки {point.get('id')} (смещение {skip})."
                ) from error

            if not isinstance(page, dict) or not isinstance(
                page.get("features"), list
            ):
                raise RuntimeError(
                    f"API Москвы вернул неожиданный формат данных "
                    f"для точки {point.get('id')} (смещение {skip})."
                )

            page_features = page["features"]
            if any(not isinstance(feature, dict) for feature in page_features):
                raise RuntimeError(
                    f"API Москвы вернул некорректную запись "
                    f"для точки {point.get('id')} (смещение {skip})."
                )

            for feature in page_features:
                properties = feature.get("properties")
                attributes = (
                    properties.get("attributes")
                    if isinstance(properties, dict)
                    else None
                )
                if not isinstance(attributes, dict):
                    raise RuntimeError(
                        f"API Москвы вернул парковку без атрибутов "
                        f"для точки {point.get('id')}."
                    )

                record_id = attributes.get("global_id")
                geometry = feature.get("geometry")
                geometry_key = None
                if isinstance(geometry, dict) and isinstance(
                    geometry.get("coordinates"), list
                ):
                    geometry_key = json.dumps(
                        geometry["coordinates"],
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )

                # Дедупликация по идентификатору и сериализованной геометрии.
                if (
                    (record_id is None or record_id not in seen_ids)
                    and (
                        geometry_key is None
                        or geometry_key not in seen_geometries
                    )
                ):
                    features.append(feature)

                if record_id is not None:
                    seen_ids.add(record_id)
                if geometry_key is not None:
                    seen_geometries.add(geometry_key)

            if len(page_features) != PAGE_SIZE:
                break
            skip += PAGE_SIZE

    return {"features": features, "type": "FeatureCollection"}


def main() -> None:
    """Выгружает данные платных парковок и атомарно сохраняет их в JSON-файл."""
    feature_collection = fetch_paid_parking()
    if not feature_collection["features"]:
        print(
            "Сохранено платных парковок: 0 "
            f"(файл не изменён: {PAID_PARKING_FILE_PATH})"
        )
        return

    temporary_path = PAID_PARKING_FILE_PATH.with_suffix(".tmp")
    try:
        with temporary_path.open("w", encoding="utf-8") as parking_file:
            json.dump(feature_collection, parking_file, ensure_ascii=False, indent=2)
            parking_file.write("\n")
        temporary_path.replace(PAID_PARKING_FILE_PATH)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()

    print(
        f"Сохранено платных парковок: {len(feature_collection['features'])} "
        f"({PAID_PARKING_FILE_PATH})"
    )


if __name__ == "__main__":
    main()
