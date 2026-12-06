"""Fuente Google Maps vía treg: negocios cerca de un lugar, con su teléfono público.

La usa el agente de llamadas para pedir a los negocios con cámara hacia la calle que
guarden su video. Solo entrega datos que el negocio publica en su ficha de Google Maps
(nombre, dirección, teléfono, horario); no busca personas.

Ejemplo: SourceInput(query="botillería Avenida Grecia", commune="Ñuñoa").
"""

from typing import Any

from app.clients.treg_client import TregClient
from app.sources._social import find_list, keyword, pick, pick_int, pick_str, to_float
from app.sources.base import DataSource, SourceInput, SourceOutput
from app.utils.time import utc_now

SOURCE = "google_maps"


class GoogleMapsSource(DataSource):
    def __init__(self, treg: TregClient, *, country: str = "cl", language: str = "es") -> None:
        self._treg = treg
        self._country = country
        self._language = language

    async def search(self, data: SourceInput) -> list[SourceOutput]:
        text = keyword(data)
        if not text:
            return []
        response = await self._treg.call(
            "treg.google.serp.maps",
            body={"q": text, "country": self._country, "language": self._language},
        )
        places = [
            self._place(row, response) for row in find_list(response, "places", "results")
        ]
        return places[: data.limit]

    def _place(self, row: dict[str, Any], response: dict[str, Any]) -> SourceOutput:
        name = pick_str(row, "title", "name") or "Negocio sin nombre"
        place_id = pick_str(row, "place_id", "placeId")
        phone = pick_str(
            row, "phone", "phoneNumber", "phone_number", "international_phone_number"
        )
        address = pick_str(row, "address", "full_address", "formatted_address")
        category = pick_str(row, "category", "type", "categories.0")
        return SourceOutput(
            source=SOURCE,
            title=name,
            content=" · ".join(part for part in (category, address) if part),
            retrieved_at=utc_now(),
            external_id=place_id or pick_str(row, "cid", "data_id"),
            url=pick_str(row, "maps_url", "link")
            or (
                f"https://www.google.com/maps/place/?q=place_id:{place_id}" if place_id else None
            ),
            category=category,
            commune=pick_str(row, "address_info.city", "city"),
            address=address,
            latitude=to_float(pick(row, "latitude", "lat", "gps_coordinates.latitude")),
            longitude=to_float(pick(row, "longitude", "lng", "gps_coordinates.longitude")),
            phones=[_normalize_phone(phone)] if phone else [],
            metadata={
                "website": pick_str(row, "website", "domain", "url"),
                "rating": to_float(pick(row, "rating.value", "rating")),
                "reviews": pick_int(row, "rating.votes_count", "ratingCount", "reviews"),
                "opening_hours": pick(row, "work_hours.timetable", "opening_hours", "hours"),
                "open_now": pick_str(row, "work_hours.current_status", "open_state"),
                "is_claimed": pick(row, "is_claimed"),
                "cid": pick_str(row, "cid"),
                "served_by": response.get("_served_by"),
            },
        )


def _normalize_phone(phone: str) -> str:
    """"+56 9 5340 7966" -> "+56953407966"; deja intactos los que no se reconocen."""
    digits = "".join(char for char in phone if char.isdigit())
    if phone.strip().startswith("+"):
        return f"+{digits}"
    if len(digits) == 9:  # número chileno sin código de país
        return f"+56{digits}"
    return digits or phone
