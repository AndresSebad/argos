"""Contrato del clasificador de gravedad. Cada implementación es intercambiable con SEVERITY_MODEL."""

from dataclasses import dataclass
from typing import Protocol

from app.pipeline.config_schema import CrimeType
from app.pipeline.models import IngestItem, SeverityResult


@dataclass
class ClassifyInput:
    item: IngestItem
    crime_types: list[CrimeType]  # tipos de delito que calzaron en `match`
    commune_name: str | None = None


class SeverityClassifier(Protocol):
    name: str
    version: str

    async def classify(self, inputs: list[ClassifyInput]) -> list[SeverityResult]: ...
