from uuid import uuid4

from app.clients.r2_client import R2Client
from app.core.domain_errors import ValidationDomainError
from app.schemas.files import UploadResponse

MAX_BYTES = 5 * 1024 * 1024
# Tipo permitido -> (extensión, primeros bytes que debe tener el archivo)
ALLOWED_TYPES = {
    "image/png": ("png", b"\x89PNG\r\n\x1a\n"),
    "image/jpeg": ("jpg", b"\xff\xd8\xff"),
    "application/pdf": ("pdf", b"%PDF-"),
}


async def upload_file(r2: R2Client, body: bytes, content_type: str) -> UploadResponse:
    if content_type not in ALLOWED_TYPES:
        raise ValidationDomainError("Tipo no permitido (PNG, JPEG o PDF)")
    extension, signature = ALLOWED_TYPES[content_type]
    if len(body) > MAX_BYTES:
        raise ValidationDomainError("El archivo supera los 5 MB")
    if not body.startswith(signature):
        raise ValidationDomainError("El contenido no corresponde al tipo declarado")

    # El nombre lo genera el servidor: no se usa el que envía el cliente
    key = f"uploads/{uuid4().hex}.{extension}"
    await r2.put_object(key, body, content_type)
    return UploadResponse(key=key, size=len(body), content_type=content_type)
