from app.core.domain_errors import DatabaseUnavailableError
from app.pipeline.models import RunSummary
from app.platform.ports import Platform
from app.repositories.r2_store import IngestStore


async def list_runs(store: IngestStore, limit: int) -> list[RunSummary]:
    return await store.list_runs(limit)


async def trigger_run(platform: Platform, sources: list[str] | None) -> str:
    if platform.launcher is None:
        raise DatabaseUnavailableError("El Workflow no está disponible")
    params: dict = {"trigger": "manual"}
    if sources:
        params["sources"] = sources
    return await platform.launcher.create(params)
