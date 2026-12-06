"""Fuentes del job: el registro del orchestrator más las redes sociales (si hay TREG_TOKEN).

`app/sources`, `app/clients` y `app/utils` son copias del orchestrator que genera
`make ingest-sync-sources`.
"""

import httpx

from app.core.config import settings
from app.core.logger import logger
from app.sources.base import DataSource
from app.sources.registry import build_sources

# Fuentes del registro que no sirven para un job automático
EXCLUDED = {
    "autoseguro",  # solo genera un enlace para verificar una patente a mano
    "csirt",  # responde 403 a Cloudflare y publica ciberseguridad, no delitos por comuna
}
SOCIAL = ("x", "x_recientes", "tiktok", "instagram", "facebook")


def _social_sources(client: httpx.AsyncClient) -> dict[str, DataSource]:
    if not settings.treg_enabled:
        return {}
    try:
        from app.clients.treg_client import TregClient
        from app.sources.facebook import FacebookSource
        from app.sources.instagram import InstagramSource
        from app.sources.tiktok import TikTokSource
        from app.sources.x import XSource
    except ImportError as exc:  # copia de fuentes sin redes sociales
        logger.warning("Fuentes sociales no disponibles: %s", exc)
        return {}
    from app.services.x_recientes import XRecientesSource

    treg = TregClient(client, settings)
    return {
        "x": XSource(treg),
        "x_recientes": XRecientesSource(treg),
        # Sin comentarios: 3 llamadas pagadas más por búsqueda y son de particulares
        "tiktok": TikTokSource(treg, comments_for_top=0),
        "instagram": InstagramSource(treg),
        "facebook": FacebookSource(treg),
    }


def build_ingest_sources(client: httpx.AsyncClient) -> dict[str, DataSource]:
    sources = {k: v for k, v in build_sources(client).items() if k not in EXCLUDED}
    return {**sources, **_social_sources(client)}


def source_names() -> list[str]:
    return list(build_ingest_sources(httpx.AsyncClient()).keys())


def known_source_names() -> set[str]:
    """Nombres válidos en la config, aunque las redes estén apagadas por falta de TREG_TOKEN."""
    return set(source_names()) | set(SOCIAL)
