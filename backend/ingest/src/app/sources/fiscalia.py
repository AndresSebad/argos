"""Noticias de la Fiscalía de Chile (RSS)."""

import html
import re
from xml.etree import ElementTree

from app.core.domain_errors import ExternalServiceError
from app.sources.base import SourceOutput
from app.sources.common import WebSource, clean_text, now, parse_datetime

URL = "https://www.fiscaliadechile.cl/index.php/rss.xml"


class FiscaliaSource(WebSource):
    async def _fetch(self) -> list[SourceOutput]:
        try:
            root = ElementTree.fromstring((await self._get(URL)).strip())
        except ElementTree.ParseError as exc:
            raise ExternalServiceError("Fiscalía: RSS inválido") from exc
        items = []
        for node in root.iter("item"):
            link = node.findtext("link", "")
            body = html.unescape(node.findtext("description", ""))
            date = re.search(r'<time datetime="([^"]+)"', body)
            # El texto de la noticia viene después de la fecha de publicación
            content = body.split("</time>", 1)[-1]
            items.append(
                SourceOutput(
                    source="fiscalia",
                    title=clean_text(node.findtext("title", "")),
                    content=clean_text(content),
                    retrieved_at=now(),
                    external_id=link.rsplit("/", 1)[-1],
                    url=link,
                    category="noticia",
                    published_at=parse_datetime(date[1]) if date else None,
                    media_urls=re.findall(r'<img [^>]*src="([^"]+)"', body),
                )
            )
        return self._require(items)
