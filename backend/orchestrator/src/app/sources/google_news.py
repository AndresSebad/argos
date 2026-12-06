"""Google News (RSS de búsqueda): prensa nacional y local filtrada por comuna y palabras clave.

Es la única fuente de prensa con buscador y gratis: cubre medios que no publican RSS propio
(BioBioChile, 24horas, T13, Chicureo Hoy, diarios comunales). Devuelve hasta 100 notas por
consulta y solo trae titular, medio y fecha (no el cuerpo de la nota).

Solo busca por `query` y `commune`: no consulta RUT, nombres, patentes ni teléfonos para no
armar perfiles de personas (Ley 21.719).
"""

import math
from datetime import UTC, datetime
from urllib.parse import quote, urlparse
from xml.etree import ElementTree

from app.core.domain_errors import ExternalServiceError
from app.sources.base import SourceInput, SourceOutput
from app.sources.common import WebSource, _aware, clean_text, now
from app.sources.entities import enrich
from app.sources.prensa import _date

URL = "https://news.google.com/rss/search?q={q}&hl=es-419&gl=CL&ceid=CL:es-419"
# Google cuela medios de México, Honduras o España aunque se pida Chile (`gl=CL`): solo se
# aceptan dominios .cl y estos medios chilenos con dominio .com
CHILEAN_COM = {
    "latercera.com",
    "lacuarta.com",
    "cnnchile.com",
    "elciudadano.com",
    "epicentrochile.com",
    "puentealtoaldia.com",
    "radiopolar.com",
    "chile.as.com",
    "elmostrador.com",
    "emol.com",
}
# Google no acepta ventanas más largas en `when:`; más atrás de esto no busca
MAX_DAYS = 30


def _window(since: datetime | None) -> str:
    """`when:12h` o `when:7d` según cuánto hay que mirar hacia atrás."""
    if since is None:
        return f"when:{MAX_DAYS}d"
    hours = max(1, math.ceil((now() - _aware(since)).total_seconds() / 3600))
    return f"when:{hours}h" if hours <= 48 else f"when:{min(MAX_DAYS, math.ceil(hours / 24))}d"


def build_query(data: SourceInput) -> str | None:
    """`when:30d "Vitacura" (balacera OR asalto ...)`.

    La ventana va primero: Google corta las consultas largas (más de ~12 términos) por el final
    y, si `when:` queda fuera, devuelve notas de hace años ordenadas por relevancia.
    """
    terms = [_window(data.since)]
    if data.commune:
        terms.append(f'"{data.commune}"')
    if data.query:
        terms.append(data.query)
    if len(terms) == 1:
        return None
    return " ".join(terms)


def is_chilean(outlet_url: str) -> bool:
    host = (urlparse(outlet_url).hostname or "").removeprefix("www.")
    return host.endswith(".cl") or host in CHILEAN_COM


def _strip_outlet(title: str, outlet: str) -> str:
    """'Detienen a sujeto en Vitacura - Chicureo Hoy' -> 'Detienen a sujeto en Vitacura'."""
    if outlet and title.endswith(f" - {outlet}"):
        return title[: -len(outlet) - 3].strip()
    return title


class GoogleNewsSource(WebSource):
    async def search(self, data: SourceInput) -> list[SourceOutput]:
        query = build_query(data)
        if query is None:
            return []
        try:
            items = self._parse(await self._get(URL.format(q=quote(query))))
        except ExternalServiceError:
            raise
        except Exception as exc:
            raise ExternalServiceError("GoogleNewsSource: respuesta inesperada") from exc
        since = _aware(data.since) if data.since else None
        until = _aware(data.until) if data.until else None
        kept = []
        for item in items:
            date = item.published_at
            if date and ((since and date < since) or (until and date > until)):
                continue
            if not is_chilean(item.metadata.get("medio_url", "")):
                continue
            if data.commune:
                item.metadata["query_commune"] = data.commune
            kept.append(enrich(item))
        return kept[: max(data.limit, 0)]

    async def _fetch(self) -> list[SourceOutput]:  # pragma: no cover - usa search()
        raise NotImplementedError

    def _parse(self, page: str) -> list[SourceOutput]:
        try:
            root = ElementTree.fromstring(page.strip())
        except ElementTree.ParseError as exc:
            raise ExternalServiceError("Google News: RSS inválido") from exc
        if root.find("channel") is None:
            raise ExternalServiceError("Google News: no se reconoció el formato")
        items = []
        for node in root.iter("item"):
            link = (node.findtext("link") or "").strip()
            outlet_node = node.find("source")
            outlet = clean_text(outlet_node.text or "") if outlet_node is not None else ""
            title = _strip_outlet(clean_text(node.findtext("title") or ""), outlet)
            if not link or not title:
                continue
            published = _date(node.findtext("pubDate"))
            items.append(
                SourceOutput(
                    source="google_news",
                    title=title,
                    content=title,
                    retrieved_at=now(),
                    external_id=(node.findtext("guid") or link).strip(),
                    url=link,
                    category="noticia",
                    published_at=published.astimezone(UTC) if published else None,
                    metadata={
                        "medio": outlet,
                        "medio_url": outlet_node.get("url", "") if outlet_node is not None else "",
                    },
                )
            )
        return items
