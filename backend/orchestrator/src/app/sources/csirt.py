"""Alertas de ANCI / CSIRT (phishing, suplantación, vulnerabilidades)."""

import asyncio
import html
import re
from datetime import UTC, datetime

from app.core.domain_errors import ExternalServiceError
from app.sources.base import SourceOutput
from app.sources.common import WebSource, clean_text, now, parse_datetime

SITEMAP = "https://csirt.gob.cl/sitemap.xml"
# Cada alerta es una petición; el Python Worker limita las subpeticiones
MAX_ALERTS = 20


def _meta(page: str, name: str) -> str:
    found = re.search(rf'<meta (?:property|name)="{name}" content="([^"]*)"', page)
    return html.unescape(found[1]) if found else ""


def _indicators(body: str) -> list[dict[str, str]]:
    """Indicadores de compromiso (IP, URL, hash) de las tablas de la alerta."""
    found = []
    for row in re.findall(r"(?s)<tr[^>]*>(.*?)</tr>", body):
        cells = re.findall(r"(?s)<td[^>]*>(.*?)</td>", row)
        if len(cells) >= 2:
            found.append({"type": clean_text(cells[0]), "value": clean_text(cells[1])})
    return found


class CsirtSource(WebSource):
    async def _fetch(self) -> list[SourceOutput]:
        entries = re.findall(
            r"(?s)<loc>\s*https?://csirt\.gob\.cl/alertas/([^</]+)/\s*</loc>\s*"
            r"<lastmod>\s*([^<]+?)\s*</lastmod>",
            await self._get(SITEMAP),
        )
        oldest = datetime.min.replace(tzinfo=UTC)
        entries.sort(key=lambda entry: parse_datetime(entry[1]) or oldest, reverse=True)
        results = await asyncio.gather(
            *(self._alert(slug) for slug, _ in entries[:MAX_ALERTS]), return_exceptions=True
        )
        # Una alerta caída no bota las demás
        items = [item for item in results if isinstance(item, SourceOutput)]
        if entries and not items:
            raise ExternalServiceError("CSIRT: no se pudo leer ninguna alerta")
        items.sort(key=lambda item: item.published_at.timestamp() if item.published_at else 0)
        return self._require(items[::-1])

    async def _alert(self, slug: str) -> SourceOutput:
        url = f"https://csirt.gob.cl/alertas/{slug}/"
        page = await self._get(url, retry=False)
        title = re.search(r"(?s)<h1[^>]*>(.*?)</h1>", page)
        if not title:
            raise ExternalServiceError(f"CSIRT: alerta sin título en {url}")
        published = _meta(page, "article:published_time")
        # Cuerpo completo, incluidos los indicadores de compromiso
        body = (
            page[title.end() :].split("<footer", 1)[0].replace("<span class='zerowidth", "<i x='")
        )
        body = re.sub(r"(?s)<i x='[^>]*>\s*</span>\s*", "", body)
        image = _meta(page, "og:image")
        return SourceOutput(
            source="csirt",
            title=clean_text(title[1]),
            content=clean_text(body),
            retrieved_at=now(),
            external_id=slug,
            url=url,
            category="ciberseguridad",
            published_at=parse_datetime(published),
            media_urls=[image] if image else [],
            metadata={"keywords": _meta(page, "keywords"), "indicators": _indicators(body)},
        )
