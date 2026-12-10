"""Encabezados de ruteo de treg: solo pueden bajar el tope de precio."""

import asyncio

import httpx
import pytest

from app.clients.treg_client import MAX_COST_PER_CALL, TregClient, route_headers
from app.core.config import settings


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        (
            {"X-Treg-Route-Waterfall": "0", "X-Treg-Route-Max-Cost": "0.005"},
            {"X-Treg-Route-Waterfall": "0", "X-Treg-Route-Max-Cost": "0.005"},
        ),
        # Sin distinguir mayúsculas
        ({"x-treg-route-waterfall": "1"}, {"X-Treg-Route-Waterfall": "1"}),
        # Inválidos o que suben el tope: se ignoran
        ({"X-Treg-Route-Waterfall": "no"}, {}),
        ({"X-Treg-Route-Max-Cost": "abc"}, {}),
        ({"X-Treg-Route-Max-Cost": "0"}, {}),
        ({"X-Treg-Route-Max-Cost": "0.5"}, {}),
        ({}, {}),
    ],
)
def test_route_headers(headers: dict[str, str], expected: dict[str, str]) -> None:
    assert route_headers(headers) == expected


def _call(route: dict[str, str] | None, monkeypatch: pytest.MonkeyPatch) -> httpx.Headers:
    monkeypatch.setattr(settings, "treg_token", "trg_live_test")
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"output": {"posts": []}})

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            await TregClient(http, settings, route).call("treg.x.search.posts", body={"q": "x"})

    asyncio.run(run())
    return seen[0].headers


def test_client_sends_route_headers(monkeypatch: pytest.MonkeyPatch) -> None:
    headers = _call(
        route_headers({"X-Treg-Route-Waterfall": "0", "X-Treg-Route-Max-Cost": "0.005"}),
        monkeypatch,
    )

    assert headers["X-Treg-Route-Waterfall"] == "0"
    assert headers["X-Treg-Route-Max-Cost"] == "0.005"


def test_client_without_route_keeps_default(monkeypatch: pytest.MonkeyPatch) -> None:
    headers = _call(None, monkeypatch)

    assert headers["X-Treg-Route-Max-Cost"] == MAX_COST_PER_CALL
    assert "X-Treg-Route-Waterfall" not in headers

