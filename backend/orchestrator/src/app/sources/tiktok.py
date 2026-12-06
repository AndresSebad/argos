"""Fuente TikTok vía treg: búsqueda por palabra clave, videos de una cuenta y comentarios."""

import asyncio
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
    strip_query,
    title_from,
    to_datetime,
    to_float,
)
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.utils.time import utc_now

SOURCE = "tiktok"


class TikTokSource(DataSource):
    def __init__(self, treg: TregClient, *, comments_for_top: int = 3) -> None:
        """comments_for_top: de cuántos videos (los primeros) se traen comentarios."""
        self._treg = treg
        self._comments_for_top = comments_for_top

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        videos: list[SourceOutput] = []
        if data.username:
            videos += await self._user_videos(data.username, data.limit)
        if text := keyword(data):
            response = await self._treg.call(
                "treg.tiktok.search.videos", body={"q": text, "limit": data.limit}
            )
            videos += [self._video(row, response) for row in find_list(response, "videos")]

        videos = [video for video in dedupe(videos) if in_range(video, data)][: data.limit]
        comments = await asyncio.gather(
            *(self._comments(video) for video in videos[: self._comments_for_top])
        )
        return videos + [comment for group in comments for comment in group]

    async def _user_videos(self, username: str, limit: int) -> list[SourceOutput]:
        profile = await self._treg.call(
            "treg.tiktok.user.profile", body={"username": username.lstrip("@")}
        )
        sec_uid = pick(
            profile,
            "output.sec_uid",
            "output.secUid",
            "output.user.sec_uid",
            "output.user.secUid",
            "output.userInfo.user.secUid",
        )
        if not sec_uid:
            return []
        response = await self._treg.call(
            "treg.tiktok.user.videos", body={"sec_uid": sec_uid, "limit": limit}
        )
        return [self._video(row, response) for row in find_list(response, "videos")]

    def _video(self, row: dict[str, Any], response: dict[str, Any]) -> SourceOutput:
        # tikhub envuelve cada resultado de búsqueda en {"aweme_info": {...}}
        row = row["aweme_info"] if isinstance(row.get("aweme_info"), dict) else row
        video_id = str(pick(row, "aweme_id", "post_id", "id", "video_id", "item_id") or "")
        author = pick_str(
            row, "author.unique_id", "author.uniqueId", "author.username", "unique_id"
        )
        text = pick_str(row, "desc", "description", "title", "text") or ""
        url = (
            f"https://www.tiktok.com/@{author}/video/{video_id}"
            if author and video_id
            else strip_query(pick_str(row, "url", "share_url", "web_url"))
        )
        media = [
            pick(row, "video.play_addr.url_list.0", "video.playAddr", "play_url", "download_url"),
            pick(
                row,
                "video.cover.url_list.0",
                "video.origin_cover.url_list.0",
                "video.cover",
                "cover",
            ),
        ]
        stats = pick(row, "statistics", "stats") or {}
        return SourceOutput(
            source=SOURCE,
            title=title_from(
                text, f"Video de TikTok de @{author}" if author else "Video de TikTok"
            ),
            content=text,
            retrieved_at=utc_now(),
            external_id=video_id or None,
            url=url,
            author=author,
            category="video",
            published_at=to_datetime(pick(row, "create_time", "createTime", "created_at")),
            address=pick(row, "poi_info.poi_name", "poi.name", "poi_name", "location_name"),
            latitude=to_float(pick(row, "poi_info.poi_latitude", "poi.latitude")),
            longitude=to_float(pick(row, "poi_info.poi_longitude", "poi.longitude")),
            media_urls=[link for link in media if isinstance(link, str)],
            **entities(text, author),
            metadata={
                "views": pick_int(stats, "play_count", "playCount", "plays"),
                "likes": pick_int(stats, "digg_count", "diggCount", "likes"),
                "comments": pick_int(stats, "comment_count", "commentCount", "comments"),
                "shares": pick_int(stats, "share_count", "shareCount", "shares"),
                "author_name": pick_str(row, "author.nickname", "author.name"),
                "served_by": response.get("_served_by"),
            },
        )

    async def _comments(self, video: SourceOutput) -> list[SourceOutput]:
        if not video.external_id:
            return []
        try:
            response = await self._treg.call(
                "treg.tiktok.video.comments", body={"video_id": video.external_id, "limit": 20}
            )
        except ExternalServiceError as exc:
            # Sin comentarios no se pierde el video: se registra y se sigue
            logger.warning("Comentarios de TikTok %s: %s", video.external_id, exc)
            return []
        comments = []
        for row in find_list(response, "comments"):
            text = pick_str(row, "text", "comment", "content") or ""
            author = pick_str(
                row,
                "user.unique_id",
                "user.uniqueId",
                "user.username",
                "author.username",
                "username",
            )
            comments.append(
                SourceOutput(
                    source=SOURCE,
                    title=title_from(text, "Comentario en TikTok"),
                    content=text,
                    retrieved_at=utc_now(),
                    external_id=str(pick(row, "cid", "id", "comment_id") or "") or None,
                    url=video.url,
                    author=author,
                    category="comentario",
                    published_at=to_datetime(pick(row, "create_time", "createTime", "created_at")),
                    **entities(text, author),
                    metadata={
                        "parent_id": video.external_id,
                        "likes": pick_int(row, "digg_count", "diggCount", "likes"),
                        "served_by": response.get("_served_by"),
                    },
                )
            )
        return comments
