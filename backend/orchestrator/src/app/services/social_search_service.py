"""Búsqueda en varias redes a la vez: cada fuente corre en paralelo y, si una falla, las
demás siguen; la respuesta dice qué pasó con cada una."""

import asyncio
import time
from collections.abc import Callable
from datetime import UTC, datetime

from app.clients.treg_client import TregClient
from app.core.domain_errors import DomainError
from app.core.logger import logger
from app.schemas.social import (
    SocialSearchRequest,
    SocialSearchResponse,
    SocialSourceName,
    SourceStatus,
)
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.sources.facebook import FacebookSource
from app.sources.instagram import InstagramPlaceSource, InstagramSource
from app.sources.tiktok import TikTokSource
from app.sources.x import XSource

SOURCES: dict[SocialSourceName, Callable[[TregClient], DataSource]] = {
    "x": XSource,
    "instagram": InstagramSource,
    "instagram_places": InstagramPlaceSource,
    "tiktok": TikTokSource,
    "facebook": FacebookSource,
}
# Tope por red: si un proveedor se cuelga, no bloquea la respuesta de las demás
SOURCE_TIMEOUT_S = 60
_OLDEST = datetime.min.replace(tzinfo=UTC)


async def search_social(treg: TregClient, request: SocialSearchRequest) -> SocialSearchResponse:
    data = request.to_source_input()
    names = list(dict.fromkeys(request.sources))  # sin repetidos, en el orden pedido
    runs = await asyncio.gather(*(_run(name, SOURCES[name](treg), data) for name in names))

    statuses = [status for status, _ in runs]
    results = _dedupe([item for _, items in runs for item in items])
    results.sort(key=lambda item: item.published_at or _OLDEST, reverse=True)
    return SocialSearchResponse(results=results, sources=statuses)


async def _run(
    name: SocialSourceName, source: DataSource, data: SourceInput
) -> tuple[SourceStatus, list[SourceOutput]]:
    started = time.monotonic()

    def status(**fields: object) -> SourceStatus:
        elapsed_ms = int((time.monotonic() - started) * 1000)
        return SourceStatus(source=name, elapsed_ms=elapsed_ms, **fields)

    try:
        items = await asyncio.wait_for(source.search(data), SOURCE_TIMEOUT_S)
    except DomainError as exc:
        logger.warning("Búsqueda en %s falló: %s", name, exc)
        return status(ok=False, error=str(exc), error_code=exc.code), []
    except TimeoutError:
        logger.warning("Búsqueda en %s superó %ss", name, SOURCE_TIMEOUT_S)
        return status(ok=False, error="La red no respondió a tiempo", error_code="timeout"), []
    except Exception:  # noqa: BLE001
        # Un mapeo roto en una red no debe tumbar la búsqueda completa
        logger.exception("Error inesperado buscando en %s", name)
        return status(ok=False, error="Error interno en esta red", error_code="internal"), []
    return status(ok=True, count=len(items)), items


def _dedupe(items: list[SourceOutput]) -> list[SourceOutput]:
    """Sin duplicados por (fuente, id externo); lo que no trae id se conserva."""
    seen: set[tuple[str, str]] = set()
    unique = []
    for item in items:
        if item.external_id:
            key = (item.source, item.external_id)
            if key in seen:
                continue
            seen.add(key)
        unique.append(item)
    return unique
