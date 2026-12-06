from fastapi import APIRouter

from app.schemas.autoseguro import VerificationRequest
from app.services.autoseguro_service import record_verification
from app.sources.base import SourceOutput

router = APIRouter(tags=["autoseguro"])


@router.post("/autoseguro/verifications", response_model=SourceOutput, status_code=201)
async def create_verification(data: VerificationRequest) -> SourceOutput:
    return record_verification(data)
