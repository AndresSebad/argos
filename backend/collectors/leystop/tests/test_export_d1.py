import sqlite3

from leystop.catalog import Catalogo, Unidad
from leystop.export_d1 import FILAS_POR_INSERT, export_d1, normalizar_nombre
from leystop.normalize import build_db
from leystop.store import RawStore

SEMANAS = [
    {"id": 207, "anno": 2026, "semana": "SEMANA 48", "nombre": "SEMANA 48/2026",
     "fecha_desde_iso": "2026-11-23", "fecha_hasta_iso": "2026-11-29"},
    {"id": 206, "anno": 2026, "semana": "SEMANA 47", "nombre": "SEMANA 47/2026",
     "fecha_desde_iso": "2026-11-16", "fecha_hasta_iso": "2026-11-22"},
]  # fmt: skip

UNIDADES = [
    Unidad("NACIONAL", 0, "NACIONAL", None),
    Unidad("REGION", 13, "REGIÓN METROPOLITANA DE SANTIAGO", 0),
    Unidad("PROVINCIA", 131, "SANTIAGO", 13),
    Unidad("COMUNA", 13119, "MAIPÚ", 131),
    Unidad("COMUNA", 13101, "SANTIAGO", 131),
]


def test_normalizar_nombre():
    assert normalizar_nombre(" maipú ") == "MAIPU"
    assert normalizar_nombre("Ñuñoa") == "NUNOA"
    assert normalizar_nombre("O'Higgins") == "O'HIGGINS"


def test_export_d1_carga_en_sqlite(tmp_path, estadistica):
    store = RawStore(tmp_path)
    for semana in (207, 206):
        for comuna in (13119, 13101):
            store.write(semana, "COMUNA", comuna, f"/x/{semana}/{comuna}", estadistica)
    base = tmp_path / "leystop.sqlite"
    build_db(Catalogo(SEMANAS + [{"id": 1, "semana": "SEMANA 1"}], UNIDADES), store, base)

    salida = tmp_path / "d1.sql"
    conteo = export_d1(base, salida)
    n_delitos = len(estadistica["registros"])
    assert conteo == {
        "semanas": 2,  # la semana 1 no tiene datos y no se exporta
        "comunas": 2,
        "casos_semana": 4,
        "delitos_semana": 4 * n_delitos,
    }

    sql = salida.read_text(encoding="utf-8")
    assert "BEGIN" not in sql.upper().split("CREATE")[0]  # D1 no acepta transacciones
    assert max(len(s) for s in sql.split(";\n")) < 100_000  # límite por sentencia de D1

    con = sqlite3.connect(":memory:")
    con.executescript(sql)
    assert con.execute(
        "SELECT nombre_busqueda, region_id FROM comunas WHERE id = 13119"
    ).fetchone() == (
        "MAIPU",
        13,
    )
    assert con.execute("SELECT numero FROM semanas WHERE id = 207").fetchone() == (48,)
    total = con.execute(
        "SELECT casos, casos_anno_anterior FROM casos_semana WHERE semana_id = 207 AND comuna_id = 13101"
    ).fetchone()
    assert total == (
        estadistica["casos_ultima_semana"],
        estadistica["casos_ultima_semana_anterior"],
    )
    suma = con.execute(
        "SELECT SUM(casos) FROM delitos_semana WHERE semana_id = 207 AND comuna_id = 13101"
    ).fetchone()[0]
    assert suma == sum(r["ultima_semana"] for r in estadistica["registros"])
    assert FILAS_POR_INSERT <= 500
