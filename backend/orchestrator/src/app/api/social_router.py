import hmac
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.clients.treg_client import TregClient
from app.core.domain_errors import AuthenticationError, DatabaseUnavailableError
from app.dependencies.common import get_settings, get_treg_client
from app.schemas.social import SocialSearchRequest, SocialSearchResponse
from app.services.social_search_service import search_social

router = APIRouter(prefix="/social", tags=["social"])
bearer = HTTPBearer(auto_error=False)


def require_search_token(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> None:
    settings = get_settings()
    if not settings.social_search_enabled:
        raise DatabaseUnavailableError("La búsqueda en redes no está configurada")
    token = credentials.credentials if credentials else ""
    if not hmac.compare_digest(token.encode(), settings.search_token.encode()):
        raise AuthenticationError("Token inválido", headers={"WWW-Authenticate": "Bearer"})


@router.post(
    "/search",
    response_model=SocialSearchResponse,
    dependencies=[Depends(require_search_token)],
)
async def social_search(
    request: SocialSearchRequest, treg: Annotated[TregClient, Depends(get_treg_client)]
) -> SocialSearchResponse:
    """Busca en X, Instagram, TikTok y Facebook en paralelo.

    Responde 200 aunque alguna red falle: `sources` dice el estado de cada una.
    """
    return await search_social(treg, request)
