"""Interfaces de la plataforma. En Cloudflare son bindings; en local y tests, archivos y memoria."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Protocol


class ObjectStore(Protocol):
    """Bucket R2 (solo lo que usa el job)."""

    async def get_text(self, key: str) -> str | None: ...
    async def put_text(
        self, key: str, text: str, content_type: str = "application/json"
    ) -> None: ...
    async def list_keys(self, prefix: str, limit: int = 1000) -> list[str]: ...
    async def delete(self, key: str) -> None: ...


class IncidentSink(Protocol):
    """Stream de Basin Pipelines: recibe filas JSON y las escribe como Parquet en R2."""

    async def send(self, rows: list[dict[str, Any]]) -> None: ...


class AiRunner(Protocol):
    """Workers AI."""

    async def run(self, model: str, payload: dict[str, Any]) -> dict[str, Any]: ...


class WorkflowLauncher(Protocol):
    async def create(self, params: dict[str, Any]) -> str: ...


class StepRunner(Protocol):
    """Un paso durable del Workflow: se reintenta y su resultado queda guardado."""

    async def do(
        self, name: str, fn: Callable[[], Awaitable[Any]], *, retries: int | None = None
    ) -> Any:
        """`retries=0` corre el paso una sola vez (consultas de pago); None usa el defecto."""
        ...


class HechosSink(Protocol):
    """D1 que lee el MCP."""

    async def save(self, filas: list[tuple[Any, ...]]) -> None: ...


@dataclass
class Platform:
    store: ObjectStore
    sink: IncidentSink
    ai: AiRunner | None
    launcher: WorkflowLauncher | None
    hechos: HechosSink | None = None
