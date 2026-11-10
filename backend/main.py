from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from routes import router

APP_DIR = Path(__file__).resolve().parent.parent / "app"

app = FastAPI(title="Points")

app.include_router(router)
app.mount("/", StaticFiles(directory=APP_DIR, html=True), name="frontend")
