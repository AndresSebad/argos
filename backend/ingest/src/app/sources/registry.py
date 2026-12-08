"""Conectores disponibles y búsqueda en todos a la vez."""

import asyncio

import httpx

from app.core.logger import logger
from app.sources.autoseguro import AutoseguroSource
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.sources.cmf import CmfSource
from app.sources.csirt import CsirtSource
from app.sources.fiscalia import FiscaliaSource
from app.sources.google_news import GoogleNewsSource
from app.sources.prensa import PrensaSource
from app.sources.transporte import TransporteSource


def build_sources(client: httpx.AsyncClient) -> dict[str, DataSource]:
    return {
        "cmf": CmfSource(client),
        "csirt": CsirtSource(client),
        "fiscalia": FiscaliaSource(client),
        # Buscador: solo responde con `query` o `commune`
        "google_news": GoogleNewsSource(client),
        "prensa": PrensaSource(client),
        "transporte_informa": TransporteSource(client),
        # Sin consulta automática: devuelve el enlace para verificar a mano
        "autoseguro": AutoseguroSource(),
    }


async def search_all(
    sources: dict[str, DataSource], data: SourceInput
) -> tuple[list[SourceOutput], list[str]]:
    """Devuelve los resultados (hasta `limit` por fuente) y las fuentes que fallaron."""
    results = await asyncio.gather(
        *(source.search(data) for source in sources.values()), return_exceptions=True
    )
    items: list[SourceOutput] = []
    failed: list[str] = []
    for name, result in zip(sources, results, strict=True):
        if isinstance(result, Exception):
            logger.warning("Falló la fuente %s: %s", name, result)
            failed.append(name)
        else:
            items.extend(result)
    return items, failed
