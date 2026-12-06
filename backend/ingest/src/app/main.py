from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.router import api_router
from app.core.config import settings
from app.core.exception_handlers import register_exception_handlers
from app.core.http import create_http_client
from app.core.logger import logger
from app.platform.local import (
    FileObjectStore,
    InlineLauncher,
    InlineStep,
    RestAiRunner,
    StoreIncidentSink,
)
from app.platform.ports import Platform
from app.runner import run_ingest


def local_platform(client) -> Platform:
    """R2 en disco (.local-data/) y el job corriendo en el mismo proceso."""
    store = FileObjectStore(settings.local_data_dir)
    ai = None
    if settings.cf_account_id and settings.cf_ai_token:
        ai = RestAiRunner(client, settings.cf_account_id, settings.cf_ai_token)
    platform = Platform(store=store, sink=StoreIncidentSink(store), ai=ai, launcher=None)
    platform.launcher = InlineLauncher(
        lambda params, run_id: run_ingest(platform, InlineStep(), params, run_id)
    )
    return platform


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    app.state.http_client = create_http_client()
    # En el Worker, src/worker.py deja puesta la plataforma con los bindings
    if getattr(app.state, "platform", None) is None:
        app.state.platform = local_platform(app.state.http_client)
    logger.info("Ingest API lista (env=%s, model=%s)", settings.app_env, settings.severity_model)

    yield

    await app.state.http_client.aclose()


def create_app() -> FastAPI:
    app = FastAPI(title="Ingest API", version="0.1.0", lifespan=lifespan)
    register_exception_handlers(app)
    app.include_router(api_router, prefix="/api")
    return app


app = create_app()
