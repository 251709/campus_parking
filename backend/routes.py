import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, JSONResponse


DATA_DIR = Path(__file__).resolve().parent / "data"


version_api = "v1"

router = APIRouter(prefix=f"/api/{version_api}", tags=["Гео-данные"])


def _json_file_response(file_name: str, data_name: str) -> FileResponse:
    file_path = DATA_DIR / file_name
    if not file_path.is_file():
        raise HTTPException(
            status_code=500,
            detail=f"Файл '{file_path}' с данными '{data_name}' не найден.",
        )

    return FileResponse(path=file_path, media_type="application/json")


def _extract_tariffs(raw_tariffs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Сохраняет условия каждого тарифа, не смешивая цены для разных дней и ТС."""
    result: list[dict[str, Any]] = []
    for tariff in raw_tariffs:
        if tariff.get("is_deleted"):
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
    """Преобразует FeatureCollection из API Москвы в формат, понятный карте."""
    features = []
    for feature in raw.get("features", []):
        geometry = feature.get("geometry")
        attributes = feature.get("properties", {}).get("attributes", {})
        if not geometry or not attributes:
            continue

        # Исходные линии парковки (LineString/MultiLineString) не преобразуем в полигоны.
        paths = geometry.get("coordinates", [])
        if geometry.get("type") == "LineString":
            paths = [paths]
        elif geometry.get("type") != "MultiLineString":
            continue
        all_points = [point for path in paths for point in path if len(point) >= 2]
        if not all_points:
            continue
        center = [
            sum(p[0] for p in all_points) / len(all_points),
            sum(p[1] for p in all_points) / len(all_points),
        ]

        tariffs = _extract_tariffs(attributes.get("Tariffs") or [])

        features.append({
            "type": "Feature",
            "geometry": geometry,
            "properties": {
                "id": attributes.get("ID"),
                "zone": attributes.get("ParkingZoneNumber"),
                "capacity": attributes.get("CarCapacity"),
                "disabledCapacity": attributes.get("CarCapacityDisabled"),
                "address": attributes.get("Address"),
                "center": center,
                "tariffs": tariffs,
            },
        })

    return {"type": "FeatureCollection", "features": features}


@router.get("/points", summary="Получить данные о кампусах")
def points_router() -> FileResponse:
    return _json_file_response("points.json", "кампусов")

@router.get("/parking", summary="Получить данные о парковках")
def parking_router() -> FileResponse:
    return _json_file_response("parking_api.json", "парковок")


@router.get("/paid-parking", summary="Получить данные о платных парковках")
def paid_parking_router() -> FileResponse:
    return _json_file_response("paid_parking_api.json", "платных парковок")


@router.get("/parking-zones", summary="Получить данные о парковочных зонах (сырой формат API Москвы)")
def parking_zones_router() -> FileResponse:
    return _json_file_response("parking_zones_api.json", "парковочных зон")


@router.get("/parking-zones/geojson", summary="Получить парковочные зоны в формате GeoJSON для карты")
def parking_zones_geojson_router() -> JSONResponse:
    file_path = DATA_DIR / "parking_zones_api.json"
    if not file_path.is_file():
        raise HTTPException(
            status_code=500,
            detail="Файл с данными парковочных зон не найден.",
        )
    with file_path.open(encoding="utf-8") as f:
        raw = json.load(f)
    geojson = _parking_zones_to_geojson(raw)
    return JSONResponse(content=geojson)
