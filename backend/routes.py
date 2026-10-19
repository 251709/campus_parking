import os
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse


POINTS_FILE_PATH = "data/points.json"


version_api = "v1"

router = APIRouter(prefix=f"/api/{version_api}", tags=["Гео-данные"])


@router.get("/points", summary="Получить данные о кампусах")
def points_router():
    if not os.path.exists(POINTS_FILE_PATH):
        raise HTTPException(
            status_code=500,
            detail=f"Файл '{POINTS_FILE_PATH}' не найден в папке проекта.",
        )

    return FileResponse(
        path=POINTS_FILE_PATH, media_type="application/json"
    )
