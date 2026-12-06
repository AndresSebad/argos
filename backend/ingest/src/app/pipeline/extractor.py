"""Extracción con LLM: confirma si una nota es un hecho, dónde pasó y de qué tipo.

Las reglas (`matcher.py`) etiquetan por palabras: "Santiago" calza con cualquier nota nacional y
"homicidio" con un juicio de hace tres años. Con `MATCH_MODEL=llm` el modelo revisa los
candidatos de las reglas y decide:

- `es_hecho`: un delito, balacera, accidente o desorden concreto en la Región Metropolitana
  (no un juicio por hechos antiguos, una estadística, una opinión ni algo de otra región).
- `comuna`: dónde ocurrió (no dónde detuvieron ni dónde queda el tribunal).
- `tipos`: tipos de delito de la config.
- `fecha`: cuándo ocurrió, si la nota lo dice.
- `lugar` y `precision`: dónde ocurrió dentro de la comuna, como texto. Nunca coordenadas: un
  LLM las inventaría. Las pone el geocodificador (`geo.py`).

El LLM solo extrae (D21): la gravedad la decide el clasificador. Usa la API de chat compatible
con OpenAI, así que sirve Mistral (por defecto) o Inkling cambiando `LLM_BASE_URL` y
`LLM_MODEL`. Si una llamada falla, ese lote se queda con lo que dijeron las reglas.
"""

import asyncio
import json
from dataclasses import dataclass
from datetime import date

import httpx

from app.core.config import settings
from app.core.logger import logger
from app.pipeline.config_schema import SearchConfig
from app.pipeline.geo import PRECISIONS
from app.pipeline.matcher import normalize
from app.pipeline.models import IngestItem

BATCH = 12
CONCURRENCY = 4
MAX_TEXT = 600

SYSTEM = """Eres analista de una central de seguridad de la Región Metropolitana de Chile.
Recibes notas de prensa y publicaciones. Para cada una decide:

- es_hecho: true solo si informa un hecho concreto y reciente (delito, balacera, robo,
  accidente de tránsito, desorden o incendio) ocurrido en una comuna de la Región
  Metropolitana. false si es un juicio, condena o formalización por hechos de hace meses o
  años, una estadística, una opinión, política, deporte, espectáculos o algo fuera de la RM.
  Una detención por un hecho reciente sí es hecho.
- comuna: id de la comuna donde OCURRIÓ el hecho (no donde detuvieron al autor), tomado de
  la lista. null si no se puede saber. Una calle, población o sector conocido sirve para
  deducirla (ej.: Bajos de Mena -> puente-alto). "Santiago" solo es la comuna si la nota
  habla del centro de Santiago, no de la ciudad o el país.
- tipos: ids de la lista de tipos que describen el hecho (puede ser vacío).
- fecha: AAAA-MM-DD en que ocurrió si la nota lo permite (usa la fecha de publicación
  para "ayer", "este domingo"); si no, null.
- lugar: dónde ocurrió dentro de la comuna, tal como se buscaría en un mapa: una calle
  ("Avenida Pajaritos"), una esquina ("Gran Avenida con Departamental"), una población,
  villa o sector ("La Legua") o un hito (mall, estación de metro, plaza, colegio). Sin
  número de casa ni nombres de personas o de casas particulares. null si la nota solo dice
  la comuna. No lo inventes ni lo completes con lo que sabes de la comuna.
- precision: "esquina", "calle", "sector", "hito" o "comuna" (cuando lugar es null).

No inventes. Responde solo JSON: {"items": [{"id": ..., "es_hecho": ..., "comuna": ...,
"tipos": [...], "fecha": ..., "lugar": ..., "precision": ...,
"razon": "<máx. 12 palabras>"}]} con un elemento por nota."""


@dataclass
class Extraction:
    es_hecho: bool
    comuna_id: str | None
    tipos: list[str]
    fecha: date | None
    razon: str
    modelo: str
    lugar: str | None = None
    precision: str = "comuna"


def is_candidate(item: IngestItem, communes: list, crimes: list) -> bool:
    """Vale la pena preguntarle al modelo: las reglas vieron algo o la fuente buscó por comuna."""
    return bool(communes or crimes or item.item.metadata.get("query_commune"))


def _prompt(config: SearchConfig, items: list[IngestItem]) -> str:
    comunas = ", ".join(f"{c.id} ({c.name})" for c in config.communes)
    tipos = ", ".join(f"{c.id} ({c.name})" for c in config.crime_types)
    notas = []
    for item in items:
        source = item.item
        published = source.published_at or source.occurred_at
        text = source.content if source.content != source.title else ""
        notas.append(
            {
                "id": item.item_id,
                "titulo": source.title,
                "texto": text[:MAX_TEXT],
                "publicada": published.date().isoformat() if published else None,
                "comuna_declarada": source.commune or source.metadata.get("query_commune"),
                "medio": source.metadata.get("medio") or source.source,
            }
        )
    return (
        f"Comunas: {comunas}\n\nTipos: {tipos}\n\nNotas:\n{json.dumps(notas, ensure_ascii=False)}"
    )


def _parse(body: dict, config: SearchConfig, ids: set[str], model: str) -> dict[str, Extraction]:
    content = body["choices"][0]["message"]["content"]
    data = json.loads(content)
    communes = {c.id: c.id for c in config.communes}
    # El modelo a veces responde con el nombre en vez del id
    communes |= {normalize(n): c.id for c in config.communes for n in c.names}
    crimes = {c.id for c in config.crime_types}
    out: dict[str, Extraction] = {}
    for row in data.get("items", []):
        item_id = str(row.get("id", ""))
        if item_id not in ids:
            continue
        raw_commune = row.get("comuna")
        commune = None
        if raw_commune:
            commune = communes.get(str(raw_commune)) or communes.get(normalize(str(raw_commune)))
        try:
            when = date.fromisoformat(str(row["fecha"])[:10]) if row.get("fecha") else None
        except ValueError:
            when = None
        out[item_id] = Extraction(
            es_hecho=bool(row.get("es_hecho")),
            comuna_id=commune,
            tipos=[t for t in row.get("tipos") or [] if t in crimes],
            fecha=when,
            razon=str(row.get("razon") or "")[:200],
            modelo=model,
            lugar=str(row["lugar"]).strip()[:120] if row.get("lugar") else None,
            precision=row.get("precision") if row.get("precision") in PRECISIONS else "comuna",
        )
    return out


class LlmExtractor:
    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        base_url: str | None = None,
        model: str | None = None,
        api_key: str | None = None,
    ) -> None:
        self.client = client
        self.base_url = (base_url or settings.llm_base_url).rstrip("/")
        self.model = model or settings.llm_model
        self.api_key = api_key if api_key is not None else settings.llm_api_key
        self._slots = asyncio.Semaphore(CONCURRENCY)

    async def extract(self, config: SearchConfig, items: list[IngestItem]) -> dict[str, Extraction]:
        """Extracción por ítem. Los ítems de un lote que falló no aparecen en el resultado."""
        batches = [items[i : i + BATCH] for i in range(0, len(items), BATCH)]
        results = await asyncio.gather(*(self._batch(config, b) for b in batches))
        return {k: v for result in results for k, v in result.items()}

    async def _batch(self, config: SearchConfig, items: list[IngestItem]) -> dict[str, Extraction]:
        payload = {
            "model": self.model,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": _prompt(config, items)},
            ],
        }
        for attempt in range(2):
            try:
                async with self._slots:
                    response = await self.client.post(
                        f"{self.base_url}/chat/completions",
                        json=payload,
                        headers={"Authorization": f"Bearer {self.api_key}"},
                        timeout=60,
                    )
                if response.status_code == 429 and not attempt:
                    await asyncio.sleep(2)
                    continue
                response.raise_for_status()
                return _parse(response.json(), config, {i.item_id for i in items}, self.model)
            except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
                logger.warning("LLM: falló un lote de %d ítems: %s", len(items), exc)
                return {}
        return {}
