import asyncio
import json

import httpx

from leystop.job import run_job
from tests.conftest import CAPTCHA_HTML


class Store(dict):
    async def get_text(self, key):
        return self.get(key)

    async def put_text(self, key, text):
        self[key] = text


class Sink(list):
    async def send(self, rows):
        self.extend(rows)


class Step:
    async def do(self, name, fn):
        return json.loads(json.dumps(await fn()))


def handler(estadistica, blocked=()):
    def handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path in blocked:
            return httpx.Response(200, text=CAPTCHA_HTML)
        if path == "/api/semanas":
            return httpx.Response(200, json=[{"id": 1}, {"id": 2}])
        if path == "/api/regiones":
            return httpx.Response(200, json=[{"id": 13, "nombre": "RM"}])
        if path == "/api/regiones/13/provincias":
            return httpx.Response(200, json=[{"id": 131, "nombre": "Santiago"}])
        if path == "/api/provincias/131/comunas":
            return httpx.Response(200, json=[{"id": 13101, "nombre": "Santiago"}])
        return httpx.Response(200, json=estadistica)

    return handle


def test_baja_la_semana_mas_reciente_y_no_republica(make_client, estadistica):
    store, sink = Store(), Sink()
    client = make_client(handler(estadistica))
    first = asyncio.run(run_job(client, store, sink, Step(), {}, "a"))
    assert first["descargados"] == 3 and first["error"] is None
    assert first["filas"] == len(sink) > 0
    assert {row["semana_id"] for row in sink} == {2}

    second = asyncio.run(run_job(client, store, sink, Step(), {}, "b"))
    assert second["descargados"] == 0 and second["filas"] == 0


def test_captcha_detiene_y_publica_lo_bajado(make_client, estadistica):
    store, sink = Store(), Sink()
    client = make_client(handler(estadistica, blocked={"/api/estadistica/2/PROVINCIA/131"}))
    summary = asyncio.run(run_job(client, store, sink, Step(), {}, "a"))
    assert summary["error"].startswith("WafBlockedError")
    assert summary["descargados"] == 1
    assert {row["nivel"] for row in sink} == {"REGION"}
