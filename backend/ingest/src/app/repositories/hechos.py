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
    PRIMARY KEY (item_id, comuna_id, tipo)
)"""

# Columnas agregadas después de crear la tabla (una tabla ya creada las recibe con ALTER)
NEW_COLUMNS = {"titulo": "TEXT", "url": "TEXT", "texto": "TEXT"}
COLUMNS = (
    "item_id, comuna_id, comuna, comuna_busqueda, tipo, fuente, gravedad, fecha, titulo, url, "
    "texto"
)
# gravedad null se manda como -1 y url vacía como "": Pyodide convierte None en `undefined`,
# que D1 rechaza
ROW = "(?, ?, ?, ?, ?, ?, NULLIF(?, -1), ?, ?, NULLIF(?, ''), NULLIF(?, ''))"
# D1 acepta hasta 100 parámetros por sentencia: 9 filas x 11 columnas = 99
ROWS_PER_INSERT = 9
SOCIAL = {"x", "tiktok", "instagram", "facebook"}
MAX_TITLE = 200
MAX_TEXT = 600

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
    rows: list[dict[str, Any]], comunas: dict[str, str], texts: dict[str, str] | None = None
) -> list[tuple[Any, ...]]:
    """De filas de incidentes a filas de `hechos`. Sin None: D1 no acepta `undefined`."""
    filas = []
    for row in rows:
        nombre = comunas.get(row["commune_id"], row["commune_id"])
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
            )
        )
    return filas
