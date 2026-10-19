from fastapi import FastAPI
from routes import router

app = FastAPI(title="Points")

app.include_router(router)
