"""Contrato de la capa de datos: cada fuente (PDI, prensa, redes, etc.) lo implementa."""

from abc import ABC, abstractmethod
from datetime import datetime

from pydantic import BaseModel


class SourceInput(BaseModel):
    query: str  # nombre, RUT, lugar o palabra clave
    since: datetime | None = None
    until: datetime | None = None
    limit: int = 20


class SourceOutput(BaseModel):
    source: str  # "pdi", "carabineros", "prensa", "x"
    title: str
    content: str
    date: datetime | None = None
    url: str | None = None


class DataSource(ABC):
    @abstractmethod
    async def search(self, data: SourceInput) -> list[SourceOutput]: ...
