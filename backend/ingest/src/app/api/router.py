from fastapi import APIRouter

from app.api.health_router import router as health_router
from app.api.incidents_router import router as incidents_router
from app.api.ingest_router import router as ingest_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(ingest_router)
api_router.include_router(incidents_router)
