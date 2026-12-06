"""Exporta la base local a un .sql para cargar en Cloudflare D1 (la que consulta el MCP).

Solo va lo que necesita un agente, en tablas largas y simples:

- semanas: id, año, número, nombre y fechas.
- comunas: id, nombre, provincia y región, más `nombre_busqueda` (mayúsculas sin tildes)
  para encontrar "Maipu" o "maipú".
- casos_semana: total de casos registrados por (semana, comuna) y el de la misma semana del
  año anterior.
- delitos_semana: lo mismo, por categoría de delito.

Solo se exportan conteos de la semana. Las ventanas de 28 días y año a la fecha se
solapan entre semanas y un agente que las sume cuenta lo mismo varias veces. `umbral` no
va: no está documentado y es igual para todas las unidades.

El archivo se puede cargar con:
    wrangler d1 execute <db> --remote --file data/leystop_d1.sql
D1 no acepta BEGIN/COMMIT explícitos, así que no se usan.
"""

import sqlite3
import unicodedata
from collections.abc import Iterable, Iterator, Sequence
from pathlib import Path
from typing import Any

# D1 limita cada sentencia a 100 KB; 200 filas por INSERT queda muy por debajo.
FILAS_POR_INSERT = 200

SCHEMA = """\
DROP TABLE IF EXISTS delitos_semana;
DROP TABLE IF EXISTS casos_semana;
DROP TABLE IF EXISTS comunas;
DROP TABLE IF EXISTS semanas;
DROP TABLE IF EXISTS metadata;

CREATE TABLE semanas (
    id INTEGER PRIMARY KEY,
    anno INTEGER NOT NULL,
    numero INTEGER NOT NULL,
    nombre TEXT NOT NULL,
    fecha_desde TEXT NOT NULL,
    fecha_hasta TEXT NOT NULL
);
CREATE TABLE comunas (
    id INTEGER PRIMARY KEY,
    nombre TEXT NOT NULL,
    nombre_busqueda TEXT NOT NULL,
    provincia_id INTEGER NOT NULL,
    provincia TEXT NOT NULL,
    region_id INTEGER NOT NULL,
    region TEXT NOT NULL
);
CREATE TABLE casos_semana (
    semana_id INTEGER NOT NULL REFERENCES semanas (id),
    comuna_id INTEGER NOT NULL REFERENCES comunas (id),
    casos INTEGER,
    casos_anno_anterior INTEGER,
    PRIMARY KEY (semana_id, comuna_id)
);
CREATE TABLE delitos_semana (
    semana_id INTEGER NOT NULL REFERENCES semanas (id),
    comuna_id INTEGER NOT NULL REFERENCES comunas (id),
    delito TEXT NOT NULL,
    casos INTEGER,
    casos_anno_anterior INTEGER,
    PRIMARY KEY (semana_id, comuna_id, delito)
);
CREATE INDEX idx_casos_comuna ON casos_semana (comuna_id, semana_id);
CREATE INDEX idx_delitos_comuna ON delitos_semana (comuna_id, delito, semana_id);
CREATE INDEX idx_delitos_semana ON delitos_semana (semana_id, delito);
CREATE TABLE metadata (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
"""


def normalizar_nombre(texto: str) -> str:
    """'Maipú' -> 'MAIPU'. Para buscar comunas sin depender de tildes ni mayúsculas."""
    sin_tildes = unicodedata.normalize("NFD", texto).encode("ascii", "ignore").decode()
    return " ".join(sin_tildes.upper().split())


def _numero_semana(texto: str | None) -> int:
    """'SEMANA 48' -> 48."""
    digitos = "".join(c for c in (texto or "") if c.isdigit())
    return int(digitos) if digitos else 0


def _literal(valor: Any) -> str:
    if valor is None:
        return "NULL"
    if isinstance(valor, bool):
        return "1" if valor else "0"
    if isinstance(valor, int | float):
        return repr(valor)
    return "'" + str(valor).replace("'", "''") + "'"


def _inserts(tabla: str, columnas: Sequence[str], filas: Iterable[Sequence[Any]]) -> Iterator[str]:
    lote: list[str] = []
    cabecera = f"INSERT INTO {tabla} ({', '.join(columnas)}) VALUES\n"
    for fila in filas:
        lote.append("(" + ", ".join(_literal(v) for v in fila) + ")")
        if len(lote) == FILAS_POR_INSERT:
            yield cabecera + ",\n".join(lote) + ";\n"
            lote = []
    if lote:
        yield cabecera + ",\n".join(lote) + ";\n"


def export_d1(origen: Path, salida: Path) -> dict[str, int]:
    """Lee la base de `build-db` y escribe el .sql para D1. Devuelve filas por tabla."""
    con = sqlite3.connect(origen)
    con.row_factory = sqlite3.Row
    try:
        unidades = {(r["nivel"], r["id"]): r for r in con.execute("SELECT * FROM unidades")}

        comunas = []
        for (nivel, _), u in unidades.items():
            if nivel != "COMUNA":
                continue
            provincia = unidades.get(("PROVINCIA", u["padre_id"]))
            region = unidades.get(("REGION", provincia["padre_id"])) if provincia else None
            if provincia is None or region is None:
                continue
            comunas.append(
                (
                    u["id"],
                    u["nombre"],
                    normalizar_nombre(u["nombre"]),
                    provincia["id"],
                    provincia["nombre"],
                    region["id"],
                    region["nombre"],
                )
            )
        comunas.sort()

        # Solo semanas con datos de comunas: el catálogo trae todas las publicadas.
        con_datos = {
            r[0]
            for r in con.execute(
                "SELECT DISTINCT semana_id FROM estadistica WHERE nivel = 'COMUNA'"
            )
        }
        semanas = [
            (
                r["id"],
                r["anno"],
                _numero_semana(r["semana"]),
                r["nombre"],
                r["fecha_desde"],
                r["fecha_hasta"],
            )
            for r in con.execute("SELECT * FROM semanas ORDER BY id")
            if r["id"] in con_datos
        ]

        casos = con.execute(
            "SELECT semana_id, unidad_id, casos_ultima_semana, casos_ultima_semana_anterior "
            "FROM estadistica WHERE nivel = 'COMUNA' ORDER BY semana_id, unidad_id"
        ).fetchall()
        delitos = con.execute(
            "SELECT semana_id, unidad_id, delito, ultima_semana, ultima_semana_anterior "
            "FROM estadistica_delito WHERE nivel = 'COMUNA' ORDER BY semana_id, unidad_id, delito"
        ).fetchall()
        generado = con.execute("SELECT MAX(fetched_at) FROM estadistica").fetchone()[0]
    finally:
        con.close()

    salida.parent.mkdir(parents=True, exist_ok=True)
    tmp = salida.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        f.write(SCHEMA)
        f.write("\n")
        bloques = [
            _inserts(
                "semanas",
                ("id", "anno", "numero", "nombre", "fecha_desde", "fecha_hasta"),
                semanas,
            ),
            _inserts(
                "comunas",
                (
                    "id",
                    "nombre",
                    "nombre_busqueda",
                    "provincia_id",
                    "provincia",
                    "region_id",
                    "region",
                ),
                comunas,
            ),
            _inserts(
                "casos_semana",
                ("semana_id", "comuna_id", "casos", "casos_anno_anterior"),
                (tuple(r) for r in casos),
            ),
            _inserts(
                "delitos_semana",
                ("semana_id", "comuna_id", "delito", "casos", "casos_anno_anterior"),
                (tuple(r) for r in delitos),
            ),
            _inserts(
                "metadata",
                ("clave", "valor"),
                [
                    ("fuente", "Ley STOP, Carabineros de Chile (leystop.carabineros.cl)"),
                    ("descargado_hasta", generado or ""),
                ],
            ),
        ]
        for bloque in bloques:
            for sentencia in bloque:
                f.write(sentencia)
    tmp.replace(salida)
    return {
        "semanas": len(semanas),
        "comunas": len(comunas),
        "casos_semana": len(casos),
        "delitos_semana": len(delitos),
    }
