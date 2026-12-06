import asyncio
import sqlite3

import httpx
import pytest

from leystop.catalog import Catalogo, Unidad, obtener_catalogo
from leystop.collect import collect
from leystop.errors import WafBlockedError
from leystop.normalize import build_db
from leystop.store import RawStore
from tests.conftest import CAPTCHA_HTML

SEMANAS = [
    {"id": 2, "anno": 2026, "semana": "SEMANA 2", "nombre": "S2", "fecha_desde_iso": "2026-01-05",
     "fecha_hasta_iso": "2026-01-11"},
    {"id": 1, "anno": 2026, "semana": "SEMANA 1", "nombre": "S1", "fecha_desde_iso": "2025-12-29",
     "fecha_hasta_iso": "2026-01-04"},
]  # fmt: skip

UNIDADES = [Unidad("NACIONAL", 0, "NACIONAL", None), Unidad("REGION", 13, "RM", 0)]


def test_catalogo_recorre_la_jerarquia(make_client):
    rutas = {
        "/api/semanas": SEMANAS,
        "/api/regiones": [{"id": 13, "nombre": "RM"}],
        "/api/regiones/13/provincias": [{"id": 131, "nombre": "SANTIAGO"}],
        "/api/provincias/131/comunas": [{"id": 13101, "nombre": "SANTIAGO"}],
    }
    client = make_client(lambda req: httpx.Response(200, json=rutas[req.url.path]))
    catalogo = asyncio.run(obtener_catalogo(client))
    assert [(u.nivel, u.id, u.padre_id) for u in catalogo.unidades] == [
        ("NACIONAL", 0, None),
        ("REGION", 13, 0),
        ("PROVINCIA", 131, 13),
        ("COMUNA", 13101, 131),
    ]


def test_filtro_por_region():
    unidades = [
        Unidad("NACIONAL", 0, "NACIONAL", None),
        Unidad("REGION", 13, "RM", 0),
        Unidad("REGION", 5, "VALPO", 0),
        Unidad("PROVINCIA", 131, "SANTIAGO", 13),
        Unidad("PROVINCIA", 51, "VALPARAISO", 5),
        Unidad("COMUNA", 13101, "SANTIAGO", 131),
        Unidad("COMUNA", 5101, "VALPARAISO", 51),
    ]
    catalogo = Catalogo(SEMANAS, unidades)
    assert [u.id for u in catalogo.unidades_de(("COMUNA",), (13,))] == [13101]
    assert [u.id for u in catalogo.unidades_de(("REGION", "PROVINCIA"), (13,))] == [13, 131]
    assert len(catalogo.unidades_de(("COMUNA",))) == 2


def test_collect_guarda_y_retoma(tmp_path, make_client, estadistica):
    pedidas = []

    def handler(req):
        pedidas.append(req.url.path)
        return httpx.Response(200, json=estadistica)

    store = RawStore(tmp_path)
    resumen = asyncio.run(collect(make_client(handler), store, [1, 2], UNIDADES))
    assert resumen.descargados == 4
    assert pedidas[0] == "/api/estadistica/2/NACIONAL/0"  # semana más reciente primero
    assert store.exists(1, "REGION", 13)

    pedidas.clear()
    resumen = asyncio.run(collect(make_client(handler), store, [1, 2], UNIDADES))
    assert resumen.descargados == 0 and resumen.omitidos == 4 and pedidas == []


def test_collect_renueva_sesion_por_semana(tmp_path, make_client, estadistica):
    pedidas = []

    def handler(req):
        pedidas.append(req.url.path)
        if req.url.path == "/estadistica":
            return httpx.Response(200, text="<html></html>", headers={"Set-Cookie": "XSRF-TOKEN=x"})
        return httpx.Response(200, json=estadistica)

    store = RawStore(tmp_path)
    asyncio.run(collect(make_client(handler, sesion=True), store, [1, 2], UNIDADES))
    assert pedidas == [
        "/estadistica",
        "/api/estadistica/2/NACIONAL/0",
        "/api/estadistica/2/REGION/13",
        "/estadistica",
        "/api/estadistica/1/NACIONAL/0",
        "/api/estadistica/1/REGION/13",
    ]


def test_collect_se_detiene_ante_captcha(tmp_path, make_client, estadistica):
    respuestas = iter(
        [httpx.Response(200, json=estadistica)] + [httpx.Response(200, text=CAPTCHA_HTML)] * 10
    )
    store = RawStore(tmp_path)
    with pytest.raises(WafBlockedError):
        asyncio.run(
            collect(
                make_client(lambda req: next(respuestas)), store, [1, 2], UNIDADES, concurrency=1
            )
        )
    assert len(list(store.iter_registros())) == 1  # lo bajado antes del bloqueo se conserva


def test_build_db(tmp_path, estadistica):
    store = RawStore(tmp_path)
    store.write(2, "NACIONAL", 0, "/api/estadistica/2/NACIONAL/0", estadistica)
    con_campo_nuevo = {**estadistica, "campo_nuevo": 7}
    store.write(2, "REGION", 13, "/api/estadistica/2/REGION/13", con_campo_nuevo)

    salida = tmp_path / "leystop.sqlite"
    conteo = build_db(Catalogo(SEMANAS, UNIDADES), store, salida)
    assert conteo == {"semanas": 2, "unidades": 2, "estadistica": 2}

    con = sqlite3.connect(salida)
    casos, campo = con.execute(
        "SELECT casos, campo_nuevo FROM estadistica WHERE nivel = 'REGION'"
    ).fetchone()
    assert casos == estadistica["casos"] and campo == 7
    delitos = con.execute(
        "SELECT COUNT(*) FROM estadistica_delito WHERE nivel = 'NACIONAL'"
    ).fetchone()[0]
    assert delitos == len(estadistica["registros"])
    primero = estadistica["registros"][0]
    fila = con.execute(
        "SELECT ultima_semana, anno_a_la_fecha, umbral FROM estadistica_delito "
        "WHERE nivel = 'NACIONAL' AND delito = ?",
        (primero["nombre"],),
    ).fetchone()
    assert fila == (primero["ultima_semana"], primero["anno_a_la_fecha"], primero["umbral"])
