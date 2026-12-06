import asyncio
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.domain_errors import ExternalServiceError
from app.dependencies.common import get_treg_client
from app.main import app
from app.services import social_search_service
from app.sources.base import DataSource, SourceInput, SourceOutput
from tests.test_treg_fixtures import FakeTreg, fixture

AUTH = {"Authorization": "Bearer secreto"}
NOW = datetime(2026, 12, 5, 21, 58, tzinfo=UTC)


def item(source: str, external_id: str | None, minutes_ago: int | None) -> SourceOutput:
    return SourceOutput(
        source=source,
        title=f"{source} {external_id}",
        content="",
        retrieved_at=NOW,
        external_id=external_id,
        published_at=NOW - timedelta(minutes=minutes_ago) if minutes_ago is not None else None,
    )


class StaticSource(DataSource):
    def __init__(self, items: list[SourceOutput] | Exception, seen: list[SourceInput]) -> None:
        self.items = items
        self.seen = seen

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        self.seen.append(data)
        if isinstance(self.items, Exception):
            raise self.items
        return self.items


@pytest.fixture
def enabled(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(settings, "treg_token", "trg_live_test")
    monkeypatch.setattr(settings, "search_token", "secreto")
    app.dependency_overrides[get_treg_client] = lambda: FakeTreg({})
    yield
    app.dependency_overrides.pop(get_treg_client, None)


@pytest.fixture
def fake_sources(monkeypatch: pytest.MonkeyPatch, enabled: None) -> list[SourceInput]:
    seen: list[SourceInput] = []
    outputs: dict[str, list[SourceOutput] | Exception] = {
        "x": [item("x", "1", 5), item("x", "1", 5), item("x", None, None)],
        "instagram": [item("instagram", "2", 1)],
        "tiktok": ExternalServiceError("treg sin saldo", code="treg_no_balance"),
        "facebook": [item("facebook", "3", 30)],
    }
    for name, result in outputs.items():
        monkeypatch.setitem(
            social_search_service.SOURCES, name, lambda _treg, r=result: StaticSource(r, seen)
        )
    return seen


def post(client: TestClient, body: dict[str, Any], headers: dict | None = None) -> Any:
    headers = AUTH if headers is None else headers
    return client.post("/api/social/search", json=body, headers=headers)


def test_search_runs_sources_in_parallel_and_survives_failures(
    client: TestClient, fake_sources: list[SourceInput]
) -> None:
    response = post(client, {"query": "portonazo", "commune": "Ñuñoa", "limit": 5})

    assert response.status_code == 200
    body = response.json()
    statuses = {status["source"]: status for status in body["sources"]}
    assert list(statuses) == ["x", "instagram", "tiktok", "facebook"]
    assert statuses["tiktok"]["ok"] is False
    assert statuses["tiktok"]["error_code"] == "treg_no_balance"
    assert statuses["x"] == {**statuses["x"], "ok": True, "count": 3}
    # Sin el duplicado de X, del más reciente al más antiguo y lo sin fecha al final
    assert [(r["source"], r["external_id"]) for r in body["results"]] == [
        ("instagram", "2"),
        ("x", "1"),
        ("facebook", "3"),
        ("x", None),
    ]
    data = fake_sources[0]
    assert (data.query, data.commune, data.limit) == ("portonazo", "Ñuñoa", 5)
    assert data.rut is None and data.name is None and data.phone is None


def test_search_only_requested_sources(
    client: TestClient, fake_sources: list[SourceInput]
) -> None:
    response = post(client, {"query": "turbazo", "sources": ["facebook", "facebook"]})

    assert [status["source"] for status in response.json()["sources"]] == ["facebook"]
    assert len(fake_sources) == 1


@pytest.mark.parametrize(
    "body",
    [
        {},  # sin query, username ni plate
        {"query": "x", "rut": "12345678-9"},  # no se aceptan datos de personas
        {"query": "x", "sources": ["sosafe"]},
        {"query": "x", "limit": 500},
        {"query": "x", "since": "2026-12-06T00:00:00Z", "until": "2026-12-05T00:00:00Z"},
    ],
)
def test_search_validates(client: TestClient, enabled: None, body: dict[str, Any]) -> None:
    assert post(client, body).status_code == 422


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer otro"}])
def test_search_requires_token(client: TestClient, enabled: None, headers: dict) -> None:
    assert post(client, {"query": "x"}, headers).status_code == 401


def test_search_disabled_without_tokens(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "search_token", "")

    assert post(client, {"query": "x"}).status_code == 503


def test_search_timeout_and_unexpected_errors(
    monkeypatch: pytest.MonkeyPatch, enabled: None
) -> None:
    class Slow(DataSource):
        async def search(self, data: SourceInput) -> list[SourceOutput]:
            await asyncio.sleep(1)
            return []

    class Broken(DataSource):
        async def search(self, data: SourceInput) -> list[SourceOutput]:
            raise KeyError("campo")

    monkeypatch.setattr(social_search_service, "SOURCE_TIMEOUT_S", 0.01)
    monkeypatch.setitem(social_search_service.SOURCES, "x", lambda _t: Slow())
    monkeypatch.setitem(social_search_service.SOURCES, "tiktok", lambda _t: Broken())
    request = social_search_service.SocialSearchRequest(query="x", sources=["x", "tiktok"])

    response = asyncio.run(social_search_service.search_social(FakeTreg({}), request))

    assert [(s.source, s.error_code) for s in response.sources] == [
        ("x", "timeout"),
        ("tiktok", "internal"),
    ]


def test_search_end_to_end_with_recorded_responses(client: TestClient, enabled: None) -> None:
    """El endpoint completo con las respuestas reales grabadas de cada red."""
    from app.sources.facebook import SEARCH_TOOL

    app.dependency_overrides[get_treg_client] = lambda: FakeTreg(
        {
            "treg.x.search.posts": fixture("x_search_anyapi"),
            "treg.instagram.search.reels": fixture("instagram_reels_anyapi"),
            "treg.instagram.post.comments": fixture("instagram_comments_tikhub"),
            "treg.tiktok.search.videos": fixture("tiktok_search_tikhub"),
            "treg.tiktok.video.comments": fixture("tiktok_comments_crawl4ai"),
            SEARCH_TOOL: fixture("facebook_search_justoneapi"),
        }
    )
    response = post(client, {"query": "portonazo", "commune": "Ñuñoa"})

    body = response.json()
    assert all(status["ok"] for status in body["sources"]), body["sources"]
    assert {r["source"] for r in body["results"]} == {"x", "instagram", "tiktok", "facebook"}
    assert {"GXKT21"} <= {plate for r in body["results"] for plate in r["plates"]}
