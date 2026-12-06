from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field

AutoseguroResult = Literal["con_encargo", "sin_encargo", "no_encontrado"]


class VerificationRequest(BaseModel):
    plate: str
    result: AutoseguroResult
    # Cuándo hizo la consulta la persona; si falta, el momento de la petición
    checked_at: AwareDatetime | None = None
    note: str | None = Field(default=None, max_length=500)
    # Captura del resultado subida antes con POST /api/files
    evidence_key: str | None = Field(default=None, pattern=r"^uploads/[0-9a-f]{32}\.(png|jpg|pdf)$")
