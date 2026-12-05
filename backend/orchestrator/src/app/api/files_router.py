import hmac
from typing import Annotated

from fastapi import APIRouter, Depends, UploadFile
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.clients.r2_client import R2Client
from app.core.domain_errors import AuthenticationError, DatabaseUnavailableError
from app.dependencies.common import get_r2_client, get_settings
from app.schemas.files import UploadResponse
from app.services.file_service import MAX_BYTES, upload_file

router = APIRouter(tags=["files"])
bearer = HTTPBearer(auto_error=False)


def require_upload_token(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> None:
    settings = get_settings()
    if not settings.uploads_enabled:
        raise DatabaseUnavailableError("La subida de archivos no está configurada")
    token = credentials.credentials if credentials else ""
    if not hmac.compare_digest(token.encode(), settings.upload_token.encode()):
        raise AuthenticationError("Token inválido", headers={"WWW-Authenticate": "Bearer"})


@router.post(
    "/files",
    response_model=UploadResponse,
    status_code=201,
    dependencies=[Depends(require_upload_token)],
)
async def create_file(
    file: UploadFile, r2: Annotated[R2Client, Depends(get_r2_client)]
) -> UploadResponse:
    body = await file.read(MAX_BYTES + 1)
    return await upload_file(r2, body, file.content_type or "")
