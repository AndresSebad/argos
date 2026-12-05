"""Cliente mínimo de R2 (API S3 con firma AWS SigV4) sobre httpx.

Sirve igual en Granian y en el Python Worker; boto3 no se usa.
"""

import hashlib
import hmac
from datetime import datetime
from urllib.parse import quote, urlsplit

import httpx

from app.core.config import Settings
from app.core.domain_errors import ExternalServiceError
from app.core.logger import logger
from app.utils.time import utc_now


def _hmac(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode(), hashlib.sha256).digest()


def sign_headers(
    method: str,
    url: str,
    body: bytes,
    access_key_id: str,
    secret_access_key: str,
    now: datetime,
    region: str = "auto",
) -> dict[str, str]:
    """Cabeceras SigV4 para una petición S3 sin query string."""
    parts = urlsplit(url)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date = amz_date[:8]
    payload_hash = hashlib.sha256(body).hexdigest()
    signed = {"host": parts.netloc, "x-amz-content-sha256": payload_hash, "x-amz-date": amz_date}
    names = ";".join(signed)
    canonical = "\n".join(
        [
            method,
            parts.path,
            "",
            "".join(f"{name}:{value}\n" for name, value in signed.items()),
            names,
            payload_hash,
        ]
    )
    scope = f"{date}/{region}/s3/aws4_request"
    to_sign = "\n".join(
        ["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()]
    )
    key = f"AWS4{secret_access_key}".encode()
    for item in (date, region, "s3", "aws4_request"):
        key = _hmac(key, item)
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    return {
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
        "Authorization": (
            f"AWS4-HMAC-SHA256 Credential={access_key_id}/{scope}, "
            f"SignedHeaders={names}, Signature={signature}"
        ),
    }


class R2Client:
    def __init__(self, http: httpx.AsyncClient, settings: Settings) -> None:
        self._http = http
        self._settings = settings

    async def put_object(self, key: str, body: bytes, content_type: str) -> None:
        await self._request("PUT", key, body, {"Content-Type": content_type})

    async def delete_object(self, key: str) -> None:
        await self._request("DELETE", key)

    async def _request(
        self, method: str, key: str, body: bytes = b"", extra: dict[str, str] | None = None
    ) -> None:
        s = self._settings
        url = f"{s.r2_endpoint}/{s.r2_bucket}/{quote(key)}"
        headers = sign_headers(
            method, url, body, s.r2_access_key_id, s.r2_secret_access_key, utc_now()
        )
        try:
            response = await self._http.request(
                method, url, content=body, headers={**headers, **(extra or {})}
            )
        except httpx.HTTPError as exc:
            logger.error("R2 %s falló: %s", method, type(exc).__name__)
            raise ExternalServiceError("No se pudo contactar el almacenamiento") from exc
        if not response.is_success:
            logger.error("R2 %s -> %s: %s", method, response.status_code, response.text[:300])
            raise ExternalServiceError("El almacenamiento rechazó la operación")
