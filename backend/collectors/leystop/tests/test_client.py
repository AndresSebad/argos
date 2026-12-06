import asyncio

import httpx
import pytest

from leystop.errors import (
    NotFoundError,
    TooManyNotFoundError,
    UnexpectedResponseError,
    WafBlockedError,
)
from tests.conftest import CAPTCHA_HTML


def run(coro):
    return asyncio.run(coro)


def test_devuelve_json(make_client):
    client = make_client(lambda req: httpx.Response(200, json=[{"id": 1}]))
    assert run(client.get_json("/api/regiones")) == [{"id": 1}]


def test_captcha_con_200_bloquea_y_no_vuelve_a_pedir(make_client):
    calls = []

    def handler(req):
        calls.append(req.url.path)
        return httpx.Response(200, text=CAPTCHA_HTML, headers={"Content-Type": "text/html"})

    client = make_client(handler)
    with pytest.raises(WafBlockedError):
        run(client.get_json("/api/semanas"))
    assert client.blocked
    with pytest.raises(WafBlockedError):
        run(client.get_json("/api/regiones"))
    assert calls == ["/api/semanas"]


def test_404_suelto_y_luego_freno(make_client):
    client = make_client(
        lambda req: httpx.Response(404, text="<div>not found</div>"), max_not_found=2
    )
    with pytest.raises(NotFoundError):
        run(client.get_json("/api/x"))
    with pytest.raises(TooManyNotFoundError):
        run(client.get_json("/api/y"))
    assert client.blocked


def test_reintenta_5xx(make_client):
    respuestas = iter([httpx.Response(503), httpx.Response(200, json={"ok": True})])
    client = make_client(lambda req: next(respuestas))
    assert run(client.get_json("/api/semanas")) == {"ok": True}
    assert client.requests == 2


def test_html_que_no_es_captcha_es_error(make_client):
    client = make_client(lambda req: httpx.Response(200, text="<html>mantención</html>"))
    with pytest.raises(UnexpectedResponseError):
        run(client.get_json("/api/semanas"))
    assert not client.blocked


def _con_sesion(handler_api, sesiones: list[str]):
    """Responde /estadistica con una cookie XSRF nueva y delega el resto."""

    def handler(req):
        if req.url.path == "/estadistica":
            token = f"tok{len(sesiones)}%3D"
            sesiones.append(token)
            return httpx.Response(
                200, text="<html>app</html>", headers={"Set-Cookie": f"XSRF-TOKEN={token}; Path=/"}
            )
        return handler_api(req)

    return handler


def test_sesion_manda_xsrf_decodificado(make_client):
    vistos = []

    def api(req):
        vistos.append(req.headers.get("X-XSRF-TOKEN"))
        return httpx.Response(200, json=[])

    client = make_client(_con_sesion(api, []), sesion=True)
    run(client.iniciar_sesion())
    run(client.get_json("/api/semanas"))
    assert vistos == ["tok0="] and client.sesiones == 1


def test_sin_sesion_no_pide_estadistica(make_client):
    calls = []
    client = make_client(lambda req: calls.append(req.url.path) or httpx.Response(200, json=[]))
    run(client.iniciar_sesion())
    assert calls == [] and client.sesiones == 0


def test_403_renueva_sesion_y_reintenta(make_client):
    respuestas = iter([httpx.Response(403), httpx.Response(200, json={"ok": True})])
    sesiones: list[str] = []
    client = make_client(_con_sesion(lambda req: next(respuestas), sesiones), sesion=True)
    run(client.iniciar_sesion())
    assert run(client.get_json("/api/semanas")) == {"ok": True}
    assert len(sesiones) == 2


def test_captcha_al_abrir_sesion_bloquea(make_client):
    client = make_client(lambda req: httpx.Response(200, text=CAPTCHA_HTML), sesion=True)
    with pytest.raises(WafBlockedError):
        run(client.iniciar_sesion())
    assert client.blocked


def test_pausa_cuenta_desde_la_respuesta(make_client):
    marcas = []

    async def lento(req):
        marcas.append(("sale", asyncio.get_running_loop().time()))
        await asyncio.sleep(0.15)  # la API tarda más que el intervalo
        marcas.append(("llega", asyncio.get_running_loop().time()))
        return httpx.Response(200, json={})

    client = make_client(lento, min_interval=0.1)

    async def dos():
        await client.get_json("/api/a")
        await client.get_json("/api/b")

    run(dos())
    llega_1, sale_2 = marcas[1][1], marcas[2][1]
    assert sale_2 - llega_1 >= 0.1
