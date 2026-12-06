"""Adaptadores sobre los bindings del Worker (solo se importa dentro del runtime de Cloudflare)."""

import json
from collections.abc import Awaitable, Callable
from typing import Any

from js import JSON, Object  # type: ignore[import-not-found]
from pyodide.ffi import to_js  # type: ignore[import-not-found]

from app.repositories.hechos import NEW_COLUMNS, ROWS_PER_INSERT, SCHEMA, insert_sql


def js(value: Any) -> Any:
    """dict de Python -> objeto JS plano."""
    return to_js(value, dict_converter=Object.fromEntries)


def py(value: Any) -> Any:
    """Objeto JS -> estructura de Python, pasando por JSON (evita JsProxy anidados)."""
    if value is None:
        return None
    if hasattr(value, "to_py"):
        return json.loads(JSON.stringify(value))
    return value


class R2ObjectStore:
    def __init__(self, bucket: Any) -> None:
        self._bucket = bucket

    async def get_text(self, key: str) -> str | None:
        obj = await self._bucket.get(key)
        if obj is None:
            return None
        return await obj.text()

    async def put_text(self, key: str, text: str, content_type: str = "application/json") -> None:
        await self._bucket.put(key, text, js({"httpMetadata": {"contentType": content_type}}))

    async def list_keys(self, prefix: str, limit: int = 1000) -> list[str]:
        keys: list[str] = []
        cursor = None
        while len(keys) < limit:
            options: dict[str, Any] = {"prefix": prefix, "limit": min(1000, limit - len(keys))}
            if cursor:
                options["cursor"] = cursor
            page = await self._bucket.list(js(options))
            keys.extend(obj.key for obj in page.objects)
            if not page.truncated:
                break
            cursor = page.cursor
        return keys

    async def delete(self, key: str) -> None:
        await self._bucket.delete(key)


class StreamIncidentSink:
    def __init__(self, stream: Any) -> None:
        self._stream = stream

    async def send(self, rows: list[dict[str, Any]]) -> None:
        await self._stream.send(js(rows))


class D1HechosSink:
    def __init__(self, db: Any) -> None:
        self._db = db

    async def save(self, filas: list[tuple[Any, ...]]) -> None:
        # Una sentencia por lote, en orden. `db.batch` con statements creados en Python falla
        # en Pyodide ("borrowed proxy was automatically destroyed").
        await self._db.prepare(SCHEMA).run()
        for name, kind in NEW_COLUMNS.items():
            try:
                await self._db.prepare(f"ALTER TABLE hechos ADD COLUMN {name} {kind}").run()
            except Exception:  # noqa: BLE001, S110 - la columna ya existe
                pass
        for start in range(0, len(filas), ROWS_PER_INSERT):
            chunk = filas[start : start + ROWS_PER_INSERT]
            values = [value for fila in chunk for value in fila]
            await self._db.prepare(insert_sql(len(chunk))).bind(*values).run()


class BindingAiRunner:
    def __init__(self, ai: Any) -> None:
        self._ai = ai

    async def run(self, model: str, payload: dict[str, Any]) -> dict[str, Any]:
        return py(await self._ai.run(model, js(payload)))


class BindingWorkflowLauncher:
    def __init__(self, workflow: Any) -> None:
        self._workflow = workflow

    async def create(self, params: dict[str, Any]) -> str:
        instance = await self._workflow.create(params=js(params))
        return str(instance.id)


class CloudflareStep:
    def __init__(self, step: Any) -> None:
        self._step = step

    async def do(
        self, name: str, fn: Callable[[], Awaitable[Any]], *, retries: int | None = None
    ) -> Any:
        config = None if retries is None else {"retries": {"limit": retries, "delay": "1 second"}}

        @self._step.do(name, config=config)
        async def _run():
            return await fn()

        return py(await _run())
