import asyncio
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest

from app.clients.treg_client import TregClient
from app.core.config import settings
from app.core.domain_errors import DatabaseUnavailableError, ExternalServiceError
from app.sources._social import entities, to_datetime
from app.sources.base import SourceInput
from app.sources.facebook import SEARCH_TOOL, FacebookSource
from app.sources.instagram import InstagramSource
from app.sources.tiktok import TikTokSource

# 2026-12-05 21:58 UTC
PUBLISHED = 1796507880


class FakeTreg:
    """Responde según la herramienta y guarda cada llamada."""

    def __init__(self, responses: dict[str, Any]) -> None:
        self.responses = responses
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def call(self, tool_id: str, **kwargs: Any) -> dict[str, Any]:
        self.calls.append((tool_id, kwargs))
        response = self.responses[tool_id]
        if isinstance(response, Exception):
            raise response
        return response


def run(coro: Any) -> Any:
    return asyncio.run(coro)


TIKTOK_VIDEO = {
    "aweme_id": "7301",
    "desc": "Encerrona en Apoquindo, se llevaron un auto gris patente GXKT21 #ñuñoa",
    "create_time": PUBLISHED,
    "author": {"unique_id": "vecina_lc", "nickname": "Vecina"},
    "statistics": {"play_count": 1200, "digg_count": 40},
    "video": {"play_addr": {"url_list": ["https://v.tiktok/1.mp4"]}},
}


def test_tiktok_maps_videos_and_comments() -> None:
    treg = FakeTreg(
        {
            "treg.tiktok.search.videos": {"output": {"videos": [TIKTOK_VIDEO]}, "_served_by": "x"},
            "treg.tiktok.video.comments": {
                "output": {
                    "comments": [
                        {
                            "cid": "c1",
                            "text": "Yo lo vi desde mi depto",
                            "user": {"unique_id": "juan"},
                        }
                    ]
                }
            },
        }
    )
    results = run(TikTokSource(treg).search(SourceInput(query="encerrona", commune="Las Condes")))

    assert treg.calls[0] == (
        "treg.tiktok.search.videos",
        {"body": {"q": "encerrona Las Condes", "limit": 20}},
    )
    video, comment = results
    assert video.source == "tiktok"
    assert video.external_id == "7301"
    assert video.url == "https://www.tiktok.com/@vecina_lc/video/7301"
    assert video.published_at == datetime.fromtimestamp(PUBLISHED, UTC)
    assert video.occurred_at is None
    assert video.plates == ["GXKT21"]
    assert video.media_urls == ["https://v.tiktok/1.mp4"]
    assert video.metadata["views"] == 1200
    assert comment.category == "comentario"
    assert comment.metadata["parent_id"] == "7301"
    assert comment.usernames == ["@juan"]


def test_tiktok_filters_dates_and_survives_comment_errors() -> None:
    old = {**TIKTOK_VIDEO, "aweme_id": "1", "create_time": PUBLISHED - 10 * 86400}
    treg = FakeTreg(
        {
            "treg.tiktok.search.videos": {"output": {"videos": [TIKTOK_VIDEO, old]}},
            "treg.tiktok.video.comments": ExternalServiceError("caído"),
        }
    )
    since = datetime(2026, 12, 5, tzinfo=UTC)
    results = run(TikTokSource(treg).search(SourceInput(query="encerrona", since=since)))

    assert [item.external_id for item in results] == ["7301"]


def test_tiktok_username_uses_sec_uid() -> None:
    treg = FakeTreg(
        {
            "treg.tiktok.user.profile": {"output": {"user": {"secUid": "MS4"}}},
            "treg.tiktok.user.videos": {"output": {"videos": [TIKTOK_VIDEO]}},
            "treg.tiktok.video.comments": {"output": {"comments": []}},
        }
    )
    results = run(TikTokSource(treg).search(SourceInput(username="@vecina_lc", limit=5)))

    assert treg.calls[1] == ("treg.tiktok.user.videos", {"body": {"sec_uid": "MS4", "limit": 5}})
    assert len(results) == 1


def test_instagram_splits_hashtags_and_reels() -> None:
    post = {
        "code": "Cx1",
        "pk": "99",
        "caption": {"text": "Turbazo en Providencia"},
        "taken_at": PUBLISHED,
        "user": {"username": "barrio"},
        "video_url": "https://ig/v.mp4",
        "location": {"name": "Providencia", "lat": -33.42, "lng": -70.61},
    }
    treg = FakeTreg(
        {
            "treg.instagram.hashtag.posts": {"output": {"posts": [post]}},
            "treg.instagram.search.reels": {"output": {"reels": [post]}},
            "treg.instagram.post.comments": {"output": {"comments": []}},
        }
    )
    results = run(InstagramSource(treg).search(SourceInput(query="#turbazo providencia")))

    assert ("treg.instagram.hashtag.posts", {"body": {"hashtag": "turbazo"}}) in treg.calls
    assert ("treg.instagram.search.reels", {"body": {"q": "providencia"}}) in treg.calls
    assert len(results) == 1  # el mismo post llega por las dos vías y se deduplica
    reel = results[0]
    assert reel.url == "https://www.instagram.com/reel/Cx1/"
    assert reel.category == "reel"
    assert (reel.latitude, reel.longitude) == (-33.42, -70.61)
    assert reel.address == "Providencia"


def test_facebook_sends_date_range() -> None:
    treg = FakeTreg(
        {
            SEARCH_TOOL: {
                "code": 0,
                "data": {
                    "items": [
                        {
                            "post_id": "fb1",
                            "message": "Robo en Ñuñoa, llamar al +56 9 1234 5678",
                            "creation_time": "2026-12-05T22:00:00Z",
                            "author": {"name": "Junta de Vecinos"},
                            "url": "https://facebook.com/p/fb1",
                        }
                    ]
                },
            }
        }
    )
    data = SourceInput(
        query="robo",
        commune="Ñuñoa",
        since=datetime(2026, 12, 1, tzinfo=UTC),
        until=datetime(2026, 12, 6, tzinfo=UTC),
    )
    (post,) = run(FacebookSource(treg).search(data))

    assert treg.calls[0][1]["params"] == {
        "keyword": "robo Ñuñoa",
        "startDate": "2026-12-01",
        "endDate": "2026-12-06",
    }
    assert post.author == "Junta de Vecinos"
    assert post.phones == ["+56912345678"]


def test_entities_ignore_years() -> None:
    found = entities("Pasó EN 2025, la patente era BB-CD 12 y el RUT 12.345.678-9")

    assert found["plates"] == ["BBCD12"]
    assert found["ruts"] == ["12345678-9"]


def test_to_datetime_formats() -> None:
    assert to_datetime(PUBLISHED * 1000) == to_datetime(str(PUBLISHED))
    assert to_datetime("2026-12-05T22:00:00") == datetime(2026, 12, 5, 22, tzinfo=UTC)
    assert to_datetime("ayer") is None


def treg_client(handler: Any) -> TregClient:
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return TregClient(http, settings)


def test_treg_client_sends_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "treg_token", "trg_live_test")
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"output": {}}, headers={"X-Treg-Served-By": "tikhub"})

    response = run(treg_client(handler).call("treg.tiktok.search.videos", body={"q": "x"}))

    assert seen[0].url == "https://treg.to/call/treg.tiktok.search.videos"
    assert seen[0].headers["X-Treg-Token"] == "trg_live_test"
    assert response["_served_by"] == "tikhub"


def test_treg_client_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "treg_token", "")
    with pytest.raises(DatabaseUnavailableError):
        run(treg_client(lambda r: httpx.Response(200)).call("x"))

    monkeypatch.setattr(settings, "treg_token", "trg_live_test")
    with pytest.raises(ExternalServiceError, match="sin saldo"):
        run(treg_client(lambda r: httpx.Response(402)).call("x"))
