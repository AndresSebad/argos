"""Contrato de los conectores, contra respuestas guardadas (sin red)."""

import asyncio
import re
from datetime import datetime
from pathlib import Path

import httpx
import pytest

from app.core.domain_errors import ExternalServiceError
from app.sources import SourceInput, common, fiscalia
from app.sources.registry import build_sources, search_all

FIXTURES = Path(__file__).parent / "fixtures"
ROUTES = {
    "fiscaliadechile.cl/index.php/rss.xml": "fiscalia.xml",
    "latercera.com/arc/outboundfeeds/rss": "prensa_latercera.xml",
    "adnradio.cl/arc/outboundfeeds/rss": "prensa_adn.xml",
    "cooperativa.cl/noticias/site/tax/port/all/rss": "prensa_cooperativa.xml",
    "lacuarta.com/arc/outboundfeeds/rss": "prensa_lacuarta.xml",
    "publimetro.cl/arc/outboundfeeds/rss": "prensa_publimetro.xml",
    "lanacion.cl/feed": "prensa_lanacion.xml",
    "news.google.com/rss/search": "google_news.xml",
    "transporteinforma.cl/noticias/cortes": "transporte_article.html",
    "transporteinforma.cl/noticias/ultimo": "missing.html",
    "transporteinforma.cl/noticias/": "transporte.html",
    "cmfchile.cl/portal/principal/": "cmf.html",
    "csirt.gob.cl/sitemap.xml": "csirt_sitemap.xml",
    "csirt.gob.cl/alertas/": "csirt_alert.html",
}
NAMES = ["cmf", "csirt", "fiscalia", "prensa", "transporte_informa"]


def _saved(request: httpx.Request) -> httpx.Response:
    for route, name in ROUTES.items():
        if route in str(request.url):
            if not (FIXTURES / name).exists():
                return httpx.Response(404)
            return httpx.Response(200, text=(FIXTURES / name).read_text(encoding="utf-8"))
    return httpx.Response(404)


def _search(name: str, handler=_saved, **criteria):
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await build_sources(client)[name].search(SourceInput(**criteria))

    return asyncio.run(run())


@pytest.mark.parametrize("name", NAMES)
def test_contract(name):
    items = _search(name)
    assert items
    for item in items:
        assert item.source == name
        assert item.title and item.content and item.url
        assert item.published_at.tzinfo
    assert len(_search(name, limit=1)) == 1


@pytest.mark.parametrize("name", NAMES)
def test_unmatched_filter_returns_nothing(name):
    assert _search(name, plate="ZZZZ99") == []
    assert _search(name, since=datetime(2100, 1, 1)) == []


@pytest.mark.parametrize("name", NAMES)
def test_site_errors_are_reported(name):
    with pytest.raises(ExternalServiceError):
        _search(name, handler=lambda request: httpx.Response(403))
    with pytest.raises(ExternalServiceError):
        _search(name, handler=lambda request: httpx.Response(200, text="<html></html>"))


def test_query_ignores_accents_and_case():
    assert _search("csirt", query="CORREOSCHILE")


def test_one_failing_source_does_not_break_the_rest():
    def handler(request):
        return httpx.Response(500) if "cmfchile" in str(request.url) else _saved(request)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await search_all(build_sources(client), SourceInput())

    items, failed = asyncio.run(run())
    assert failed == ["cmf"]
    assert {item.source for item in items} == set(NAMES) - {"cmf"}


def test_transport_tables_become_events():
    events = [item for item in _search("transporte_informa", limit=100) if item.occurred_at]
    assert events
    assert all(item.commune for item in events)
    assert _search("transporte_informa", commune="huechuraba")


def test_query_matches_published_keywords():
    # "Falsificacion de registro" solo aparece en las palabras clave de la alerta
    assert _search("csirt", query="falsificación de registro")


@pytest.fixture(autouse=True)
def no_retry_delay(monkeypatch):
    monkeypatch.setattr(common, "RETRY_DELAY", 0)


def _mutated(change):
    """Respuestas guardadas, modificadas por `change(url, texto)`."""

    def handler(request):
        response = _saved(request)
        if response.status_code != 200:
            return response
        return httpx.Response(200, text=change(str(request.url), response.text))

    return handler


@pytest.mark.parametrize("name", ["cmf", "csirt", "fiscalia"])
def test_invalid_dates_do_not_break_the_source(name):
    def change(url, text):
        text = re.sub(r'datetime="[^"]+"', 'datetime="no-es-fecha"', text)
        text = text.replace('content="20', 'content="xx20')
        return text.replace("<lastmod>20", "<lastmod>xx20")

    items = _search(name, handler=_mutated(change))
    assert items
    assert all(item.published_at is None for item in items)


@pytest.mark.parametrize("name", ["cmf", "fiscalia"])
def test_dates_without_timezone_are_chilean(name):
    def change(url, text):
        return re.sub(r'datetime="(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)[^"]*"', r'datetime="\1"', text)

    items = _search(name, handler=_mutated(change))
    assert all(item.published_at.tzinfo for item in items)


def test_csirt_sitemap_tolerates_whitespace():
    def change(url, text):
        if "sitemap" not in url:
            return text
        return text.replace("<url><loc>", "<url>\n  <loc>").replace(
            "</loc><lastmod>", "</loc>\n <lastmod>"
        )

    assert _search("csirt", handler=_mutated(change))


def test_detail_failures_keep_what_was_read():
    def handler(request):
        if "/noticias/cortes" in str(request.url):
            raise httpx.ReadTimeout("lento")
        return _saved(request)

    items = _search("transporte_informa", handler=handler, limit=100)
    assert items
    assert all(item.metadata.get("summary_only") for item in items if "cortes" in item.url)
    with pytest.raises(ExternalServiceError, match="ninguna alerta"):
        _search(
            "csirt", handler=lambda r: _saved(r) if "sitemap" in str(r.url) else httpx.Response(500)
        )


def test_transient_errors_are_retried_once():
    calls = []

    def handler(request):
        calls.append(str(request.url))
        if len(calls) == 1:
            return httpx.Response(503)
        return _saved(request)

    assert _search("fiscalia", handler=handler)
    assert len(calls) == 2


def test_client_errors_are_not_retried():
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(404)

    with pytest.raises(ExternalServiceError):
        _search("fiscalia", handler=handler)
    assert len(calls) == 1


def test_unexpected_parse_errors_are_reported_as_source_errors(monkeypatch):
    def broken(*args, **kwargs):
        raise KeyError("campo")

    monkeypatch.setattr(fiscalia, "clean_text", broken)
    with pytest.raises(ExternalServiceError):
        _search("fiscalia")


def test_communes_are_normalized():
    communes = {item.commune for item in _search("transporte_informa", limit=100) if item.commune}
    assert communes
    assert all(commune != commune.upper() for commune in communes)


def test_prensa_reads_every_outlet_and_survives_one_down():
    items = _search("prensa", limit=100)
    assert {item.metadata["medio"] for item in items} == {
        "La Tercera",
        "ADN Radio",
        "Cooperativa",
        "La Cuarta",
        "Publimetro",
        "La Nación",
    }
    assert _search("prensa", query="Curacaví")

    def handler(request):
        return httpx.Response(503) if "adnradio" in str(request.url) else _saved(request)

    rest = _search("prensa", handler=handler, limit=100)
    assert rest and "ADN Radio" not in {item.metadata["medio"] for item in rest}


def test_google_news_needs_query_or_commune():
    # Sin búsqueda no llama a la red (y nunca busca por RUT, nombre o patente)
    assert _search("google_news", handler=lambda r: httpx.Response(500)) == []

    async def by_name():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: 1 / 0)) as client:
            source = build_sources(client)["google_news"]
            return await source.search(SourceInput(name="Juan Pérez", rut="12345678-5"))

    assert asyncio.run(by_name()) == []


def test_google_news_builds_query_and_parses_items():
    urls = []

    def handler(request):
        urls.append(str(request.url))
        return _saved(request)

    items = _search(
        "google_news", handler=handler, commune="Vitacura", query="(robo OR asalto)", limit=100
    )
    assert items
    assert "%22Vitacura%22" in urls[0] and "when%3A30d" in urls[0]
    for item in items:
        assert item.source == "google_news"
        assert item.published_at.tzinfo
        assert item.metadata["query_commune"] == "Vitacura"
        # El medio va aparte, no pegado al titular
        assert not item.title.endswith(f" - {item.metadata['medio']}")


def test_google_news_keeps_only_chilean_outlets():
    from app.sources.google_news import is_chilean

    assert is_chilean("https://www.biobiochile.cl")
    assert is_chilean("https://www.latercera.com")
    assert not is_chilean("https://www.elheraldo.hn")
    assert not is_chilean("https://www.infobae.com")
    assert not is_chilean("")


def test_google_news_window_follows_since():
    from datetime import UTC, datetime, timedelta

    from app.sources.google_news import build_query

    recent = SourceInput(query="robo", since=datetime.now(UTC) - timedelta(hours=4, minutes=30))
    assert build_query(recent).startswith("when:5h ")
    old = SourceInput(query="robo", since=datetime.now(UTC) - timedelta(days=90))
    assert build_query(old).startswith("when:30d ")
