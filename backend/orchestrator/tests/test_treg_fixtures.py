"""Fuentes de redes contra respuestas reales de treg (grabadas el 2026-12-06).

Cada fixture en tests/fixtures/treg conserva la forma exacta que devolvió el proveedor
(`_fixture.served_by`), con valores ficticios. treg puede responder con otro proveedor en
cada llamada, así que hay una fixture por cada forma que vimos.
"""

import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.sources.base import SourceInput
from app.sources.facebook import SEARCH_TOOL, FacebookSource
from app.sources.instagram import InstagramSource
from app.sources.tiktok import TikTokSource

FIXTURES = Path(__file__).parent / "fixtures" / "treg"
PUBLISHED = datetime(2026, 12, 5, 21, 58, tzinfo=UTC)


def fixture(name: str) -> dict[str, Any]:
    payload = json.loads((FIXTURES / f"{name}.json").read_text())
    payload["_served_by"] = payload.pop("_fixture")["served_by"]
    return payload


class FakeTreg:
    def __init__(self, responses: dict[str, Any]) -> None:
        self.responses = responses
        self.calls: list[str] = []

    async def call(self, tool_id: str, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(tool_id)
        return self.responses[tool_id]


def search(source: Any, data: SourceInput) -> list[Any]:
    return asyncio.run(source.search(data))


def test_tiktok_search_tikhub_and_comments_crawl4ai() -> None:
    treg = FakeTreg(
        {
            "treg.tiktok.search.videos": fixture("tiktok_search_tikhub"),
            "treg.tiktok.video.comments": fixture("tiktok_comments_crawl4ai"),
        }
    )
    video, comment = search(TikTokSource(treg), SourceInput(query="encerrona"))

    assert video.external_id == "7600000000000000001"
    # Enlace limpio, sin los parámetros de seguimiento de share_url
    assert video.url == "https://www.tiktok.com/@medio_demo/video/7600000000000000001"
    assert video.author == "medio_demo"
    assert video.published_at == PUBLISHED
    assert video.plates == ["GXKT21"]
    assert video.media_urls == ["https://cdn.example/v.mp4", "https://cdn.example/c.jpg"]
    assert video.metadata["views"] == 1601864
    assert video.metadata["served_by"] == "tikhub.tiktok.search.videos"

    assert comment.category == "comentario"
    assert comment.external_id == "7600000000000000101"
    assert comment.author == "vecino_demo"
    assert comment.published_at == PUBLISHED
    assert comment.metadata == {
        "parent_id": "7600000000000000001",
        "likes": 3535,
        "served_by": "crawl4ai.tiktok.video.comments",
    }


def test_tiktok_user_videos_crawl4ai() -> None:
    treg = FakeTreg(
        {
            "treg.tiktok.user.profile": fixture("tiktok_profile_crawl4ai"),
            "treg.tiktok.user.videos": fixture("tiktok_user_videos_crawl4ai"),
            "treg.tiktok.video.comments": {"output": {"comments": []}},
        }
    )
    (video,) = search(TikTokSource(treg), SourceInput(username="medio_demo"))

    assert video.external_id == "7600000000000000002"
    assert video.author == "medio_demo"
    assert video.published_at == PUBLISHED
    assert video.plates == ["BBCD12"]
    assert video.media_urls == ["https://cdn.example/c2.jpg"]
    assert video.metadata["views"] == 9000
    assert video.metadata["likes"] == 300
    assert video.metadata["author_name"] == "Medio Demo"


def test_instagram_reels_anyapi_and_comments_tikhub() -> None:
    treg = FakeTreg(
        {
            "treg.instagram.search.reels": fixture("instagram_reels_anyapi"),
            "treg.instagram.post.comments": fixture("instagram_comments_tikhub"),
        }
    )
    reel, comment = search(InstagramSource(treg), SourceInput(query="turbazo providencia"))

    assert reel.category == "reel"
    assert reel.external_id == "4000000000000000001"
    assert reel.author == "cuenta_demo"
    assert reel.published_at == PUBLISHED
    assert reel.plates == ["GXKT21"]
    assert reel.media_urls == ["https://cdn.example/r.mp4", "https://cdn.example/t.jpg"]
    assert reel.metadata["likes"] == 458
    assert reel.metadata["comments"] == 127
    assert reel.metadata["views"] == 17212

    assert comment.author == "vecina_demo"
    assert comment.published_at == PUBLISHED
    assert comment.metadata["likes"] == 2
    assert comment.metadata["parent_id"] == "4000000000000000001"


def test_instagram_hashtag_scrapecreators() -> None:
    treg = FakeTreg(
        {
            "treg.instagram.hashtag.posts": fixture("instagram_hashtag_scrapecreators"),
            "treg.instagram.post.comments": {"output": {"comments": []}},
        }
    )
    (post,) = search(InstagramSource(treg), SourceInput(query="#portonazo"))

    assert post.category == "post"
    assert post.author == "medio_demo"
    assert post.published_at == PUBLISHED
    assert post.url == "https://www.instagram.com/p/DgDemo2/"
    assert post.media_urls == ["https://cdn.example/p.jpg"]
    # `comments` es la lista de comentarios aquí; el conteo sale de comment_count
    assert post.metadata["comments"] == 1


def test_instagram_user_posts_crawl4ai() -> None:
    treg = FakeTreg(
        {
            "treg.instagram.user.posts": fixture("instagram_user_posts_crawl4ai"),
            "treg.instagram.post.comments": {"output": {"comments": []}},
        }
    )
    (post,) = search(InstagramSource(treg), SourceInput(username="medio_demo"))

    assert post.author == "medio_demo"  # owner llega como texto
    assert post.content == ""  # caption null
    assert post.category == "post"
    assert post.external_id == "DgDemo3"
    assert post.media_urls == ["https://cdn.example/u.jpg"]
    assert post.metadata["likes"] == 21


def test_facebook_search_justoneapi() -> None:
    treg = FakeTreg({SEARCH_TOOL: fixture("facebook_search_justoneapi")})
    (post,) = search(FacebookSource(treg), SourceInput(query="robo", commune="Ñuñoa"))

    assert post.external_id == "700000000000001"
    assert post.author == "Junta de Vecinos Demo"
    assert post.published_at == PUBLISHED
    assert post.phones == ["+56912345678"]
    assert post.media_urls == ["https://cdn.example/f.jpg"]
    assert post.metadata["reactions"] == 8
    assert post.metadata["comments"] == 1


def test_facebook_user_posts_crawl4ai() -> None:
    treg = FakeTreg({"treg.facebook.user.posts": fixture("facebook_user_posts_crawl4ai")})
    (post,) = search(FacebookSource(treg), SourceInput(username="muni.demo"))

    assert post.author == "Municipalidad Demo"
    assert post.published_at == PUBLISHED
    assert post.content == "Corte de tránsito en Av. Grecia"
    assert post.metadata["reactions"] == 10
    assert post.metadata["comments"] == 1
    assert post.metadata["shares"] == 1
