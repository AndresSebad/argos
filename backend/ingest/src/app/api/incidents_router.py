from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.dependencies import get_basin
from app.repositories.basin_sql import BasinSqlClient
from app.schemas.ingest import CommuneSummary
from app.services import incident_service

router = APIRouter(prefix="/incidents", tags=["incidents"])


@router.get("/summary", response_model=list[CommuneSummary])
async def summary(
    basin: Annotated[BasinSqlClient, Depends(get_basin)],
    since_hours: Annotated[int, Query(ge=1, le=24 * 90)] = 24,
    min_severity: Annotated[int, Query(ge=1, le=5)] = 1,
) -> list[CommuneSummary]:
    """Gravedad agregada por comuna. La pieza de priorización también puede ir directo a Basin SQL."""
    return await incident_service.commune_summary(basin, since_hours, min_severity)
