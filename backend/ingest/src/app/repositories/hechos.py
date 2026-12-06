"""Tabla `hechos` en la D1 que lee el MCP.

Lleva un título sin datos personales (sin @usuarios, RUT, teléfonos ni patentes) y el enlace
solo de fuentes públicas (prensa y oficiales): en redes el enlace identifica a quien publicó.

La clave primaria evita duplicar si un paso se reintenta. `leystop export-d1` no la toca.
"""

import re
import unicodedata
from typing import Any

SCHEMA = """CREATE TABLE IF NOT EXISTS hechos (
    item_id TEXT NOT NULL,
    comuna_id TEXT NOT NULL,
    comuna TEXT NOT NULL,
    comuna_busqueda TEXT NOT NULL,
    tipo TEXT NOT NULL,
    fuente TEXT NOT NULL,
    gravedad INTEGER,
    fecha TEXT NOT NULL,
    titulo TEXT,
    url TEXT,
    texto TEXT,
    lat REAL,
    lon REAL,
    lugar TEXT,
    precision TEXT,
    menciones INTEGER,
    fuentes TEXT,
    miembros TEXT,
    PRIMARY KEY (item_id, comuna_id, tipo)
)"""

# Columnas agregadas después de crear la tabla (una tabla ya creada las recibe con ALTER)
NEW_COLUMNS = {
    "titulo": "TEXT",
    "url": "TEXT",
    "texto": "TEXT",
    # Ubicación para el mapa (ver pipeline/geo.py): punto redondeado a ~100 m y qué tan fino es
    "lat": "REAL",
    "lon": "REAL",
    "lugar": "TEXT",
    "precision": "TEXT",
    # Un hecho puede tener varias publicaciones (ver pipeline/eventos.py)
    "menciones": "INTEGER",
    "fuentes": "TEXT",
    "miembros": "TEXT",
}
COLUMNS = (
    "item_id, comuna_id, comuna, comuna_busqueda, tipo, fuente, gravedad, fecha, titulo, url, "
    "texto, lat, lon, lugar, precision, menciones, fuentes, miembros"
)
NAMES = [c.strip() for c in COLUMNS.split(",")]
# gravedad null se manda como -1, lat/lon null como -999 y textos vacíos como "": Pyodide
# convierte None en `undefined`, que D1 rechaza
ROW = (
    "(?, ?, ?, ?, ?, ?, NULLIF(?, -1), ?, ?, NULLIF(?, ''), NULLIF(?, ''), "
    "NULLIF(?, -999), NULLIF(?, -999), NULLIF(?, ''), NULLIF(?, ''), ?, ?, ?)"
)
# D1 acepta hasta 100 parámetros por sentencia: 5 filas x 18 columnas = 90
ROWS_PER_INSERT = 5
NO_COORD = -999
SOCIAL = {"x", "tiktok", "instagram", "facebook"}
MAX_TITLE = 200
MAX_TEXT = 600
MAX_PLACE = 120

_REDACT = [
    re.compile(r"@\w+"),  # usuarios
    re.compile(r"\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b"),  # RUT
    re.compile(r"(?:\+?56\s?)?\b9\s?\d{4}\s?\d{4}\b"),  # celulares
    re.compile(r"\b(?:[A-Z]{4}\s?-?\d{2}|[A-Z]{2}\s?-?\d{4})\b"),  # patentes
    re.compile(r"https?://\S+"),  # enlaces dentro del texto
]


def insert_sql(rows: int) -> str:
    return f"INSERT OR REPLACE INTO hechos ({COLUMNS}) VALUES " + ", ".join([ROW] * rows)


def titulo_seguro(texto: str | None, largo: int = MAX_TITLE) -> str:
    """Texto sin @usuarios, RUT, teléfonos, patentes ni enlaces, de hasta `largo` caracteres."""
    limpio = texto or ""
    for patron in _REDACT:
        limpio = patron.sub("[…]", limpio)
    limpio = " ".join(limpio.split())
    return limpio if len(limpio) <= largo else limpio[: largo - 1].rstrip() + "…"


def _busqueda(texto: str) -> str:
    """Igual que `normalizar` del MCP: sin tildes y en mayúsculas."""
    sin_tildes = unicodedata.normalize("NFD", texto).encode("ascii", "ignore").decode()
    return " ".join(sin_tildes.upper().split())


def filas_hechos(
    rows: list[dict[str, Any]],
    comunas: dict[str, str],
    texts: dict[str, str] | None = None,
    places: dict[str, dict[str, Any]] | None = None,
) -> list[tuple[Any, ...]]:
    """De filas de incidentes a filas de `hechos`. Sin None: D1 no acepta `undefined`.

    `places` es {"item_id|comuna_id": {"lat", "lon", "precision", "lugar"}} (paso `geo`).
    """
    filas = []
    for row in rows:
        nombre = comunas.get(row["commune_id"], row["commune_id"])
        place = (places or {}).get(f"{row['item_id']}|{row['commune_id']}") or {}
        filas.append(
            (
                row["item_id"],
                row["commune_id"],
                nombre,
                _busqueda(nombre),
                row["crime_type_id"],
                row["source"],
                -1 if row["severity"] is None else row["severity"],
                row["occurred_at"] or row["ingested_at"],
                titulo_seguro(row.get("title")),
                "" if row["source"] in SOCIAL else (row.get("url") or ""),
                titulo_seguro((texts or {}).get(row["item_id"]), MAX_TEXT),
                place.get("lat", NO_COORD),
                place.get("lon", NO_COORD),
                titulo_seguro(place.get("lugar"), MAX_PLACE),
                place.get("precision") or "",
                1,
                row["source"],
                row["item_id"],
            )
        )
    return filas


def fila_a_hecho(fila: tuple[Any, ...]) -> dict[str, Any]:
    """Tupla de `filas_hechos` -> dict para `eventos.agrupar`."""
    hecho = dict(zip(NAMES, fila, strict=True))
    hecho["fuentes"] = [x for x in str(hecho["fuentes"] or "").split(",") if x]
    hecho["miembros"] = [x for x in str(hecho["miembros"] or "").split(",") if x]
    for campo in ("lat", "lon"):
        if hecho[campo] == NO_COORD:
            hecho[campo] = None
    return hecho


def hecho_a_fila(hecho: dict[str, Any]) -> tuple[Any, ...]:
    """Dict de `eventos.agrupar` -> tupla lista para insert_sql (sin None)."""
    fila = []
    for nombre in NAMES:
        valor = hecho.get(nombre)
        if nombre == "gravedad":
            valor = -1 if valor is None else valor
        elif nombre in ("lat", "lon"):
            valor = NO_COORD if valor is None else valor
        elif nombre in ("fuentes", "miembros"):
            valor = ",".join(valor or [])
        elif nombre == "menciones":
            valor = valor or 1
        elif valor is None:
            valor = ""
        fila.append(valor)
    return tuple(fila)
