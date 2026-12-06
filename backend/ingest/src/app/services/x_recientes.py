"""X: lo reciente sobre delitos en todo el país, filtrado después por comuna.

La búsqueda por comuna × delito casi no devuelve nada (casi nadie escribe las dos juntas) y
sin `since:` trae lo "más relevante" de hace meses. Aquí se busca por palabra de delito con
`since:` y `lang:es`, se pagina con el cursor y la comuna la asigna el matcher al leer el
texto. Cada consulta cuesta fracciones de centavo.
"""

import asyncio
from datetime import UTC, datetime, timedelta

from app.clients.treg_client import TregClient
from app.core.logger import logger
from app.sources._social import find_list, in_range
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.sources.x import XSource

KEYWORDS = (
    "balacera",
    "baleado",
    "disparos",
    "portonazo",
    "encerrona",
    "turbazo",
    "asalto",
    "homicidio",
    "apuñalado",
    "robo con violencia",
    "robo de vehículo",
    "atropello",
    "robo",
    # X busca palabras enteras: "robo" no trae "están robando en la UDD". Las redes cuentan en presente.
    "robando",
    "asaltando",
    "disparando",
    "hurto",
    "secuestro",
    "femicidio",
    "violación",
    "violencia intrafamiliar",
    "lesionado",
    "amenaza",
    "riña",
    "narcotráfico",
    "microtráfico",
    "incendio",
    "explosión",
    "estafa",
    "desordenes",
    "choque",
    "detenido",
    "persecución",
)
PAGES = 3
DAYS = 3
CONCURRENCY = 4


class XRecientesSource(DataSource):
    def __init__(
        self,
        treg: TregClient,
        *,
        keywords: tuple[str, ...] = KEYWORDS,
        pages: int = PAGES,
        days: int = DAYS,
    ) -> None:
        self._treg = treg
        self._x = XSource(treg)
        self._keywords = keywords
        self._pages = pages
        self._days = days
        self._slots = asyncio.Semaphore(CONCURRENCY)

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        since = data.since or datetime.now(UTC) - timedelta(days=self._days)
        day = since.strftime("%Y-%m-%d")
        batches = await asyncio.gather(*(self._keyword(k, day) for k in self._keywords))
        seen: set[str] = set()
        posts: list[SourceOutput] = []
        for batch in batches:
            for post in batch:
                key = post.external_id or post.url or post.content
                if key not in seen and in_range(post, data):
                    seen.add(key)
                    posts.append(post)
        posts.sort(key=lambda p: p.published_at or datetime.min.replace(tzinfo=UTC), reverse=True)
        return posts[: data.limit]

    async def _keyword(self, keyword: str, day: str) -> list[SourceOutput]:
        found: list[SourceOutput] = []
        cursor = None
        for _ in range(self._pages):
            body = {"q": f'"{keyword}" since:{day} lang:es'}
            if cursor:
                body["cursor"] = cursor
            try:
                async with self._slots:
                    response = await self._treg.call("treg.x.search.posts", body=body)
            except Exception as exc:  # noqa: BLE001 - una palabra caída no frena a las demás
                logger.warning("X reciente '%s': %s", keyword, exc)
                break
            rows = find_list(response, "posts", "tweets", "results")
            found += [self._x._post(row, response) for row in rows]
            cursor = response.get("next_cursor") or (response.get("output") or {}).get(
                "next_cursor"
            )
            if not cursor or not rows:
                break
        return found
