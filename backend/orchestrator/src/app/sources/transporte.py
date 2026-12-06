"""Noticias de Transporte Informa RM (cortes, desvíos e incidentes)."""

import asyncio
import re
from datetime import datetime

from app.core.domain_errors import ExternalServiceError
from app.sources.base import SourceOutput
from app.sources.common import CHILE, WebSource, clean_text, now

URL = "https://www.transporteinforma.cl/noticias/"
MONTHS = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
]


def _date(text: str) -> datetime | None:
    found = re.fullmatch(r"(\d{1,2}) de (\w+) de (\d{4})", text.strip().casefold())
    if not found or found[2] not in MONTHS:
        return None
    return datetime(int(found[3]), MONTHS.index(found[2]) + 1, int(found[1]), tzinfo=CHILE)


def _events(article: str) -> list[dict[str, str]]:
    """Filas de las tablas de cortes: cada una es un evento con fecha y comuna."""
    events = []
    for table in re.findall(r"(?s)<table[^>]*>(.*?)</table>", article):
        rows = [
            [clean_text(cell) for cell in re.findall(r"(?s)<t[dh][^>]*>(.*?)</t[dh]>", row)]
            for row in re.findall(r"(?s)<tr[^>]*>(.*?)</tr>", table)
        ]
        if not rows or "COMUNA" not in (header := [cell.upper() for cell in rows[0]]):
            continue
        # Las filas con celdas combinadas no calzan con el encabezado y se omiten
        events += [dict(zip(header, row)) for row in rows[1:] if len(row) == len(header)]
    return events


# Palabras que van en minúscula en nombres de comunas ("San José de Maipo")
LOWER_WORDS = {"de", "del", "la", "las", "los", "y"}


def _commune(text: str) -> str | None:
    """'HUECHURABA' -> 'Huechuraba'; las tablas mezclan mayúsculas y minúsculas."""
    words = [
        word.lower() if index and word.lower() in LOWER_WORDS else word.capitalize()
        for index, word in enumerate(text.split())
    ]
    return " ".join(words) or None


def _event_date(text: str) -> datetime | None:
    found = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", text.strip())
    if not found:
        return None
    try:
        return datetime(int(found[3]), int(found[2]), int(found[1]), tzinfo=CHILE)
    except ValueError:
        return None


class TransporteSource(WebSource):
    async def _fetch(self) -> list[SourceOutput]:
        page = await self._get(URL)
        news = []
        for card in page.split('class="card card--new"')[1:]:
            link = re.search(r'<h4>\s*<a href="([^"]+)">(.*?)</a>\s*</h4>', card, re.DOTALL)
            if not link:
                continue
            date = re.search(r'<p class="date">([^<]+)</p>', card)
            # El resumen va entre el título y el botón "Leer noticia"
            summary = card[link.end() :].split('<a href="', 1)[0]
            news.append(
                SourceOutput(
                    source="transporte_informa",
                    title=clean_text(link[2]),
                    content=clean_text(summary),
                    retrieved_at=now(),
                    external_id=link[1].rstrip("/").rsplit("/", 1)[-1],
                    url=link[1],
                    category="transito",
                    published_at=_date(date[1]) if date else None,
                )
            )
        expanded = await asyncio.gather(*(self._expand(item) for item in self._require(news)))
        return [item for group in expanded for item in group]

    async def _expand(self, item: SourceOutput) -> list[SourceOutput]:
        """Texto completo de la noticia y un registro por evento de sus tablas."""
        try:
            page = await self._get(item.url, retry=False)
        except ExternalServiceError:
            return [item.model_copy(update={"metadata": {"summary_only": True}})]
        article = page.partition("section section--single")[2].partition("</section>")[0]
        body = article.partition('class="social"')[2].partition("</ul>")[2]
        if not clean_text(body):
            return [item.model_copy(update={"metadata": {"summary_only": True}})]
        full = item.model_copy(update={"content": clean_text(body)})
        events = [
            item.model_copy(
                update={
                    "external_id": f"{item.external_id}#{number}",
                    "title": event.get("ACTIVIDAD") or item.title,
                    "content": " | ".join(f"{key}: {value}" for key, value in event.items()),
                    "occurred_at": _event_date(event.get("FECHA", "")),
                    "commune": _commune(event.get("COMUNA", "")),
                    "address": event.get("LUGAR EVENTO") or None,
                }
            )
            for number, event in enumerate(_events(body), 1)
        ]
        return [full, *events]
