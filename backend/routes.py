from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse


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


@router.get("/points", summary="Получить данные о кампусах")
def points_router() -> FileResponse:
    return _json_file_response("points.json", "кампусов")

@router.get("/parking", summary="Получить данные о парковках")
def parking_router() -> FileResponse:
    return _json_file_response("parking_api.json", "парковок")


@router.get("/paid-parking", summary="Получить данные о платных парковках")
def paid_parking_router() -> FileResponse:
    return _json_file_response("paid_parking_api.json", "платных парковок")


@router.get("/parking-zones", summary="Получить данные о парковочных зонах")
def parking_zones_router() -> FileResponse:
    return _json_file_response("parking_zones_api.json", "парковочных зон")
