"""Implementaciones locales: R2 en disco, stream como JSONL, pasos sin durabilidad."""

import asyncio
import json
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx

from app.core.domain_errors import ExternalServiceError


class FileObjectStore:
    def __init__(self, root: Path) -> None:
        self._root = root

    def _path(self, key: str) -> Path:
        path = (self._root / key).resolve()
        if self._root.resolve() not in path.parents:
            raise ValueError(f"Clave fuera del bucket: {key}")
        return path

    async def get_text(self, key: str) -> str | None:
        path = self._path(key)
        return path.read_text(encoding="utf-8") if path.exists() else None

    async def put_text(self, key: str, text: str, content_type: str = "application/json") -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    async def list_keys(self, prefix: str, limit: int = 1000) -> list[str]:
        if not self._root.exists():
            return []
        keys = sorted(str(p.relative_to(self._root)) for p in self._root.rglob("*") if p.is_file())
        return [k for k in keys if k.startswith(prefix)][:limit]

    async def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


class MemoryObjectStore:
    def __init__(self) -> None:
        self.objects: dict[str, str] = {}

    async def get_text(self, key: str) -> str | None:
        return self.objects.get(key)

    async def put_text(self, key: str, text: str, content_type: str = "application/json") -> None:
        self.objects[key] = text

    async def list_keys(self, prefix: str, limit: int = 1000) -> list[str]:
        return sorted(k for k in self.objects if k.startswith(prefix))[:limit]

    async def delete(self, key: str) -> None:
        self.objects.pop(key, None)


class StoreIncidentSink:
    """Simula el stream: escribe las filas como JSONL en `local-incidents/`."""

    def __init__(self, store) -> None:
        self._store = store
        self.rows: list[dict[str, Any]] = []

    async def send(self, rows: list[dict[str, Any]]) -> None:
        self.rows.extend(rows)
        body = "\n".join(json.dumps(row, ensure_ascii=False) for row in rows)
        await self._store.put_text(f"local-incidents/{uuid4().hex}.jsonl", body)


class RestAiRunner:
    """Workers AI por REST, para probar Jev/Clef en local."""

    def __init__(self, client: httpx.AsyncClient, account_id: str, token: str) -> None:
        self._client = client
        self._url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/"
        self._token = token

    async def run(self, model: str, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            response = await self._client.post(
                self._url + model,
                json=payload,
                headers={"Authorization": f"Bearer {self._token}"},
            )
        except httpx.HTTPError as exc:
            raise ExternalServiceError("Workers AI no respondió") from exc
        if not response.is_success:
            raise ExternalServiceError(f"Workers AI -> {response.status_code}")
        body = response.json()
        return body.get("result", body)


class InlineStep:
    """Corre cada paso en el momento, sin reintentos ni estado guardado."""

    def __init__(self) -> None:
        self.names: list[str] = []
        self.retries: dict[str, int | None] = {}

    async def do(
        self, name: str, fn: Callable[[], Awaitable[Any]], *, retries: int | None = None
    ) -> Any:
        self.names.append(name)
        self.retries[name] = retries
        # Igual que en Cloudflare: el resultado debe poder pasar por JSON
        return json.loads(json.dumps(await fn()))


class InlineLauncher:
    """En local, `POST /api/ingest/run` corre el job en segundo plano en el mismo proceso."""

    def __init__(self, run: Callable[[dict[str, Any], str], Awaitable[Any]]) -> None:
        self._run = run
        self._tasks: set[asyncio.Task] = set()

    async def create(self, params: dict[str, Any]) -> str:
        run_id = f"local-{uuid4().hex[:12]}"
        task = asyncio.create_task(self._run(params, run_id))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return run_id
