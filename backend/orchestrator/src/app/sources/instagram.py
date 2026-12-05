"""Fuente Instagram vía treg: reels por palabra clave, posts por hashtag, posts de una
cuenta y comentarios."""

import asyncio
import re
from typing import Any

from app.clients.treg_client import TregClient
from app.core.domain_errors import ExternalServiceError
from app.core.logger import logger
from app.sources._social import (
    dedupe,
    entities,
    find_list,
    in_range,
    keyword,
    pick,
    title_from,
    to_datetime,
    to_float,
)
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.utils.time import utc_now

SOURCE = "instagram"
_HASHTAG = re.compile(r"#(\w+)")


class InstagramSource(DataSource):
    def __init__(self, treg: TregClient, *, comments_for_top: int = 3) -> None:
        self._treg = treg
        self._comments_for_top = comments_for_top

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        calls: list[tuple[str, dict[str, Any], str]] = []
        if data.username:
            calls.append(
                ("treg.instagram.user.posts", {"username": data.username.lstrip("@")}, "posts")
            )
        if text := keyword(data):
            # "#portonazo ñuñoa": cada hashtag por su lado y el resto como búsqueda de reels
            for tag in _HASHTAG.findall(text):
                calls.append(("treg.instagram.hashtag.posts", {"hashtag": tag}, "posts"))
            plain = _HASHTAG.sub("", text).strip()
            if plain:
                calls.append(("treg.instagram.search.reels", {"q": plain}, "reels"))

        responses = await asyncio.gather(
            *(self._treg.call(tool, body=body) for tool, body, _ in calls)
        )
        posts = [
            self._post(row, response)
            for (_, _, key), response in zip(calls, responses, strict=True)
            for row in find_list(response, key, "items", "posts")
        ]
        posts = [post for post in dedupe(posts) if in_range(post, data)][: data.limit]
        comments = await asyncio.gather(
            *(self._comments(post) for post in posts[: self._comments_for_top])
        )
        return posts + [comment for group in comments for comment in group]

    def _post(self, row: dict[str, Any], response: dict[str, Any]) -> SourceOutput:
        row = row.get("media", row) if isinstance(row.get("media"), dict) else row
        code = pick(row, "code", "shortcode")
        author = pick(row, "user.username", "owner.username", "username")
        text = (
            pick(row, "caption.text", "edge_media_to_caption.edges.0.node.text", "text")
            or (row.get("caption") if isinstance(row.get("caption"), str) else "")
            or ""
        )
        is_video = bool(pick(row, "video_url", "is_video", "video_versions"))
        url = pick(row, "permalink", "url", "link") or (
            f"https://www.instagram.com/{'reel' if is_video else 'p'}/{code}/" if code else None
        )
        media = [
            pick(row, "video_url", "video_versions.0.url"),
            pick(row, "display_url", "image_versions2.candidates.0.url", "thumbnail_url"),
        ]
        return SourceOutput(
            source=SOURCE,
            title=title_from(text, f"Post de Instagram de @{author}" if author else "Post"),
            content=text,
            retrieved_at=utc_now(),
            external_id=str(pick(row, "id", "pk", "media_id") or code or "") or None,
            url=url,
            author=author,
            category="reel" if is_video else "post",
            published_at=to_datetime(pick(row, "taken_at", "taken_at_timestamp", "timestamp")),
            address=pick(row, "location.name", "location.address"),
            latitude=to_float(pick(row, "location.lat", "lat")),
            longitude=to_float(pick(row, "location.lng", "lng")),
            media_urls=[link for link in media if isinstance(link, str)],
            **entities(text, author),
            metadata={
                "shortcode": code,
                "likes": pick(row, "like_count", "edge_liked_by.count"),
                "comments": pick(row, "comment_count", "edge_media_to_comment.count"),
                "views": pick(row, "play_count", "video_view_count", "view_count"),
                "served_by": response.get("_served_by"),
            },
        )

    async def _comments(self, post: SourceOutput) -> list[SourceOutput]:
        shortcode = post.metadata.get("shortcode")
        if not shortcode:
            return []
        try:
            response = await self._treg.call(
                "treg.instagram.post.comments", body={"shortcode": shortcode}
            )
        except ExternalServiceError as exc:
            logger.warning("Comentarios de Instagram %s: %s", shortcode, exc)
            return []
        comments = []
        for row in find_list(response, "comments"):
            text = pick(row, "text", "node.text") or ""
            author = pick(row, "user.username", "owner.username", "node.owner.username")
            comments.append(
                SourceOutput(
                    source=SOURCE,
                    title=title_from(text, "Comentario en Instagram"),
                    content=text,
                    retrieved_at=utc_now(),
                    external_id=str(pick(row, "pk", "id", "node.id") or "") or None,
                    url=post.url,
                    author=author,
                    category="comentario",
                    published_at=to_datetime(pick(row, "created_at", "created_at_utc")),
                    **entities(text, author),
                    metadata={
                        "parent_id": post.external_id,
                        "likes": pick(row, "comment_like_count", "like_count"),
                        "served_by": response.get("_served_by"),
                    },
                )
            )
        return comments
