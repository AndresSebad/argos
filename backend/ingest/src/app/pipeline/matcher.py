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
    # 3. Nombre o alias en el texto
    text = normalize(" ".join(filter(None, [source.title, source.content, source.address])))
    return [c for c in communes if any(_contains(text, n) for n in c.names)]


def crime_types_for(item: IngestItem, crime_types: list[CrimeType]) -> list[CrimeType]:
    source = item.item
    text = normalize(" ".join(filter(None, [source.title, source.content, source.category])))
    return [c for c in crime_types if any(_contains(text, k) for k in c.keywords)]


def match_item(item: IngestItem, config: SearchConfig, search_ids: list[str]) -> list[Match]:
    """Pares comuna × delito que pide alguna de las búsquedas que trajeron este ítem."""
    wanted = [s for s in config.searches if s.id in search_ids]
    communes = communes_for(item, config.communes)
    crimes = crime_types_for(item, config.crime_types)
    matches: dict[tuple[str, str], Match] = {}
    for search in wanted:
        allowed_communes = {c.id for c in config.communes_of(search)}
        allowed_crimes = {c.id for c in config.crime_types_of(search)}
        for commune in communes:
            for crime in crimes:
                key = (commune.id, crime.id)
                if key in matches or commune.id not in allowed_communes:
                    continue
                if crime.id not in allowed_crimes:
                    continue
                matches[key] = Match(
                    item_id=item.item_id,
                    search_id=search.id,
                    commune_id=commune.id,
                    crime_type_id=crime.id,
                )
    return list(matches.values())
