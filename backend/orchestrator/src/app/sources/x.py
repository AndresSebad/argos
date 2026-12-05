"""Fuente X (Twitter) vía treg: posts por palabra clave y posts de una cuenta.

En X suele aparecer lo más inmediato después de un hecho (testigos, cuentas de
emergencias, Carabineros). Las fechas se filtran aquí: los operadores `since:`/`until:`
solo los entiende uno de los proveedores detrás de treg.
"""

import asyncio
from typing import Any

from app.clients.treg_client import TregClient
from app.sources._social import (
    dedupe,
    entities,
    find_list,
    in_range,
    keyword,
    pick,
    pick_int,
    pick_str,
    title_from,
    to_datetime,
)
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.utils.time import utc_now

SOURCE = "x"
# Ruta al usuario en la respuesta GraphQL de X (algunos proveedores la devuelven tal cual)
_GQL_USER = "core.user_results.result.legacy"


class XSource(DataSource):
    def __init__(self, treg: TregClient) -> None:
        self._treg = treg

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        calls: list[tuple[str, dict[str, Any]]] = []
        if data.username:
            calls.append(("treg.x.user.posts", {"username": data.username.lstrip("@")}))
        if text := keyword(data):
            calls.append(("treg.x.search.posts", {"q": text}))

        responses = await asyncio.gather(
            *(self._treg.call(tool, body=body) for tool, body in calls)
        )
        posts = [
            self._post(row, response)
            for response in responses
            for row in find_list(response, "posts", "tweets", "results")
        ]
        return [post for post in dedupe(posts) if in_range(post, data)][: data.limit]

    def _post(self, row: dict[str, Any], response: dict[str, Any]) -> SourceOutput:
        row = row["tweet"] if isinstance(row.get("tweet"), dict) else row
        post_id = str(pick(row, "id_str", "rest_id", "tweet_id", "id") or "")
        author = pick_str(
            row,
            "authorUsername",
            "author.username",
            "author.screen_name",
            "user.screen_name",
            "username",
            f"{_GQL_USER}.screen_name",
        )
        text = pick_str(row, "text", "full_text", "legacy.full_text", "content") or ""
        url = pick_str(row, "url", "tweet_url") or (
            f"https://x.com/{author}/status/{post_id}" if author and post_id else None
        )
        media = pick(row, "media", "extended_entities.media", "legacy.extended_entities.media")
        media_urls = [
            link
            for item in (media if isinstance(media, list) else [])
            if (link := pick_str(item, "url", "media_url_https", "media_url"))
        ]
        is_reply = bool(pick(row, "isReply", "is_reply", "inReplyToId", "in_reply_to_status_id"))
        return SourceOutput(
            source=SOURCE,
            title=title_from(text, f"Post de X de @{author}" if author else "Post de X"),
            content=text,
            retrieved_at=utc_now(),
            external_id=post_id or None,
            url=url,
            author=author,
            category="respuesta" if is_reply else "post",
            published_at=to_datetime(
                pick(row, "createdUtc", "created_at", "legacy.created_at", "timestamp")
            ),
            media_urls=media_urls,
            **entities(text, author),
            metadata={
                "author_name": pick_str(
                    row, "authorName", "author.name", "user.name", f"{_GQL_USER}.name"
                ),
                "likes": pick_int(row, "likeCount", "favorite_count", "legacy.favorite_count"),
                "reposts": pick_int(row, "retweetCount", "retweet_count", "legacy.retweet_count"),
                "replies": pick_int(row, "replyCount", "reply_count", "legacy.reply_count"),
                "views": pick_int(row, "viewCount", "views.count", "view_count"),
                "conversation_id": pick_str(row, "conversationId", "conversation_id_str"),
                "served_by": response.get("_served_by"),
            },
        )
