"""Noticias de prensa nacional (RSS públicos): La Tercera, ADN Radio, Cooperativa, La Cuarta,
Publimetro y La Nación.

Trae lo último de cada medio; el filtro por comuna y delito lo hace quien consulta
(`SourceInput` o el matcher de ingest). Un medio caído no detiene a los demás.
"""

import asyncio
import re
from email.utils import parsedate_to_datetime
from xml.etree import ElementTree

from app.core.domain_errors import ExternalServiceError
from app.sources.base import SourceOutput
from app.sources.common import WebSource, clean_text, now, parse_datetime

FEEDS = {
    "La Tercera": "https://www.latercera.com/arc/outboundfeeds/rss/?outputType=xml",
    "ADN Radio": "https://www.adnradio.cl/arc/outboundfeeds/rss/",
    "Cooperativa": "https://www.cooperativa.cl/noticias/site/tax/port/all/rss_3___1.xml",
    # La Cuarta publica ~100 notas por feed, muchas policiales de la RM
    "La Cuarta": "https://www.lacuarta.com/arc/outboundfeeds/rss/?outputType=xml",
    "Publimetro": "https://www.publimetro.cl/arc/outboundfeeds/rss/?outputType=xml",
    "La Nación": "https://www.lanacion.cl/feed/",
}


def _date(value: str | None):
    """RSS usa RFC 2822 ("Sun, 06 Dec 2026 03:01:00 +0000"); si no, se intenta ISO."""
    if not value:
        return None
    try:
        return parsedate_to_datetime(value.strip())
    except (TypeError, ValueError):
        return parse_datetime(value)


class PrensaSource(WebSource):
    async def _fetch(self) -> list[SourceOutput]:
        pages = await asyncio.gather(
            *(self._get(url) for url in FEEDS.values()), return_exceptions=True
        )
        if all(isinstance(page, BaseException) for page in pages):
            raise ExternalServiceError("Prensa: no respondió ningún medio")
        items: list[SourceOutput] = []
        for medio, page in zip(FEEDS, pages, strict=True):
            if isinstance(page, BaseException):
                continue
            try:
                root = ElementTree.fromstring(page.strip())
            except ElementTree.ParseError:
                continue
            for node in root.iter("item"):
                link = (node.findtext("link") or "").strip()
                title = clean_text(node.findtext("title") or "")
                if not link or not title:
                    continue
                items.append(
                    SourceOutput(
                        source="prensa",
                        title=title,
                        content=clean_text(node.findtext("description") or "") or title,
                        retrieved_at=now(),
                        external_id=(node.findtext("guid") or link).strip(),
                        url=link,
                        category="noticia",
                        published_at=_date(node.findtext("pubDate")),
                        metadata={
                            "medio": medio,
                            "keywords": " ".join(
                                clean_text(c.text or "") for c in node.findall("category")
                            ),
                        },
                        media_urls=re.findall(
                            r'url="([^"]+)"', ElementTree.tostring(node, encoding="unicode")
                        )[:3],
                    )
                )
        return self._require(items)
