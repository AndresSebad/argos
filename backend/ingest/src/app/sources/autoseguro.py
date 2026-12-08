"""Autoseguro (vehículos con encargo por robo): solo verificación manual.

El sitio no tiene API: la consulta es un formulario protegido con reCAPTCHA v2, así que
no se consulta de forma automática. Esta fuente entrega el enlace y la patente para que
una persona haga la consulta; el resultado se registra con POST /api/autoseguro/verifications.
"""

import re

from app.sources.base import DataSource, SourceInput, SourceOutput
from app.sources.common import matches, now

URL = "https://www.autoseguro.gob.cl/"
SOURCE = "autoseguro"
PENDING = "verificacion_pendiente"
# Patente actual (BBBB12) o antigua (AB1234)
PLATE = re.compile(r"[A-Z]{4}\d{2}|[A-Z]{2}\d{4}")


def normalize_plate(value: str) -> str | None:
    """'bb-cl·23' -> 'BBCL23'; None si no tiene forma de patente chilena."""
    plate = re.sub(r"[\s.·-]", "", value).upper()
    return plate if PLATE.fullmatch(plate) else None


class AutoseguroSource(DataSource):
    async def search(self, data: SourceInput) -> list[SourceOutput]:
        plate = normalize_plate(data.plate or "")
        if plate is None or data.limit <= 0:
            return []
        item = SourceOutput(
            source=SOURCE,
            title=f"Verificar encargo por robo de la patente {plate} en Autoseguro",
            content=(
                f"Autoseguro no permite consultas automáticas (reCAPTCHA). Abre {URL}, "
                f"ingresa la patente {plate} en 'Por placa patente', resuelve el captcha "
                "y registra el resultado."
            ),
            retrieved_at=now(),
            url=URL,
            category=PENDING,
            plates=[plate],
            metadata={"status": "requires_manual_check", "form_field": "PPU"},
        )
        # Los demás criterios se respetan igual que en las otras fuentes
        return [item] if matches(item, data.model_copy(update={"plate": plate})) else []
