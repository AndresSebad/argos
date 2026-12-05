from datetime import datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.sources.base import SourceInput, SourceOutput

SocialSourceName = Literal["x", "instagram", "instagram_places", "tiktok", "facebook"]
DEFAULT_SOURCES: list[SocialSourceName] = ["x", "instagram", "tiktok", "facebook"]


class SocialSearchRequest(BaseModel):
    """Búsqueda en redes sobre un lugar y un momento.

    A propósito no acepta RUT, nombre ni teléfono: se buscan hechos, no personas. Un campo
    desconocido se rechaza (422) en vez de ignorarse en silencio.
    """

    model_config = ConfigDict(extra="forbid")

    query: str | None = Field(
        None, max_length=200, description="Palabras clave o lugar: 'portonazo Av. Grecia'"
    )
    commune: str | None = Field(None, max_length=80, description="Se agrega a la búsqueda")
    username: str | None = Field(
        None, max_length=80, description="Cuenta pública (medio, municipio, Carabineros)"
    )
    plate: str | None = Field(None, max_length=10, description="Patente, si no hay query")
    since: datetime | None = None
    until: datetime | None = None
    limit: int = Field(20, ge=1, le=50, description="Máximo de resultados por red")
    sources: list[SocialSourceName] = Field(
        default_factory=lambda: list(DEFAULT_SOURCES),
        min_length=1,
        description="'instagram_places' busca posts etiquetados en el lugar de `query`",
    )

    @model_validator(mode="after")
    def _check(self) -> Self:
        if not (self.query or self.username or self.plate):
            raise ValueError("Indica query, username o plate")
        if self.since and self.until and self.since > self.until:
            raise ValueError("since debe ser anterior a until")
        return self

    def to_source_input(self) -> SourceInput:
        return SourceInput(
            query=self.query,
            commune=self.commune,
            username=self.username,
            plate=self.plate,
            since=self.since,
            until=self.until,
            limit=self.limit,
        )


class SourceStatus(BaseModel):
    source: SocialSourceName
    ok: bool
    count: int = 0
    error: str | None = None
    error_code: str | None = None
    elapsed_ms: int


class SocialSearchResponse(BaseModel):
    results: list[SourceOutput]
    sources: list[SourceStatus]
