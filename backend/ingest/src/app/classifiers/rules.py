"""Clasificador por reglas: gravedad base del tipo de delito + pisos por palabras clave."""

import re
from datetime import UTC, datetime, timedelta

from app.classifiers.base import ClassifyInput
from app.pipeline.matcher import normalize
from app.pipeline.models import SeverityResult

# Palabras que imponen una gravedad mínima, sin importar el tipo de delito
FLOORS: list[tuple[int, re.Pattern[str]]] = [
    (5, re.compile(r"\b(homicidio|asesinad[oa]|fallecid[oa]|muert[oa]s?|secuestr\w*|femicidio)\b")),
    (4, re.compile(r"\b(disparos?|balacera|balead[oa]|arma de fuego|apunalad[oa]|herid[oa]s?)\b")),
    (3, re.compile(r"\b(violent[oa]|amenaz\w*|intimidacion|portonazo|encerrona|turbazo)\b")),
]
RECENT = timedelta(hours=6)


def rule_floor(text: str) -> int | None:
    text = normalize(text)
    for level, pattern in FLOORS:
        if pattern.search(text):
            return level
    return None


def patrol_probability(data: ClassifyInput, now: datetime) -> float:
    """Alta si el hecho es reciente y tiene lugar; baja si es informativo o antiguo."""
    source = data.item.item
    when = source.occurred_at or source.published_at
    located = bool(data.commune_name or source.address or source.latitude is not None)
    if when is None:
        return 0.4 if located else 0.2
    if when.tzinfo is None:
        when = when.replace(tzinfo=UTC)
    recent = now - when <= RECENT
    if recent and located:
        return 0.8
    if recent or located:
        return 0.5
    return 0.2


def text_of(data: ClassifyInput) -> str:
    source = data.item.item
    return " ".join(filter(None, [source.title, source.content]))


class RulesClassifier:
    name = "rules"
    version = "rules-1"

    def __init__(self, now: datetime | None = None) -> None:
        self._now = now

    async def classify(self, inputs: list[ClassifyInput]) -> list[SeverityResult]:
        now = self._now or datetime.now(UTC)
        return [self.classify_one(data, now) for data in inputs]

    def classify_one(self, data: ClassifyInput, now: datetime) -> SeverityResult:
        top = max(data.crime_types, key=lambda c: c.base_severity) if data.crime_types else None
        base = top.base_severity if top else 1
        floor = rule_floor(text_of(data))
        severity = max(base, floor or 1)
        return SeverityResult(
            item_id=data.item.item_id,
            severity=severity,
            category=top.category if top else "otro",
            requires_patrol=patrol_probability(data, now),
            confidence=0.7 if floor else 0.5,
            classifier=self.name,
            classifier_version=self.version,
            rule_floor=floor,
            reason=f"base {base} ({top.id if top else 'sin tipo'}), piso {floor}",
        )
