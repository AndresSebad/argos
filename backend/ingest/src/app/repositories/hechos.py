"""Tabla `hechos` en la D1 que lee el MCP. Solo datos territoriales: sin títulos ni enlaces.

La clave primaria evita duplicar si un paso se reintenta. `leystop export-d1` no la toca.
"""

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
    PRIMARY KEY (item_id, comuna_id, tipo)
)"""

# gravedad null se manda como -1: Pyodide convierte None en `undefined`, que D1 rechaza
ROW = "(?, ?, ?, ?, ?, ?, NULLIF(?, -1), ?)"
# D1 acepta hasta 100 parámetros por sentencia: 12 filas x 8 columnas = 96
ROWS_PER_INSERT = 12


def insert_sql(rows: int) -> str:
    return "INSERT OR REPLACE INTO hechos VALUES " + ", ".join([ROW] * rows)


def _busqueda(texto: str) -> str:
    """Igual que `normalizar` del MCP: sin tildes y en mayúsculas."""
    sin_tildes = unicodedata.normalize("NFD", texto).encode("ascii", "ignore").decode()
    return " ".join(sin_tildes.upper().split())


def filas_hechos(rows: list[dict[str, Any]], comunas: dict[str, str]) -> list[tuple[Any, ...]]:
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
            )
        )
    return filas
