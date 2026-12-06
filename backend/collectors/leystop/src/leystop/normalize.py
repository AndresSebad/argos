"""Arma una base SQLite a partir de los JSON crudos y el catálogo.

Tablas:
- semanas: las semanas publicadas.
- unidades: país, regiones, provincias y comunas, con su padre.
- estadistica: una fila por (semana, nivel, unidad) con todos los campos escalares de la
  respuesta como columnas. Si la API agrega un campo, aparece como columna nueva.
- estadistica_delito: el arreglo `registros`, una fila por categoría de delito con sus
  conteos (última semana, 28 días, año a la fecha, cada uno con el del año anterior) y el
  `umbral`. `casos_umbrales` repite los mismos umbrales, así que no se guarda aparte.
"""

import logging
import re
import sqlite3
from pathlib import Path
from typing import Any

from leystop.catalog import Catalogo
from leystop.delitos import filas_delito
from leystop.store import RawStore

logger = logging.getLogger("leystop")

_KEY_RE = re.compile(r"^[a-z][a-z0-9_]*$")

_SCHEMA = """
CREATE TABLE semanas (
    id INTEGER PRIMARY KEY,
    anno INTEGER,
    semana TEXT,
    nombre TEXT,
    fecha_desde TEXT,
    fecha_hasta TEXT
);
CREATE TABLE unidades (
    nivel TEXT NOT NULL,
    id INTEGER NOT NULL,
    nombre TEXT NOT NULL,
    padre_id INTEGER,
    PRIMARY KEY (nivel, id)
);
CREATE TABLE estadistica (
    semana_id INTEGER NOT NULL,
    nivel TEXT NOT NULL,
    unidad_id INTEGER NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (semana_id, nivel, unidad_id)
);
CREATE TABLE estadistica_delito (
    semana_id INTEGER NOT NULL,
    nivel TEXT NOT NULL,
    unidad_id INTEGER NOT NULL,
    delito TEXT NOT NULL,
    ultima_semana INTEGER,
    ultima_semana_anterior INTEGER,
    ultimos_28_dias INTEGER,
    ultimos_28_dias_anterior INTEGER,
    anno_a_la_fecha INTEGER,
    anno_a_la_fecha_anterior INTEGER,
    umbral REAL,
    PRIMARY KEY (semana_id, nivel, unidad_id, delito)
);
"""


def _sql_type(value: Any) -> str:
    if isinstance(value, bool | int):
        return "INTEGER"
    if isinstance(value, float):
        return "REAL"
    return "TEXT"


def build_db(catalogo: Catalogo, store: RawStore, salida: Path) -> dict[str, int]:
    salida.parent.mkdir(parents=True, exist_ok=True)
    tmp = salida.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    conn = sqlite3.connect(tmp)
    try:
        conn.executescript(_SCHEMA)
        conn.executemany(
            "INSERT INTO semanas VALUES (?, ?, ?, ?, ?, ?)",
            [
                (
                    s["id"],
                    s.get("anno"),
                    s.get("semana"),
                    s.get("nombre"),
                    s.get("fecha_desde_iso"),
                    s.get("fecha_hasta_iso"),
                )
                for s in catalogo.semanas
            ],
        )
        conn.executemany(
            "INSERT INTO unidades VALUES (?, ?, ?, ?)",
            [(u.nivel, u.id, u.nombre, u.padre_id) for u in catalogo.unidades],
        )

        columnas: set[str] = set()
        filas = 0
        for reg in store.iter_registros():
            data = reg.data
            if not isinstance(data, dict):
                logger.warning("Respuesta no es objeto: %s", reg.url)
                continue
            escalares = {
                k: v for k, v in data.items() if not isinstance(v, dict | list) and _KEY_RE.match(k)
            }
            for k, v in escalares.items():
                if k not in columnas:
                    conn.execute(f'ALTER TABLE estadistica ADD COLUMN "{k}" {_sql_type(v)}')
                    columnas.add(k)
            valores = {
                "semana_id": reg.semana_id,
                "nivel": reg.nivel,
                "unidad_id": reg.unidad_id,
                "fetched_at": reg.fetched_at,
                **escalares,
            }
            nombres = ", ".join(f'"{k}"' for k in valores)
            marcas = ", ".join("?" for _ in valores)
            conn.execute(
                f"INSERT INTO estadistica ({nombres}) VALUES ({marcas})", list(valores.values())
            )
            delitos = filas_delito(data)
            conn.executemany(
                "INSERT INTO estadistica_delito VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [(reg.semana_id, reg.nivel, reg.unidad_id, *f) for f in delitos],
            )
            filas += 1

        conn.execute("CREATE INDEX idx_estadistica_unidad ON estadistica (nivel, unidad_id)")
        conn.execute(
            "CREATE INDEX idx_delito_unidad ON estadistica_delito (nivel, unidad_id, delito)"
        )
        conn.commit()
    finally:
        conn.close()
    tmp.replace(salida)
    return {
        "semanas": len(catalogo.semanas),
        "unidades": len(catalogo.unidades),
        "estadistica": filas,
    }
