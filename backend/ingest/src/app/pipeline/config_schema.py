"""Configuración de búsqueda: comunas × tipos de delito × fuentes. Vive en R2 y se edita por API."""

from typing import Literal, Self

from pydantic import BaseModel, Field, model_validator

ALL = "*"
Category = Literal["violento", "propiedad", "vial", "ciber", "fraude", "orden_publico", "otro"]


class Commune(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9-]+$")
    name: str
    aliases: list[str] = Field(default_factory=list)
    # Frases que contienen el nombre pero no son la comuna ("San Pedro de la Paz", "Santiago de
    # Chile"): se quitan del texto antes de buscar el nombre
    exclude: list[str] = Field(default_factory=list)
    lat: float | None = None
    lon: float | None = None
    radius_km: float = 5.0
    priority: int = Field(default=2, ge=1, le=5)  # 1 = más prioritaria

    @property
    def names(self) -> list[str]:
        return [self.name, *self.aliases]


class CrimeType(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9-]+$")
    name: str
    keywords: list[str] = Field(min_length=1)
    # Términos para buscadores (Google News, redes). Pocos y de una palabra: Google corta las
    # consultas de más de ~12 términos. Vacío = se usan `keywords`. `keywords` sigue siendo lo que etiqueta
    search_terms: list[str] = Field(default_factory=list)
    category: Category = "otro"
    base_severity: int = Field(ge=1, le=5)

    @property
    def query_terms(self) -> list[str]:
        return self.search_terms or self.keywords


class Search(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9-]+$")
    communes: list[str] = Field(default_factory=lambda: [ALL])
    crime_types: list[str] = Field(default_factory=lambda: [ALL])
    # "*" = todas las fuentes feed. Las fuentes query (redes, con costo) van por nombre
    sources: list[str] = Field(default_factory=lambda: [ALL])
    every_minutes: int = Field(default=15, ge=5)
    enabled: bool = True


class SourcePolicy(BaseModel):
    # feed: la fuente trae lo último publicado y se filtra en memoria (una descarga por corrida)
    # query: la fuente tiene buscador; se consulta por lotes de combinaciones
    mode: Literal["feed", "query"] = "feed"
    max_queries_per_run: int = Field(default=10, ge=1, le=150)
    combos_per_query: int = Field(default=8, ge=1)
    lookback_hours: int = Field(default=48, ge=1)
    limit: int = Field(default=200, ge=1, le=1000)


class SearchConfig(BaseModel):
    version: int = 0
    schema_version: int = 1
    communes: list[Commune]
    crime_types: list[CrimeType]
    searches: list[Search]
    sources: dict[str, SourcePolicy] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _check_references(self) -> Self:
        for kind, items in (
            ("communes", self.communes),
            ("crime_types", self.crime_types),
            ("searches", self.searches),
        ):
            ids = [item.id for item in items]
            duplicated = {i for i in ids if ids.count(i) > 1}
            if duplicated:
                raise ValueError(f"{kind}: ids repetidos {sorted(duplicated)}")
        communes = {c.id for c in self.communes}
        crimes = {c.id for c in self.crime_types}
        for search in self.searches:
            for ref in search.communes:
                if ref != ALL and ref not in communes:
                    raise ValueError(f"search {search.id}: comuna desconocida {ref}")
            for ref in search.crime_types:
                if ref != ALL and ref not in crimes:
                    raise ValueError(f"search {search.id}: tipo de delito desconocido {ref}")
        return self

    def check_sources(self, available: set[str]) -> None:
        """Las fuentes nombradas deben existir en el registro."""
        named = {s for search in self.searches for s in search.sources if s != ALL}
        unknown = (named | set(self.sources)) - available
        if unknown:
            raise ValueError(f"Fuentes desconocidas: {sorted(unknown)}")

    def policy(self, source: str) -> SourcePolicy:
        return self.sources.get(source, SourcePolicy())

    def communes_of(self, search: Search) -> list[Commune]:
        if ALL in search.communes:
            return list(self.communes)
        wanted = set(search.communes)
        return [c for c in self.communes if c.id in wanted]

    def crime_types_of(self, search: Search) -> list[CrimeType]:
        if ALL in search.crime_types:
            return list(self.crime_types)
        wanted = set(search.crime_types)
        return [c for c in self.crime_types if c.id in wanted]

    def sources_of(self, search: Search, available: list[str]) -> list[str]:
        """`"*"` cubre solo las fuentes feed; las de pago por consulta se nombran explícitamente."""
        named = [s for s in available if s in search.sources]
        if ALL in search.sources:
            feeds = [s for s in available if self.policy(s).mode == "feed"]
            return list(dict.fromkeys([*feeds, *named]))
        return named
