"""Entrada del Python Worker hack-leystop. Solo expone el Workflow (sin API)."""

import json

from js import JSON, Object  # type: ignore[import-not-found]
from pyodide.ffi import to_js  # type: ignore[import-not-found]
from workers import Response, WorkerEntrypoint, WorkflowEntrypoint

from leystop.client import LeyStopClient, create_http_client
from leystop.job import run_job


def js(value):
    return to_js(value, dict_converter=Object.fromEntries)


def py(value):
    return json.loads(JSON.stringify(value)) if hasattr(value, "to_py") else value


class R2Store:
    def __init__(self, bucket):
        self._bucket = bucket

    async def get_text(self, key):
        obj = await self._bucket.get(key)
        return None if obj is None else await obj.text()

    async def put_text(self, key, text):
        await self._bucket.put(key, text, js({"httpMetadata": {"contentType": "application/json"}}))


class Sink:
    def __init__(self, stream):
        self._stream = stream

    async def send(self, rows):
        await self._stream.send(js(rows))


class Step:
    def __init__(self, step):
        self._step = step

    async def do(self, name, fn):
        @self._step.do(name)
        async def _run():
            return await fn()

        return py(await _run())


class LeyStopWorkflow(WorkflowEntrypoint):
    async def run(self, event, step):
        try:
            params = py(event["payload"]) or {}
            run_id = str(event["instanceId"])
        except KeyError, TypeError:
            params = py(getattr(event, "payload", None)) or {}
            run_id = str(getattr(event, "instanceId", "sin-id"))
        # Perfil "propio": se identifica como el proyecto, sin imitar un navegador
        async with create_http_client("propio") as http:
            return await run_job(
                LeyStopClient(http),
                R2Store(self.env.LEYSTOP_BUCKET),
                Sink(self.env.LEYSTOP_STREAM),
                Step(step),
                params,
                run_id,
            )


class Default(WorkerEntrypoint):
    async def fetch(self, request):
        return Response("Not found", status=404)
