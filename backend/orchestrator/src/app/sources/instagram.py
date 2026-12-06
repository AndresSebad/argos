"""Fuente Instagram vía treg: reels por palabra clave, posts por hashtag, posts de una
cuenta y comentarios. `InstagramPlaceSource` busca posts etiquetados en un lugar."""

import asyncio
import re
import unicodedata
from datetime import UTC, datetime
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
    pick_int,
    pick_str,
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
        code = pick_str(row, "code", "shortcode")
        # `owner` es un objeto en unos proveedores y el nombre de usuario en otros
        author = pick_str(
            row, "user.username", "owner.username", "username", "owner", "author"
        )
        text = (
            pick_str(
                row, "caption.text", "edge_media_to_caption.edges.0.node.text", "caption", "text"
            )
            or ""
        )
        video_url = pick_str(row, "video_url", "videoUrl", "video_versions.0.url")
        is_video = bool(
            video_url
            or pick(row, "is_video", "video_versions")
            or pick(row, "kind", "productType", "product_type") in ("video", "clips", "reel")
        )
        url = pick_str(row, "permalink", "url", "link") or (
            f"https://www.instagram.com/{'reel' if is_video else 'p'}/{code}/" if code else None
        )
        media = [
            video_url,
            pick_str(
                row,
                "display_url",
                "image_versions2.candidates.0.url",
                "thumbnail_url",
                "thumbnail_src",
                "thumbnail",
                "image",
            ),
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
            published_at=to_datetime(
                pick(row, "taken_at", "taken_at_timestamp", "createdUtc", "timestamp")
            ),
            address=pick_str(row, "location.name", "location.address", "locationName"),
            latitude=to_float(pick(row, "location.lat", "locationLat", "lat")),
            longitude=to_float(pick(row, "location.lng", "locationLng", "lng")),
            media_urls=[link for link in media if isinstance(link, str)],
            **entities(text, author),
            metadata={
                "shortcode": code,
                "likes": pick_int(row, "like_count", "edge_liked_by.count", "likes"),
                "comments": pick_int(
                    row, "comment_count", "edge_media_to_comment.count", "comments"
                ),
                "views": pick_int(row, "play_count", "video_view_count", "view_count", "views"),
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


# Solo un proveedor (anyapi) ofrece estas dos herramientas en treg; no hay ruta alternativa
LOCATIONS_TOOL = "anyapi.instagram.search_locations"
LOCATION_POSTS_TOOL = "anyapi.instagram.location_posts"


class InstagramPlaceSource(DataSource):
    """Posts públicos etiquetados en un lugar, del más reciente al más antiguo.

    `query` es el lugar ("Plaza Ñuñoa", "Av. Grecia") y `commune` ayuda a elegir entre
    lugares con el mismo nombre. Es la única búsqueda en redes por ubicación real: cada
    post trae las coordenadas del lugar etiquetado.
    """

    def __init__(self, treg: TregClient, *, max_places: int = 3) -> None:
        """max_places: en cuántos de los lugares encontrados se buscan posts."""
        self._treg = treg
        self._max_places = max_places
        self._mapper = InstagramSource(treg)

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        text = keyword(data)
        if not text:
            return []
        found = await self._treg.call(LOCATIONS_TOOL, body={"query": text})
        places = _rank_places(find_list(found, "locations", "places"), data.query, data.commune)
        places = [place for place in places if pick(place, "id", "pk")][: self._max_places]

        responses = await asyncio.gather(
            *(
                self._treg.call(
                    LOCATION_POSTS_TOOL,
                    body={"locationId": str(pick(place, "id", "pk")), "sort": "recent"},
                )
                for place in places
            )
        )
        posts = []
        for place, response in zip(places, responses, strict=True):
            for row in find_list(response, "posts", "items"):
                post = self._mapper._post(row, response)
                # Si el post no trae el lugar, se completa con el lugar buscado
                post.address = post.address or pick_str(place, "name")
                post.latitude = post.latitude or to_float(pick(place, "latitude", "lat"))
                post.longitude = post.longitude or to_float(pick(place, "longitude", "lng"))
                post.metadata["location_id"] = str(pick(place, "id", "pk"))
                posts.append(post)

        posts = [post for post in dedupe(posts) if in_range(post, data)]
        posts.sort(key=lambda post: post.published_at or _OLDEST, reverse=True)
        return posts[: data.limit]


_OLDEST = datetime.min.replace(tzinfo=UTC)


def _plain(text: str) -> str:
    """Minúsculas y sin tildes, para comparar "Ñuñoa" con "nunoa"."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def _rank_places(
    places: list[dict[str, Any]], query: str | None, commune: str | None
) -> list[dict[str, Any]]:
    """Deja los lugares de la comuna (si ninguno la menciona, todos) y pone primero los
    que se llaman como lo buscado: "Plaza Ñuñoa" antes que la comuna "Ñuñoa, RM"."""
    if commune:
        target = _plain(commune)
        in_commune = [
            place
            for place in places
            if target
            in _plain(" ".join(str(pick(place, key) or "") for key in ("name", "address", "city")))
        ]
        places = in_commune or places
    if query:
        wanted = _plain(query)
        # sort es estable: entre iguales se respeta el orden del proveedor
        places = sorted(places, key=lambda place: wanted not in _plain(str(pick(place, "name"))))
    return places
