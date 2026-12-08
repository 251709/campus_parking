import json
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse


POINTS_FILE_PATH = "data/points.json"


version_api = "v1"

router = APIRouter(prefix=f"/api/{version_api}", tags=["Гео-данные"])


@router.get("/points", summary="Получить данные о кампусах")
def points_router():
    try:
        content = Path(POINTS_FILE_PATH).read_bytes()
    except FileNotFoundError as error:
        raise HTTPException(
            status_code=500,
            detail=f"Файл '{POINTS_FILE_PATH}' не найден в папке проекта.",
        ) from error

    try:
        return JSONResponse(content=json.loads(content))
    except ValueError as error:
        raise HTTPException(
            status_code=500,
            detail="Файл точек содержит некорректный JSON.",
        ) from error
