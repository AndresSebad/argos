"""Fuente Facebook vía treg: posts públicos por palabra clave (con rango de fechas en el
proveedor) y posts de una página o perfil."""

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

SOURCE = "facebook"
# Directo a Just One API: es el único buscador por palabra clave en treg (~USD 0,03/llamada)
SEARCH_TOOL = "justoneapi.x.facebook-search-post-v1"


class FacebookSource(DataSource):
    def __init__(self, treg: TregClient) -> None:
        self._treg = treg

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        posts: list[SourceOutput] = []
        if data.username:
            page = data.username.lstrip("@")
            url = page if page.startswith("http") else f"https://www.facebook.com/{page}"
            response = await self._treg.call("treg.facebook.user.posts", body={"url": url})
            posts += [self._post(row, response) for row in find_list(response, "posts")]
        if text := keyword(data):
            response = await self._treg.call(
                SEARCH_TOOL,
                method="GET",
                params={
                    "keyword": text,
                    "startDate": data.since.strftime("%Y-%m-%d") if data.since else None,
                    "endDate": data.until.strftime("%Y-%m-%d") if data.until else None,
                },
            )
            posts += [
                self._post(row, response)
                for row in find_list(response, "posts", "items", "results", "list")
            ]
        return [post for post in dedupe(posts) if in_range(post, data)][: data.limit]

    def _post(self, row: dict[str, Any], response: dict[str, Any]) -> SourceOutput:
        text = pick_str(row, "message", "text", "content", "post_text", "description") or ""
        author = pick_str(
            row, "author.name", "user.name", "author_name", "page_name", "owner.name", "name"
        )
        media = list(pick(row, "images", "image_urls", "media_urls") or [])
        # Just One API entrega la imagen como {"uri": ...}; otros, como texto
        media.append(pick_str(row, "image.uri", "image", "full_picture", "video_url", "thumbnail"))
        return SourceOutput(
            source=SOURCE,
            title=title_from(text, f"Post de Facebook de {author}" if author else "Post"),
            content=text,
            retrieved_at=utc_now(),
            external_id=str(pick(row, "post_id", "id", "postId") or "") or None,
            url=pick_str(row, "url", "post_url", "permalink_url", "link"),
            author=author,
            category="post",
            published_at=to_datetime(
                pick(
                    row,
                    "creation_time",
                    "created_time",
                    "timestamp",
                    "publish_time",
                    "posted",
                    "time",
                )
            ),
            media_urls=[link for link in media if isinstance(link, str)],
            **entities(text),
            metadata={
                "reactions": pick_int(
                    row, "reactions_count", "reactions.total", "reactions", "likes"
                ),
                "comments": pick_int(row, "comments_count", "comments.total", "comments"),
                "shares": pick_int(row, "reshare_count", "shares_count", "shares"),
                "served_by": response.get("_served_by"),
            },
        )
