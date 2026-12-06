"""Jev (typesafe/jev) y Clef (@cf/cloudflare/clef*) en Workers AI. Comparten la misma API.

Request: `state` (el caso) + `questions` tipadas (score, choice, noul). La respuesta trae
`answers[<pregunta>]` con el valor y sus probabilidades. Si el modelo falla, el ítem se
clasifica con reglas, y las reglas siempre fijan un piso.
"""

import asyncio
from datetime import UTC, datetime
from typing import Any

from app.classifiers.base import ClassifyInput
from app.classifiers.rules import RulesClassifier, rule_floor, text_of
from app.core.logger import logger
from app.pipeline.models import SeverityResult
from app.platform.ports import AiRunner

MODELS = {
    "jev": "typesafe/jev",
    "clef": "@cf/cloudflare/clef",
    "clef-flash": "@cf/cloudflare/clef-flash",
}
CATEGORIES = ["violento", "propiedad", "vial", "ciber", "fraude", "orden_publico", "otro"]
SEVERITY_LEVELS = [
    "1: molestia o desorden menor, sin víctimas",
    "2: delito contra la propiedad sin violencia",
    "3: delito con riesgo para personas o con intimidación",
    "4: violencia con lesionados o uso de armas",
    "5: riesgo vital, homicidio o evento masivo",
]
MAX_CHARS = 4000


def build_request(data: ClassifyInput) -> dict[str, Any]:
    source = data.item.item
    state = {
        "fuente": source.source,
        "titulo": source.title,
        "contenido": source.content[:MAX_CHARS],
        "comuna": data.commune_name or source.commune,
        "fecha": (source.occurred_at or source.published_at or data.item.ingested_at).isoformat(),
        "tipos_detectados": [c.name for c in data.crime_types],
    }
    return {
        "state": state,
        "questions": {
            "severity": {
                "type": "score",
                "instructions": "Gravedad del hecho para la seguridad pública municipal.",
                "criteria": SEVERITY_LEVELS,
            },
            "category": {
                "type": "choice",
                "instructions": "Tipo de hecho.",
                "criteria": {c: c.replace("_", " ") for c in CATEGORIES},
            },
            "requires_patrol": {
                "type": "noul",
                "instructions": "¿Amerita enviar patrullaje o personal municipal al lugar?",
                "criteria": {
                    "true": "Hecho en curso o reciente, en un lugar identificable",
                    "false": "Informativo, histórico o sin lugar",
                },
            },
        },
    }


def _level(value: Any) -> int | None:
    """Nivel 1-5 desde el texto del criterio o un número.

    El formato exacto del `score` de Jev se valida en la fase 0; por eso se aceptan ambos.
    """
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int | float):
        return max(1, min(5, round(value)))
    text = str(value).strip()
    for index, level in enumerate(SEVERITY_LEVELS, start=1):
        if text == level or text.startswith(f"{index}:") or text == str(index):
            return index
    return None


def _probs(raw: Any) -> dict[int, float]:
    if not isinstance(raw, dict):
        return {}
    probs: dict[int, float] = {}
    for key, value in raw.items():
        level = _level(key)
        if level and isinstance(value, int | float):
            probs[level] = float(value)
    return probs


def parse_response(
    data: ClassifyInput, response: dict[str, Any], name: str, version: str
) -> SeverityResult:
    answers = response.get("answers") or {}
    sev = answers.get("severity") or {}
    cat = answers.get("category") or {}
    patrol = answers.get("requires_patrol") or {}

    probs = _probs(sev.get("probabilities"))
    model_level = _level(sev.get("score"))
    if model_level is None and probs:
        model_level = max(probs, key=probs.__getitem__)
    if model_level is None:
        raise ValueError("Respuesta sin severity.score")
    floor = rule_floor(text_of(data))
    base = max((c.base_severity for c in data.crime_types), default=1)
    category = cat.get("choice") if cat.get("choice") in CATEGORIES else None
    if category is None and data.crime_types:
        category = max(data.crime_types, key=lambda c: c.base_severity).category
    patrol_p = patrol.get("noul")
    return SeverityResult(
        item_id=data.item.item_id,
        # El modelo puede bajar la gravedad base del tipo de delito hasta en 1, nunca bajo el piso
        severity=max(model_level, base - 1, floor or 1),
        severity_probs=probs,
        category=category or "otro",
        requires_patrol=float(patrol_p) if isinstance(patrol_p, int | float) else 0.5,
        confidence=float(sev.get("confidence", 0.5)),
        classifier=name,
        classifier_version=version,
        rule_floor=floor,
    )


class DecisionModelClassifier:
    """Jev o Clef. `version` toma el `model` que devuelve la respuesta (ej. jev-1.13.0)."""

    def __init__(self, ai: AiRunner, model_key: str, concurrency: int = 5) -> None:
        self.name = model_key
        self.version = MODELS[model_key]
        self._ai = ai
        self._model = MODELS[model_key]
        self._fallback = RulesClassifier()
        self._semaphore = asyncio.Semaphore(concurrency)

    async def classify(self, inputs: list[ClassifyInput]) -> list[SeverityResult]:
        return list(await asyncio.gather(*(self._one(data) for data in inputs)))

    async def _one(self, data: ClassifyInput) -> SeverityResult:
        async with self._semaphore:
            try:
                response = await self._ai.run(self._model, build_request(data))
                version = str(response.get("model") or self._model)
                return parse_response(data, response, self.name, version)
            except Exception as exc:  # noqa: BLE001 - cualquier falla del modelo cae a reglas
                logger.warning("%s falló para %s: %s", self._model, data.item.item_id, exc)
                return self._fallback.classify_one(data, datetime.now(UTC))
