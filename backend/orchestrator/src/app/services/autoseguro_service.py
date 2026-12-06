from app.core.domain_errors import ValidationDomainError
from app.schemas.autoseguro import VerificationRequest
from app.sources.autoseguro import SOURCE, URL, normalize_plate
from app.sources.base import SourceOutput
from app.sources.common import now

TITLES = {
    "con_encargo": "Autoseguro: la patente {plate} tiene encargo por robo",
    "sin_encargo": "Autoseguro: la patente {plate} no tiene encargo por robo",
    "no_encontrado": "Autoseguro: no se encontró información de la patente {plate}",
}


def record_verification(data: VerificationRequest) -> SourceOutput:
    """Convierte el resultado que ingresó una persona en un registro de la fuente.

    No se guarda aquí (aún no hay persistencia): quien llama lo adjunta al caso.
    """
    plate = normalize_plate(data.plate)
    if plate is None:
        raise ValidationDomainError("Patente inválida (formatos BBBB12 o AB1234)")
    retrieved_at = now()
    checked_at = data.checked_at or retrieved_at
    if checked_at > retrieved_at:
        raise ValidationDomainError("La fecha de consulta no puede estar en el futuro")
    title = TITLES[data.result].format(plate=plate)
    return SourceOutput(
        source=SOURCE,
        title=title,
        content=data.note or title,
        retrieved_at=retrieved_at,
        url=URL,
        category=data.result,
        published_at=checked_at,
        plates=[plate],
        media_urls=[data.evidence_key] if data.evidence_key else [],
        metadata={"status": "manual_check", "checked_at": checked_at.isoformat()},
    )
