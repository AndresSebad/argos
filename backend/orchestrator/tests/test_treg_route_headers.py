"""Encabezados de ruteo de treg que pasa el llamador (hack-agents).

hack-agents manda X-Treg-Route-Waterfall: 0 (sin cascada) y X-Treg-Route-Max-Cost: 0.005
(tope de X). hack-api los valida y los reenvía a treg; solo pueden bajar el tope.
"""

import asyncio
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.clients.treg_client import MAX_COST_PER_CALL, TregClient, route_headers
from app.core.config import settings
from app.dependencies.common import get_treg_client
from app.main import app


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


def test_dependency_reads_request_headers(client: TestClient) -> None:
    scope: dict[str, Any] = {
        "type": "http",
        "app": app,
        "headers": [
            (b"x-treg-route-waterfall", b"0"),
            (b"x-treg-route-max-cost", b"0.005"),
        ],
    }
    treg = get_treg_client(Request(scope))

    assert treg._route == {"X-Treg-Route-Waterfall": "0", "X-Treg-Route-Max-Cost": "0.005"}
