"""Alertas de la CMF sobre entidades no supervisadas."""

import re
from urllib.parse import urljoin

from app.sources.base import SourceOutput
from app.sources.common import WebSource, clean_text, now, parse_datetime

URL = "https://www.cmfchile.cl/portal/principal/623/w4-propertyvalue-48784.html"


class CmfSource(WebSource):
    async def _fetch(self) -> list[SourceOutput]:
        page = await self._get(URL)
        items = []
        for row_id, row in re.findall(r'(?s)<tr class="[^"]*aid-(\d+)[^"]*">(.*?)</tr>', page):
            cells = dict(re.findall(r'(?s)<td data-label="([^"]+)"[^>]*>(.*?)</td>', row))
            date = re.search(r'<time datetime="([^"]+)"', cells.get("Fecha", ""))
            # La celda trae un span oculto con el nombre; se descarta de la URL
            site = clean_text(
                re.sub(r'(?s)<span class="d-none.*?</span>', "", cells.get("URL Entidad", ""))
            )
            name = clean_text(cells.get("Nombre entidad", ""))
            if not name:
                continue
            kind = clean_text(cells.get("Tipo", ""))
            link = re.search(r'href="([^"]+)"', cells.get("Comunicados", ""))
            items.append(
                SourceOutput(
                    source="cmf",
                    title=f"Alerta CMF: {name}",
                    content=" | ".join(part for part in (name, kind, site) if part),
                    retrieved_at=now(),
                    external_id=row_id,
                    url=urljoin(URL, link[1]) if link else URL,
                    category=kind or None,
                    published_at=parse_datetime(date[1]) if date else None,
                    names=[name],
                    metadata={"entity_url": site} if site else {},
                )
            )
        items.sort(key=lambda item: item.published_at.timestamp() if item.published_at else 0)
        return self._require(items[::-1])
