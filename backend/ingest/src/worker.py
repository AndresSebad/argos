"""Entrada del Python Worker argos-ingest: la API (FastAPI) y el Workflow con cron."""

import os

from workers import WorkflowEntrypoint, asgi, env

# La config se lee de os.environ al importar la app: primero se copian vars y secrets.
# Agrega aquí cada variable nueva.
_ENV_NAMES = (
    "APP_ENV",
    "HTTP_TIMEOUT",
    "SEVERITY_MODEL",
    "MATCH_MODEL",
    "LLM_BASE_URL",
    "LLM_MODEL",
    "LLM_API_KEY",
    "GEOCODER_URL",
    "GEOCODER_KEY",
    "INGEST_ADMIN_TOKEN",
    "TREG_TOKEN",
    "BASIN_SQL_ACCOUNT_ID",
    "BASIN_SQL_BUCKET",
    "BASIN_SQL_TABLE",
    "BASIN_SQL_TOKEN",
)


def _copy_env(bindings) -> None:
    for name in _ENV_NAMES:
        value = getattr(bindings, name, None)
        if value is not None:
            os.environ[name] = str(value)


_copy_env(env)

from app.core.config import settings
from app.main import app
from app.platform.cloudflare import (
    BindingAiRunner,
    BindingWorkflowLauncher,
    CloudflareStep,
    D1HechosSink,
    NullIncidentSink,
    R2ObjectStore,
    StreamIncidentSink,
    py,
)
from app.platform.ports import Platform
from app.runner import run_ingest


def cloudflare_platform(bindings) -> Platform:
    ai = getattr(bindings, "AI", None)
    workflow = getattr(bindings, "INGEST_WORKFLOW", None)
    db = getattr(bindings, "DB", None)
    # El stream de Pipelines es opcional: argos-ingest no lo usa (los hechos van a D1).
    stream = getattr(bindings, "INCIDENTS_STREAM", None)
    return Platform(
        store=R2ObjectStore(bindings.INGEST_BUCKET),
        sink=StreamIncidentSink(stream) if stream is not None else NullIncidentSink(),
        ai=BindingAiRunner(ai) if ai is not None else None,
        launcher=BindingWorkflowLauncher(workflow) if workflow is not None else None,
        hechos=D1HechosSink(db) if db is not None else None,
    )


app.state.platform = cloudflare_platform(env)


def _field(event, name: str):
    try:
        value = event[name]
    except KeyError, TypeError:
        value = getattr(event, name, None)
    return py(value)


class IngestWorkflow(WorkflowEntrypoint):
    """Cada disparo del cron (o POST /api/ingest/run) crea una instancia."""

    async def run(self, event, step):
        # Relee la config en cada corrida: lo leído al arrancar puede no traer los secrets
        _copy_env(self.env)
        settings.__init__()
        params = _field(event, "payload") or {"trigger": "cron"}
        run_id = str(_field(event, "instanceId") or _field(event, "instance_id") or "sin-id")
        return await run_ingest(cloudflare_platform(self.env), CloudflareStep(step), params, run_id)


class Default(asgi.entrypoint(app)):
    """La API (fetch) y el Cron Trigger de wrangler.jsonc (cada 15 min), que crea una instancia.

    El Workflow decide qué búsquedas tocan (`every_minutes` de cada una en la config): con el cron
    cada 15 min corren las de 15 (prensa de D23, `rm-violentos` con X reciente) y cada hora las de
    60 (incluida la búsqueda de pago en X).
    """

    async def scheduled(self, *_args):
        await BindingWorkflowLauncher(self.env.INGEST_WORKFLOW).create({"trigger": "cron"})
