import hmac
from typing import Annotated

import httpx
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, settings
from app.core.domain_errors import AuthenticationError, DatabaseUnavailableError
from app.platform.ports import Platform
from app.repositories.basin_sql import BasinSqlClient
from app.repositories.r2_store import IngestStore

bearer = HTTPBearer(auto_error=False)


def get_settings() -> Settings:
    return settings


def get_platform(request: Request) -> Platform:
    return request.app.state.platform


def get_store(platform: Annotated[Platform, Depends(get_platform)]) -> IngestStore:
    return IngestStore(platform.store)


def get_http_client(request: Request) -> httpx.AsyncClient:
    return request.app.state.http_client


def get_basin(client: Annotated[httpx.AsyncClient, Depends(get_http_client)]) -> BasinSqlClient:
    return BasinSqlClient(client, get_settings())


def require_admin(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> None:
    token = get_settings().admin_token
    if not token:
        raise DatabaseUnavailableError("INGEST_ADMIN_TOKEN no está configurado")
    given = credentials.credentials if credentials else ""
    if not hmac.compare_digest(given.encode(), token.encode()):
        raise AuthenticationError("Token inválido", headers={"WWW-Authenticate": "Bearer"})
