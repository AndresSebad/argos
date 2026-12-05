from fastapi import APIRouter

from app.api.files_router import router as files_router
from app.api.health_router import router as health_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(files_router)
