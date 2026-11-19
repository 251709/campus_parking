"""Главный модуль приложения FastAPI: инициализация сервера, подключение API-маршрутов и раздача статики фронтенда."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from routes import router

# Путь к директории с файлами клиентской части приложения.
APP_DIR = Path(__file__).resolve().parent.parent / "app"

# Экземпляр приложения FastAPI.
app = FastAPI(title="Points")

# Подключение маршрутов гео-данных и пешеходных маршрутов.
app.include_router(router)

# Раздача статических файлов фронтенда (HTML, CSS, JS) из корневого пути.
app.mount("/", StaticFiles(directory=APP_DIR, html=True), name="frontend")
