"""Contratos internos del job."""

import hashlib
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.sources.base import SourceOutput

SCHEMA_VERSION = 1


def make_item_id(item: SourceOutput) -> str:
    key = item.external_id or item.url or f"{item.title}|{item.published_at}"
    return hashlib.sha256(f"{item.source}|{key}".encode()).hexdigest()[:32]


def content_hash(item: SourceOutput) -> str:
    return hashlib.sha256(f"{item.title}\n{item.content}".encode()).hexdigest()[:32]


class IngestItem(BaseModel):
    """Envuelve el SourceOutput de la fuente sin cambiar su contrato."""

    item_id: str
    run_id: str
    ingested_at: datetime
    content_hash: str
    schema_version: int = SCHEMA_VERSION
    item: SourceOutput


class Combo(BaseModel):
    search_id: str
    commune_id: str
    crime_type_id: str


class Task(BaseModel):
    kind: Literal["feed", "query"]
    source: str
    index: int = 0
    # feed: búsquedas que cubre esta descarga. query: el lote de combinaciones a consultar
    search_ids: list[str] = Field(default_factory=list)
    combos: list[Combo] = Field(default_factory=list)

    @property
    def step_name(self) -> str:
        return (
            f"fetch:{self.source}" if self.kind == "feed" else f"query:{self.source}:{self.index}"
        )


class Match(BaseModel):
    item_id: str
    search_id: str
    commune_id: str
    crime_type_id: str


class SeverityResult(BaseModel):
    item_id: str
    # None mientras no haya clasificador (SEVERITY_MODEL=none)
    severity: int | None = Field(default=None, ge=1, le=5)
    severity_probs: dict[int, float] = Field(default_factory=dict)
    category: str
    requires_patrol: float | None = Field(default=None, ge=0, le=1)
    confidence: float | None = Field(default=None, ge=0, le=1)
    classifier: str
    classifier_version: str
    rule_floor: int | None = None
    reason: str | None = None


class IncidentRow(BaseModel):
    """Una fila del Parquet `incidents`: ítem × comuna × tipo de delito. Sin datos personales."""

    item_id: str
    run_id: str
    search_id: str
    source: str
    url: str | None
    title: str
    commune_id: str
    crime_type_id: str
    category: str
    latitude: float | None
    longitude: float | None
    occurred_at: str | None  # ISO 8601 UTC
    ingested_at: str  # ISO 8601 UTC
    base_severity: int
    severity: int | None
    confidence: float | None
    requires_patrol: float | None
    classifier: str
    classifier_version: str
    raw_key: str
    schema_version: int = SCHEMA_VERSION


class SourceRun(BaseModel):
    source: str
    step: str
    ok: bool
    item_ids: list[str] = Field(default_factory=list)  # "item_id|clave raw"
    fetched: int = 0
    newest: str | None = None
    error: str | None = None


class RunSummary(BaseModel):
    run_id: str
    trigger: str
    status: Literal["ok", "partial", "failed", "skipped"]
    started_at: str
    finished_at: str | None = None
    config_version: int | None = None
    items_fetched: int = 0
    items_new: int = 0
    items_matched: int = 0
    rows_published: int = 0
    # Filas guardadas en la D1 del MCP (tabla `hechos`)
    hechos_saved: int = 0
    # El stream de Basin rechazó filas: la D1 igual quedó escrita
    sink_error: str | None = None
    failed_sources: list[str] = Field(default_factory=list)
    reason: str | None = None
