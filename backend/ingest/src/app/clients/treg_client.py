"""Cliente mínimo de treg.to: un token para buscar en TikTok, Instagram y Facebook.

Cada herramienta se llama con POST/GET https://treg.to/call/<tool-id>. Las herramientas
"ruteadas" (treg.*) responden {output, raw, _treg}; las directas devuelven el cuerpo del
proveedor tal cual. Catálogo: https://treg.to/catalog/search?q=<tarea>
"""

from collections.abc import Mapping
from typing import Any

import httpx

from app.core.config import Settings
from app.core.domain_errors import DatabaseUnavailableError, ExternalServiceError
from app.core.logger import logger

BASE_URL = "https://treg.to"
# Tope por llamada en USD: si un proveedor falla, treg prueba el siguiente hasta este monto
MAX_COST_PER_CALL = "0.05"
# Encabezados de ruteo que el llamador (p. ej. argos-agents) puede pasar a treg
WATERFALL_HEADER = "X-Treg-Route-Waterfall"
MAX_COST_HEADER = "X-Treg-Route-Max-Cost"


def route_headers(headers: Mapping[str, str]) -> dict[str, str]:
    """Encabezados de ruteo válidos que vienen del llamador.

    - X-Treg-Route-Waterfall: "0" o "1". Con "0" treg no prueba el proveedor siguiente.
    - X-Treg-Route-Max-Cost: un monto en USD. Solo puede bajar el tope, nunca subirlo.

    Un valor inválido se ignora y queda el comportamiento de siempre.
    """
    lower = {key.lower(): value for key, value in headers.items()}
    route: dict[str, str] = {}
    waterfall = lower.get(WATERFALL_HEADER.lower(), "").strip()
    if waterfall in {"0", "1"}:
        route[WATERFALL_HEADER] = waterfall
    try:
        max_cost = float(lower.get(MAX_COST_HEADER.lower(), ""))
    except ValueError:
        max_cost = None
    if max_cost is not None and 0 < max_cost <= float(MAX_COST_PER_CALL):
        route[MAX_COST_HEADER] = f"{max_cost:g}"
    return route


class TregClient:
    def __init__(
        self,
        http: httpx.AsyncClient,
        settings: Settings,
        route: Mapping[str, str] | None = None,
    ) -> None:
        self._http = http
        self._settings = settings
        # Encabezados de ruteo ya validados con route_headers()
        self._route = dict(route or {})

    async def call(
        self,
        tool_id: str,
        *,
        body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        method: str = "POST",
    ) -> dict[str, Any]:
        if not self._settings.treg_enabled:
            raise DatabaseUnavailableError("treg no está configurado (falta TREG_TOKEN)")

        headers = {
            "X-Treg-Token": self._settings.treg_token,
            MAX_COST_HEADER: MAX_COST_PER_CALL,
            **self._route,
        }
        try:
            response = await self._http.request(
                method,
                f"{BASE_URL}/call/{tool_id}",
                json=body if method == "POST" else None,
                params={k: v for k, v in (params or {}).items() if v is not None},
                headers=headers,
            )
        except httpx.HTTPError as exc:
            logger.error("treg %s falló: %s", tool_id, type(exc).__name__)
            raise ExternalServiceError("No se pudo contactar treg") from exc

        if response.status_code == 402:
            raise ExternalServiceError("treg sin saldo: recarga la cuenta", code="treg_no_balance")
        if not response.is_success:
            logger.error("treg %s -> %s: %s", tool_id, response.status_code, response.text[:300])
            raise ExternalServiceError(f"treg rechazó {tool_id} ({response.status_code})")

        # Las herramientas directas (p. ej. justoneapi.x.*) no mandan X-Treg-Served-By:
        # el proveedor es la propia herramienta
        served_by = response.headers.get("X-Treg-Served-By") or tool_id
        payload = response.json()
        if isinstance(payload, dict):
            payload.setdefault("_served_by", served_by)
            return payload
        return {"output": payload, "_served_by": served_by}
