"""Cliente HTTP para la API JSON de leystop.carabineros.cl.

La API no tiene autenticación, pero el sitio está detrás de un WAF que, al detectar
"entrada inválida" (por ejemplo, varios 404 seguidos), responde con un CAPTCHA a toda
la IP. Ese CAPTCHA llega con HTTP 200 y HTML, así que cada respuesta se valida antes
de usarla y, ante el primer CAPTCHA, el cliente queda bloqueado y la corrida se detiene.

Perfil "navegador" (el default): igual que dashboard-regional-chile, las peticiones van con
los headers que manda Chrome desde la pestaña Registros, y antes de pedir datos se abre
/estadistica para recibir las cookies de sesión y el XSRF-TOKEN, que se devuelve como
header X-XSRF-TOKEN. La sesión se renueva por semana y tras un 403.
"""

import asyncio
import json
import logging
import random
from typing import Any
from urllib.parse import unquote

import httpx

from leystop.errors import (
    NotFoundError,
    TooManyNotFoundError,
    UnexpectedResponseError,
    WafBlockedError,
)

logger = logging.getLogger("leystop")

BASE_URL = "https://leystop.carabineros.cl"
DEFAULT_USER_AGENT = (
    "leystop-collector/0.1 (recolector de datos abiertos; "
    "+https://github.com/AndresSebad/hack-infra-future-26)"
)

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
)
BROWSER_HEADERS = {
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "es-US,es-419;q=0.9,es;q=0.8",
    "Referer": f"{BASE_URL}/estadistica/registros",
    "X-Requested-With": "XMLHttpRequest",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    "sec-ch-ua": '"Google Chrome";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
}
PERFILES = ("navegador", "propio")
SESSION_PAGE = "/estadistica"
XSRF_COOKIE = "XSRF-TOKEN"
XSRF_HEADER = "X-XSRF-TOKEN"

# Textos de la página de CAPTCHA del WAF ("Validation request ... error code 421").
_WAF_MARKERS = ("captcha_resp", "Validation request", "User validation required")


def is_waf_challenge(response: httpx.Response) -> bool:
    body = response.text[:4000]
    return any(marker in body for marker in _WAF_MARKERS)


def create_http_client(
    perfil: str = "navegador", user_agent: str | None = None, timeout: float = 60.0
) -> httpx.AsyncClient:
    if perfil == "navegador":
        headers = {"User-Agent": user_agent or BROWSER_USER_AGENT, **BROWSER_HEADERS}
    elif perfil == "propio":
        headers = {"User-Agent": user_agent or DEFAULT_USER_AGENT, "Accept": "application/json"}
    else:
        raise ValueError(f"Perfil desconocido: {perfil}")
    return httpx.AsyncClient(
        base_url=BASE_URL, timeout=timeout, headers=headers, follow_redirects=False
    )


class LeyStopClient:
    """GET de JSON con ritmo mínimo entre peticiones, reintentos y freno ante el WAF."""

    def __init__(
        self,
        http: httpx.AsyncClient,
        *,
        min_interval: float = 1.5,
        max_retries: int = 4,
        max_not_found: int = 3,
        backoff_base: float = 5.0,
        sesion: bool = False,
        rate_limit_wait: float = 30.0,
        forbidden_wait: float = 60.0,
    ) -> None:
        self._http = http
        self._min_interval = min_interval
        self._max_retries = max_retries
        self._max_not_found = max_not_found
        self._backoff_base = backoff_base
        self.sesion = sesion
        self._rate_limit_wait = rate_limit_wait
        self._forbidden_wait = forbidden_wait
        self.sesiones = 0
        self._lock = asyncio.Lock()
        self._next_slot = 0.0
        self.not_found = 0
        self.blocked = False
        self.requests = 0

    def _tras_respuesta(self) -> None:
        """La próxima salida espera `min_interval` (con jitter) desde que llegó esta respuesta.

        Como el `time.sleep(1.5)` después de cada petición de la referencia. Contar desde
        la salida no basta: la API tarda ~3,5 s y las peticiones quedaban pegadas.
        """
        if self._min_interval <= 0:
            return
        fin = asyncio.get_running_loop().time() + self._min_interval * random.uniform(1.0, 1.5)
        self._next_slot = max(self._next_slot, fin)

    async def _throttle(self) -> None:
        """Reparte las salidas: como mucho una petición cada `min_interval` (con jitter)."""
        if self._min_interval <= 0:
            return
        async with self._lock:
            now = asyncio.get_running_loop().time()
            wait = self._next_slot - now
            self._next_slot = max(now, self._next_slot) + self._min_interval * random.uniform(
                1.0, 1.5
            )
        if wait > 0:
            await asyncio.sleep(wait)

    def _backoff(self, attempt: int, retry_after: str | None = None) -> float:
        if retry_after and retry_after.isdigit():
            return float(retry_after)
        return self._backoff_base * (2**attempt) * random.uniform(1.0, 1.3)

    async def iniciar_sesion(self) -> None:
        """Abre /estadistica como el navegador: cookies nuevas y X-XSRF-TOKEN.

        No hace nada si el cliente no usa sesión (perfil "propio").
        """
        if not self.sesion:
            return
        if self.blocked:
            raise WafBlockedError("Cliente bloqueado: no se hacen más peticiones")
        self._http.cookies.clear()
        self._http.headers.pop(XSRF_HEADER, None)
        await self._throttle()
        self.requests += 1
        try:
            response = await self._http.get(SESSION_PAGE, follow_redirects=True)
        except httpx.TransportError as exc:
            logger.warning("No se pudo abrir sesión: %s", type(exc).__name__)
            return
        finally:
            self._tras_respuesta()
        if is_waf_challenge(response):
            self.blocked = True
            raise WafBlockedError(
                f"{SESSION_PAGE}: el WAF pidió CAPTCHA. Detén la corrida y espera antes de "
                "reintentar."
            )
        xsrf = response.cookies.get(XSRF_COOKIE) or self._http.cookies.get(XSRF_COOKIE)
        if xsrf:
            self._http.headers[XSRF_HEADER] = unquote(xsrf)
        else:
            logger.warning("La sesión no trajo %s (HTTP %s)", XSRF_COOKIE, response.status_code)
        self.sesiones += 1
        logger.debug("Sesión %d abierta", self.sesiones)

    async def get_json(self, path: str) -> Any:
        for attempt in range(self._max_retries + 1):
            if self.blocked:
                raise WafBlockedError("Cliente bloqueado: no se hacen más peticiones")
            await self._throttle()
            self.requests += 1
            try:
                response = await self._http.get(path)
                self._tras_respuesta()
            except httpx.TransportError as exc:
                self._tras_respuesta()
                if attempt == self._max_retries:
                    raise UnexpectedResponseError(f"{path}: {type(exc).__name__}") from exc
                delay = self._backoff(attempt)
                logger.warning("%s: %s, reintento en %.0fs", path, type(exc).__name__, delay)
                await asyncio.sleep(delay)
                continue

            if is_waf_challenge(response):
                self.blocked = True
                raise WafBlockedError(
                    f"{path}: el WAF pidió CAPTCHA. Detén la corrida y espera antes de reintentar."
                )

            status = response.status_code
            if status == 404:
                self.not_found += 1
                if self.not_found >= self._max_not_found:
                    self.blocked = True
                    raise TooManyNotFoundError(
                        f"{self.not_found} respuestas 404; se detiene para no gatillar el WAF"
                    )
                raise NotFoundError(path)

            if status == 403:
                if attempt == self._max_retries:
                    raise UnexpectedResponseError(f"{path}: HTTP 403")
                logger.warning(
                    "%s: HTTP 403, espera %.0fs y renueva la sesión", path, self._forbidden_wait
                )
                await asyncio.sleep(self._forbidden_wait)
                await self.iniciar_sesion()
                continue

            if status == 429:
                if attempt == self._max_retries:
                    raise UnexpectedResponseError(f"{path}: HTTP 429")
                delay = max(
                    self._rate_limit_wait,
                    self._backoff(attempt, response.headers.get("Retry-After")),
                )
                logger.warning("%s: HTTP 429, reintento en %.0fs", path, delay)
                await asyncio.sleep(delay)
                continue

            if status >= 500:
                if attempt == self._max_retries:
                    raise UnexpectedResponseError(f"{path}: HTTP {status}")
                delay = self._backoff(attempt, response.headers.get("Retry-After"))
                logger.warning("%s: HTTP %s, reintento en %.0fs", path, status, delay)
                await asyncio.sleep(delay)
                continue

            if status != 200:
                raise UnexpectedResponseError(f"{path}: HTTP {status}")

            try:
                return response.json()
            except json.JSONDecodeError as exc:
                snippet = response.text[:120].replace("\n", " ")
                raise UnexpectedResponseError(f"{path}: no es JSON: {snippet!r}") from exc

        raise UnexpectedResponseError(f"{path}: sin respuesta")  # pragma: no cover
