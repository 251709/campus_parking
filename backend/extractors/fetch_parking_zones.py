import json
import math
import os
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv

from get_box import get_diagonal_points_gps


DATA_DIR = Path(__file__).resolve().parent.parent / "data"
POINTS_FILE_PATH = DATA_DIR / "points.json"
PARKING_ZONES_FILE_PATH = DATA_DIR / "parking_zones_api.json"
API_URL = "https://apidata.mos.ru/v1/datasets/623/features"
REQUEST_TIMEOUT_SECONDS = 30
PAGE_SIZE = 1000
# Единственная настройка радиуса. После изменения повторите сбор данных.
SEARCH_RADIUS_METERS = 500


def fetch_parking_zones() -> dict[str, Any]:
    radius = SEARCH_RADIUS_METERS
    if (not isinstance(radius, (int, float)) or isinstance(radius, bool)
            or not math.isfinite(radius) or radius <= 0):
        raise ValueError("SEARCH_RADIUS_METERS должен быть положительным числом метров")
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
    by_id: dict[str, dict[str, Any]] = {}

    for point in points:
        longitude, latitude = point["coords"]
        p1, p2 = get_diagonal_points_gps(
            latitude, longitude, distance_km=radius * math.sqrt(2) / 1000
        )
        bbox = ",".join(
            str(coordinate) for coordinate in (
                min(p1[1], p2[1]), min(p1[0], p2[0]),
                max(p1[1], p2[1]), max(p1[0], p2[0]),
            )
        )
        skip = 0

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
                    f"Не удалось получить данные парковочных зон для точки "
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
                if record_id is None:
                    record_id = attributes.get("ID")
                if record_id is None:
                    raise RuntimeError("API Москвы вернул парковку без идентификатора.")
                # Совпадение геометрии не означает совпадение парковки:
                # у разных записей могут быть разные номера зон и тарифы.
                record_key = str(record_id)
                if record_key not in by_id:
                    feature["properties"]["campusIds"] = []
                    features.append(feature)
                    by_id[record_key] = feature
                campus_ids = by_id[record_key]["properties"]["campusIds"]
                if point["id"] not in campus_ids:
                    campus_ids.append(point["id"])

            if len(page_features) != PAGE_SIZE:
                break
            skip += PAGE_SIZE

    return {"features": features, "type": "FeatureCollection",
            "searchRadiusMeters": radius}


def main() -> None:
    feature_collection = fetch_parking_zones()
    temporary_path = PARKING_ZONES_FILE_PATH.with_suffix(".tmp")
    try:
        with temporary_path.open("w", encoding="utf-8") as parking_file:
            json.dump(feature_collection, parking_file, ensure_ascii=False, indent=2)
            parking_file.write("\n")
        temporary_path.replace(PARKING_ZONES_FILE_PATH)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()

    print(
        f"Сохранено парковочных зон: {len(feature_collection['features'])} "
        f"({PARKING_ZONES_FILE_PATH})"
    )


if __name__ == "__main__":
    main()
