"""Base compartida por los conectores que leen sitios públicos."""

import asyncio
import html
import re
import unicodedata
from abc import abstractmethod
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import httpx

from app.core.domain_errors import DomainError, ExternalServiceError
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.sources.entities import enrich

CHILE = ZoneInfo("America/Santiago")
# Peticiones simultáneas por fuente: evita que el sitio responda 429
MAX_CONCURRENT = 5
RETRY_DELAY = 0.5


def clean_text(fragment: str) -> str:
    """Convierte un fragmento HTML en texto plano."""
    fragment = re.sub(r"(?s)<(script|style)\b.*?</\1>", " ", fragment)
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", fragment)).split())


def now() -> datetime:
    return datetime.now(UTC)


def _normalize(text: str) -> str:
    """Sin tildes, mayúsculas ni puntos de miles (para comparar RUT)."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().casefold()
    return re.sub(r"(?<=\d)\.(?=\d)", "", text)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=CHILE)


def parse_datetime(value: str | None) -> datetime | None:
    """Fecha ISO 8601 del sitio; sin zona horaria se asume Chile y si es inválida, None."""
    try:
        return _aware(datetime.fromisoformat(value.strip())) if value else None
    except ValueError:
        return None


def matches(item: SourceOutput, data: SourceInput) -> bool:
    """Todos los criterios pedidos deben aparecer; ninguno se ignora."""
    # Incluye las entidades ya normalizadas: "BBBB-12" en el texto responde a "BBBB12"
    entities = [*item.names, *item.ruts, *item.plates, *item.phones, item.commune or ""]
    keywords = item.metadata.get("keywords", "")
    text = _normalize(" ".join([item.title, item.content, keywords, *entities]))
    terms = (
        data.rut,
        data.name,
        data.plate,
        data.phone,
        data.username,
        data.commune,
        data.query,
    )
    for term in terms:
        if term and not re.search(rf"(?<!\w){re.escape(_normalize(term))}(?!\w)", text):
            return False
    if data.since or data.until:
        date = item.occurred_at or item.published_at
        if date is None:
            return False
        if data.since and _aware(date) < _aware(data.since):
            return False
        if data.until and _aware(date) > _aware(data.until):
            return False
    return True


class WebSource(DataSource):
    """Trae lo más reciente que publica el sitio y filtra en memoria (sin historial)."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        self._client = client
        self._slots = asyncio.Semaphore(MAX_CONCURRENT)

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        try:
            fetched = await self._fetch()
        except DomainError:
            raise
        except Exception as exc:
            # Un cambio inesperado en el sitio se informa como falla de la fuente, no como 500
            raise ExternalServiceError(f"{type(self).__name__}: respuesta inesperada") from exc
        items = [enrich(item) for item in fetched]
        return [item for item in items if matches(item, data)][: max(data.limit, 0)]

    @abstractmethod
    async def _fetch(self) -> list[SourceOutput]: ...

    async def _get(self, url: str, *, retry: bool = True) -> str:
        """Lee la página; reintenta una vez ante timeouts, 429 o 5xx (si `retry`)."""
        for attempt in range(2 if retry else 1):
            if attempt:
                await asyncio.sleep(RETRY_DELAY)
            try:
                async with self._slots:
                    response = await self._client.get(url, follow_redirects=True)
                response.raise_for_status()
                return response.text
            except httpx.HTTPStatusError as exc:
                error = exc
                if exc.response.status_code != 429 and exc.response.status_code < 500:
                    break
            except httpx.HTTPError as exc:
                error = exc
        raise ExternalServiceError(f"No se pudo leer {url}") from error

    def _require(self, items: list[SourceOutput]) -> list[SourceOutput]:
        # Cero registros en una página válida suele ser un cambio de formato del sitio
        if not items:
            raise ExternalServiceError(f"{type(self).__name__}: no se reconoció el formato")
        return items
