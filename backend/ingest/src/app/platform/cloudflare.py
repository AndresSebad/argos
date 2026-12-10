"""Adaptadores sobre los bindings del Worker (solo se importa dentro del runtime de Cloudflare)."""

import json
from collections.abc import Awaitable, Callable
from typing import Any

from js import JSON, Object  # type: ignore[import-not-found]
from pyodide.ffi import to_js  # type: ignore[import-not-found]

from app.pipeline.eventos import VENTANA_DIAS, agrupar
from app.repositories.hechos import (
    NEW_COLUMNS,
    ROWS_PER_INSERT,
    SCHEMA,
    fila_a_hecho,
    hecho_a_fila,
    insert_sql,
)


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


class NullIncidentSink:
    """Sin stream: los hechos solo quedan en D1 (la copia en Parquet se dejó de usar)."""

    async def send(self, rows: list[dict[str, Any]]) -> None:
        return None


class D1HechosSink:
    """Guarda un hecho por suceso: las publicaciones nuevas se suman a un hecho ya guardado
    (más menciones) en vez de agregar otra fila."""

    def __init__(self, db: Any) -> None:
        self._db = db

    async def save(self, filas: list[tuple[Any, ...]]) -> None:
        await self._db.prepare(SCHEMA).run()
        for name, kind in NEW_COLUMNS.items():
            try:
                await self._db.prepare(f"ALTER TABLE hechos ADD COLUMN {name} {kind}").run()
            except Exception:  # noqa: BLE001, S110 - la columna ya existe
                pass
        nuevos = [fila_a_hecho(f) for f in filas]
        creados, cambiados = agrupar(nuevos, await self._existentes(nuevos))
        # Una sentencia por lote, en orden. `db.batch` con statements creados en Python falla
        # en Pyodide ("borrowed proxy was automatically destroyed").
        for start in range(0, len(creados), ROWS_PER_INSERT):
            chunk = creados[start : start + ROWS_PER_INSERT]
            values = [value for hecho in chunk for value in hecho_a_fila(hecho)]
            await self._db.prepare(insert_sql(len(chunk))).bind(*values).run()
        for hecho in cambiados:
            fila = hecho_a_fila(hecho)
            await self._db.prepare(
                "UPDATE hechos SET menciones = ?, fuentes = ?, miembros = ?, "
                "url = COALESCE(url, NULLIF(?, '')), texto = COALESCE(texto, NULLIF(?, '')), "
                "lat = NULLIF(?, -999), lon = NULLIF(?, -999), lugar = NULLIF(?, ''), "
                "precision = NULLIF(?, '') "
                "WHERE item_id = ? AND comuna_id = ? AND tipo = ?"
            ).bind(
                fila[15], fila[16], fila[17], fila[9], fila[10], fila[11], fila[12], fila[13],
                fila[14], hecho["item_id"], hecho["comuna_id"], hecho["tipo"],
            ).run()

    async def _existentes(self, nuevos: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Hechos ya guardados de las mismas comunas y fechas cercanas."""
        if not nuevos:
            return []
        comunas = sorted({h["comuna_id"] for h in nuevos})
        desde = min(h["fecha"] for h in nuevos)[:10]
        marcas = ", ".join("?" for _ in comunas)
        result = await self._db.prepare(
            "SELECT item_id, comuna_id, tipo, fuente, fecha, titulo, url, texto, lat, lon, "
            "lugar, precision, menciones, fuentes, miembros FROM hechos "
            f"WHERE comuna_id IN ({marcas}) AND substr(fecha, 1, 10) >= date(?, ?)"
        ).bind(*comunas, desde, f"-{VENTANA_DIAS} days").all()
        existentes = []
        for r in py(result.results):
            hecho = dict(r)
            hecho["menciones"] = hecho.get("menciones") or 1
            hecho["fuentes"] = [x for x in (hecho.get("fuentes") or hecho["fuente"]).split(",") if x]
            hecho["miembros"] = [
                x for x in (hecho.get("miembros") or hecho["item_id"]).split(",") if x
            ]
            existentes.append(hecho)
        return existentes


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
