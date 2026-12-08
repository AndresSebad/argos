"""Ubicación de cada hecho en el mapa: punto y precisión.

Orden:
1. `fuente`: la fuente trae coordenadas y caen dentro de la comuna.
2. `esquina` | `calle` | `sector` | `hito`: el LLM (o la fuente, como `address`) dio un lugar
   y el geocodificador lo encontró DENTRO del polígono de la comuna.
3. `comuna`: el centro de la comuna. Nunca se inventa un punto más fino que el dato.

El LLM no da coordenadas (las inventaría): solo el texto del lugar. Las coordenadas salen del
geocodificador (Nominatim / OpenStreetMap, se pueden guardar citando a OSM) y el polígono
comunal descarta los errores de ambos.

Privacidad (Ley 21.719): se quitan los números de casa antes de buscar y las coordenadas se
redondean a 3 decimales (~100 m): el foco es territorial, no la casa de alguien.
"""

import asyncio
import re
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass

import httpx

from app.core.logger import logger
from app.pipeline.config_schema import SearchConfig
from app.pipeline.matcher import normalize

PRECISIONS = ("fuente", "esquina", "calle", "sector", "hito", "comuna")
DECIMALS = 3
# Política de uso de Nominatim: máximo 1 consulta por segundo
DELAY_SECONDS = 1.1
USER_AGENT = "argos-ingest/1.0 (mapa territorial de seguridad, RM)"

Ring = list[list[float]]  # [[lon, lat], ...]


@dataclass
class Place:
    lat: float
    lon: float
    precision: str
    lugar: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)


def _inside(lon: float, lat: float, ring: Ring) -> bool:
    """Ray casting: ¿el punto está dentro del anillo?"""
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def _centroid(ring: Ring) -> tuple[float, float]:
    """Centroide del polígono (fórmula del área). Devuelve (lon, lat)."""
    area = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1], strict=True):
        cross = x0 * y1 - x1 * y0
        area += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if not area:
        return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    return cx / (3 * area), cy / (3 * area)


class CommuneShapes:
    """Polígonos de las comunas de la config, por id."""

    def __init__(self, config: SearchConfig, shapes: dict[str, list[Ring]] | None = None) -> None:
        if shapes is None:
            from app.geo_data import COMUNAS  # generado por scripts/sync_geo.py

            shapes = COMUNAS
        by_name = {normalize(name): rings for name, rings in shapes.items()}
        self.rings: dict[str, list[Ring]] = {}
        for commune in config.communes:
            for name in commune.names:
                if normalize(name) in by_name:
                    self.rings[commune.id] = by_name[normalize(name)]
                    break
        self.centers = {c.id: (c.lat, c.lon) for c in config.communes if c.lat and c.lon}

    def contains(self, commune_id: str, lat: float, lon: float) -> bool:
        return any(_inside(lon, lat, ring) for ring in self.rings.get(commune_id, []))

    def center(self, commune_id: str) -> tuple[float, float] | None:
        rings = self.rings.get(commune_id)
        if rings:
            biggest = max(rings, key=len)
            lon, lat = _centroid(biggest)
            if _inside(lon, lat, biggest):
                return lat, lon
        return self.centers.get(commune_id)

    def bbox(self, commune_id: str) -> tuple[float, float, float, float] | None:
        """(oeste, sur, este, norte)."""
        points = [p for ring in self.rings.get(commune_id, []) for p in ring]
        if not points:
            return None
        lons, lats = [p[0] for p in points], [p[1] for p in points]
        return min(lons), min(lats), max(lons), max(lats)


# "Av. Pajaritos 1234" -> "Av. Pajaritos"; se conservan "Ruta 68" y "21 de Mayo"
_HOUSE_NUMBER = re.compile(r"(?<!ruta )(?<!ruta)\b(?:n[°º]\s*)?\d{2,6}\b(?!\s+de\b)", re.IGNORECASE)
_CORNER = re.compile(r"\s+(?:con|y|esquina|esq\.?|&)\s+", re.IGNORECASE)


# Lugares que no identifican un punto ("el colegio", "un edificio"): el geocodificador los
# pondría en cualquier sitio de la comuna y el mapa mostraría una precisión falsa.
GENERIC_PLACES = {
    "casa", "departamento", "depto", "edificio", "condominio", "vivienda", "domicilio", "colegio",
    "liceo", "escuela", "jardin infantil", "cesfam", "consultorio", "hospital", "clinica",
    "farmacia", "minimarket", "supermercado", "almacen", "botilleria", "local", "negocio",
    "tienda", "restaurante", "bar", "discoteque", "discoteca", "mall", "metro", "estacion",
    "paradero", "calle", "avenida", "pasaje", "plaza", "parque", "cite", "villa", "poblacion",
    "sector", "barrio", "zona industrial", "automotora", "bodega", "parcela", "via publica",
    "autopista", "ruta", "carretera", "cancha", "estadio", "iglesia", "comisaria", "cerro",
    "rio", "canal", "puente", "feria", "cerca", "centro", "gimnasio", "hotel", "banco",
}
_ARTICLES = {"el", "la", "los", "las", "un", "una", "de", "del", "en", "frente", "a", "al"}


def is_generic_place(lugar: str | None) -> bool:
    """True si el lugar es solo un tipo de sitio, sin nombre que lo identifique."""
    palabras = [
        p
        for p in unicodedata.normalize("NFD", (lugar or "").lower())
        .encode("ascii", "ignore")
        .decode()
        .replace(",", " ")
        .split()
        if p not in _ARTICLES
    ]
    if not palabras:
        return True
    return " ".join(palabras) in GENERIC_PLACES or all(p in GENERIC_PLACES for p in palabras)


def clean_place(lugar: str | None) -> str | None:
    if not lugar:
        return None
    text = " ".join(_HOUSE_NUMBER.sub(" ", lugar).split()).strip(" ,.-")
    return None if not text or is_generic_place(text) else text


class Geocoder:
    """Nominatim (u otro servicio compatible: LocationIQ, una instancia propia)."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        base_url: str,
        api_key: str = "",
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self.client = client
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.sleep = sleep
        self.calls = 0

    async def search(
        self, query: str, bbox: tuple[float, float, float, float]
    ) -> list[tuple[float, float]]:
        if self.calls:
            await self.sleep(DELAY_SECONDS)
        self.calls += 1
        params = {
            "q": query,
            "format": "jsonv2",
            "countrycodes": "cl",
            "limit": "5",
            "viewbox": ",".join(f"{v:.5f}" for v in bbox),
            "bounded": "1",
        }
        if self.api_key:
            params["key"] = self.api_key
        response = await self.client.get(
            f"{self.base_url}/search",
            params=params,
            headers={"User-Agent": USER_AGENT, "Accept-Language": "es"},
            timeout=20,
        )
        response.raise_for_status()
        return [(float(r["lat"]), float(r["lon"])) for r in response.json()]


def _round(place: Place) -> Place:
    place.lat, place.lon = round(place.lat, DECIMALS), round(place.lon, DECIMALS)
    return place


class Locator:
    """Decide el punto de cada hecho. `cache` es {"lugar|comuna": [lat, lon] | None}."""

    def __init__(
        self, shapes: CommuneShapes, geocoder: Geocoder | None, cache: dict[str, list | None]
    ) -> None:
        self.shapes = shapes
        self.geocoder = geocoder
        self.cache = cache

    async def locate(
        self,
        commune_id: str,
        commune_name: str,
        lugar: str | None,
        precision: str | None,
        lat: float | None = None,
        lon: float | None = None,
    ) -> Place | None:
        if lat is not None and lon is not None and self.shapes.contains(commune_id, lat, lon):
            return _round(Place(lat, lon, "fuente", clean_place(lugar)))
        lugar = clean_place(lugar)
        if lugar and precision != "comuna":
            point = await self._geocode(commune_id, commune_name, lugar, precision)
            if point:
                return point
        center = self.shapes.center(commune_id)
        if center is None:
            return None
        return _round(Place(center[0], center[1], "comuna", lugar))

    async def _geocode(
        self, commune_id: str, commune_name: str, lugar: str, precision: str | None
    ) -> Place | None:
        precision = precision if precision in PRECISIONS[1:-1] else "calle"
        attempts = [(lugar, precision)]
        streets = _CORNER.split(lugar)
        if len(streets) == 2:
            # Nominatim no resuelve esquinas: si falla la esquina, la primera calle
            attempts.append((streets[0], "calle"))
        for text, level in attempts:
            point = await self._cached(commune_id, f"{text}, {commune_name}")
            if point:
                return _round(Place(point[0], point[1], level, lugar))
        return None

    async def _cached(self, commune_id: str, query: str) -> list[float] | None:
        key = f"{normalize(query)}|{commune_id}"
        if key in self.cache:
            return self.cache[key]
        bbox = self.shapes.bbox(commune_id)
        if self.geocoder is None or bbox is None:
            return None
        try:
            found = await self.geocoder.search(query, bbox)
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            logger.warning("Geocodificador falló con %r: %s", query, exc)
            return None  # sin guardar en caché: se reintenta en otra corrida
        inside = [(la, lo) for la, lo in found if self.shapes.contains(commune_id, la, lo)]
        self.cache[key] = list(inside[0]) if inside else None
        return self.cache[key]
