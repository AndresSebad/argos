"""Contrato de la capa de datos: cada fuente (PDI, prensa, redes, etc.) lo implementa."""

from abc import ABC, abstractmethod
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class SourceInput(BaseModel):
    # Filtros exactos
    rut: str | None = None  # "12345678-9"
    name: str | None = None
    plate: str | None = None  # patente
    phone: str | None = None
    username: str | None = None  # usuario en redes sociales
    commune: str | None = None
    # Búsqueda libre
    query: str | None = None
    # Acotan el resultado
    since: datetime | None = None
    until: datetime | None = None
    limit: int = 20


class SourceOutput(BaseModel):
    # Obligatorios
    source: str  # "pdi", "carabineros", "prensa", "x"
    title: str
    content: str
    retrieved_at: datetime  # cuándo se obtuvo el dato
    # Metadata: completa todo lo que la fuente entregue
    external_id: str | None = None  # id en la fuente
    url: str | None = None
    author: str | None = None
    category: str | None = None  # tipo de delito o de publicación
    occurred_at: datetime | None = None  # cuándo pasó el hecho
    published_at: datetime | None = None
    commune: str | None = None
    address: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    # Entidades mencionadas
    names: list[str] = Field(default_factory=list)
    ruts: list[str] = Field(default_factory=list)
    plates: list[str] = Field(default_factory=list)
    phones: list[str] = Field(default_factory=list)
    usernames: list[str] = Field(default_factory=list)
    media_urls: list[str] = Field(default_factory=list)  # fotos, videos, documentos
    # Todo lo que no calce arriba
    metadata: dict[str, Any] = Field(default_factory=dict)


class DataSource(ABC):
    @abstractmethod
    async def search(self, data: SourceInput) -> list[SourceOutput]: ...
