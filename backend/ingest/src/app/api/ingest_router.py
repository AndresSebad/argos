from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.dependencies import get_platform, get_store, require_admin
from app.pipeline.config_schema import SearchConfig
from app.pipeline.models import RunSummary
from app.platform.ports import Platform
from app.repositories.r2_store import IngestStore
from app.schemas.ingest import PreviewResponse, RunRequest, RunResponse
from app.services import config_service, run_service

router = APIRouter(prefix="/ingest", tags=["ingest"])
Store = Annotated[IngestStore, Depends(get_store)]


@router.get("/config", response_model=SearchConfig)
async def read_config(store: Store) -> SearchConfig:
    return await config_service.get_config(store)


@router.put("/config", response_model=SearchConfig, dependencies=[Depends(require_admin)])
async def replace_config(config: SearchConfig, store: Store) -> SearchConfig:
    return await config_service.put_config(store, config)


@router.post(
    "/config/preview", response_model=PreviewResponse, dependencies=[Depends(require_admin)]
)
async def preview_config(config: SearchConfig) -> PreviewResponse:
    return config_service.preview(config)


@router.get("/runs", response_model=list[RunSummary])
async def runs(store: Store, limit: Annotated[int, Query(ge=1, le=100)] = 20) -> list[RunSummary]:
    return await run_service.list_runs(store, limit)


@router.post(
    "/run", response_model=RunResponse, status_code=202, dependencies=[Depends(require_admin)]
)
async def run(
    body: RunRequest, platform: Annotated[Platform, Depends(get_platform)]
) -> RunResponse:
    return RunResponse(run_id=await run_service.trigger_run(platform, body.sources))
