"""Cliente mínimo de treg.to: un token para buscar en TikTok, Instagram y Facebook.

Cada herramienta se llama con POST/GET https://treg.to/call/<tool-id>. Las herramientas
"ruteadas" (treg.*) responden {output, raw, _treg}; las directas devuelven el cuerpo del
proveedor tal cual. Catálogo: https://treg.to/catalog/search?q=<tarea>
"""

from typing import Any

import httpx

from app.core.config import Settings
from app.core.domain_errors import DatabaseUnavailableError, ExternalServiceError
from app.core.logger import logger

BASE_URL = "https://treg.to"
# Tope por llamada en USD: si un proveedor falla, treg prueba el siguiente hasta este monto
MAX_COST_PER_CALL = "0.05"


class TregClient:
    def __init__(self, http: httpx.AsyncClient, settings: Settings) -> None:
        self._http = http
        self._settings = settings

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
            "X-Treg-Route-Max-Cost": MAX_COST_PER_CALL,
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
