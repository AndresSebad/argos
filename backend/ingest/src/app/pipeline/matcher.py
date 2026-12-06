"""Etiqueta cada ítem con las comunas y tipos de delito de la config que calzan."""

import math
import re
import unicodedata

from app.pipeline.config_schema import Commune, CrimeType, SearchConfig
from app.pipeline.models import IngestItem, Match


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().casefold()
    return " ".join(text.split())


def _contains(text: str, term: str) -> bool:
    return re.search(rf"(?<!\w){re.escape(normalize(term))}(?!\w)", text) is not None


def _distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    rad = math.radians
    dlat, dlon = rad(lat2 - lat1), rad(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(rad(lat1)) * math.cos(rad(lat2)) * math.sin(dlon / 2) ** 2
    )
    return 6371 * 2 * math.asin(math.sqrt(a))


def communes_for(item: IngestItem, communes: list[Commune]) -> list[Commune]:
    source = item.item
    # 1. La comuna que informa la fuente manda
    if source.commune:
        declared = normalize(source.commune)
        hits = [c for c in communes if any(normalize(n) == declared for n in c.names)]
        if hits:
            return hits
    # 2. Coordenadas dentro del radio
    if source.latitude is not None and source.longitude is not None:
        hits = [
            c
            for c in communes
            if c.lat is not None
            and c.lon is not None
            and _distance_km(source.latitude, source.longitude, c.lat, c.lon) <= c.radius_km
        ]
        if hits:
            return hits
    # 3. Nombre o alias en el texto, sin las frases homónimas de la comuna
    text = normalize(" ".join(filter(None, [source.title, source.content, source.address])))
    return [c for c in communes if any(_contains(_without(text, c.exclude), n) for n in c.names)]


def _without(text: str, phrases: list[str]) -> str:
    for phrase in phrases:
        text = re.sub(rf"(?<!\w){re.escape(normalize(phrase))}(?!\w)", " ", text)
    return text


def crime_types_for(item: IngestItem, crime_types: list[CrimeType]) -> list[CrimeType]:
    source = item.item
    text = normalize(" ".join(filter(None, [source.title, source.content, source.category])))
    return [c for c in crime_types if any(_contains(text, k) for k in c.keywords)]


def matches_for(
    item_id: str,
    commune_ids: list[str],
    crime_ids: list[str],
    config: SearchConfig,
    search_ids: list[str],
) -> list[Match]:
    """Pares comuna × delito que pide alguna de las búsquedas que trajeron este ítem."""
    wanted = [s for s in config.searches if s.id in search_ids]
    matches: dict[tuple[str, str], Match] = {}
    for search in wanted:
        allowed_communes = {c.id for c in config.communes_of(search)}
        allowed_crimes = {c.id for c in config.crime_types_of(search)}
        for commune_id in commune_ids:
            for crime_id in crime_ids:
                key = (commune_id, crime_id)
                if key in matches or commune_id not in allowed_communes:
                    continue
                if crime_id not in allowed_crimes:
                    continue
                matches[key] = Match(
                    item_id=item_id,
                    search_id=search.id,
                    commune_id=commune_id,
                    crime_type_id=crime_id,
                )
    return list(matches.values())


# Lugares de otros países que comparten nombre con comunas de la RM ("Santiago, Veraguas")
FOREIGN = (
    "veraguas", "oaxaca", "panama", "mexico", "colombia", "argentina", "peru", "ecuador",
    "venezuela", "republica dominicana", "santiago de cuba", "santiago de compostela",
    "santiago del estero", "santiago de queretaro", "santiago de los caballeros", "guatemala",
    "honduras", "el salvador", "costa rica", "bolivia", "uruguay", "paraguay", "españa",
    "madrid", "barcelona", "estados unidos", "california", "texas", "florida",
)


def _foreign(item: IngestItem) -> bool:
    """El texto habla de otro país y no menciona a Chile: no es un hecho de la RM."""
    source = item.item
    text = " " + normalize(" ".join(filter(None, [source.title, source.content])))
    if "chile" in text or "chileno" in text:
        return False
    return any(f" {normalize(place)}" in text for place in FOREIGN)


def match_item(item: IngestItem, config: SearchConfig, search_ids: list[str]) -> list[Match]:
    """Pares comuna × delito según las reglas (nombres y palabras clave)."""
    if _foreign(item):
        return []
    communes = [c.id for c in communes_for(item, config.communes)]
    crimes = [c.id for c in crime_types_for(item, config.crime_types)]
    return matches_for(item.item_id, communes, crimes, config, search_ids)
