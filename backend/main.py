"""Главный модуль приложения FastAPI: инициализация сервера, подключение API-маршрутов и раздача статики фронтенда."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from observability import setup_logging, install
from routes import router

# Путь к директории с файлами клиентской части приложения.
APP_DIR = Path(__file__).resolve().parent.parent / "app"

# Экземпляр приложения FastAPI.
setup_logging()
app = FastAPI(title="Points")
install(app)

# Настройка CORS для беспрепятственной работы через туннели и с мобильных устройств.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Подключение маршрутов гео-данных и пешеходных маршрутов.
app.include_router(router)

# Раздача статических файлов фронтенда (HTML, CSS, JS) из корневого пути.
app.mount("/", StaticFiles(directory=APP_DIR, html=True), name="frontend")
