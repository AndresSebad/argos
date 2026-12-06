"""Google Maps contra una respuesta real de treg (dataforseo, grabada el 2026-12-06)."""

from app.sources.base import SourceInput
from app.sources.google_maps import GoogleMapsSource
from tests.test_treg_fixtures import FakeTreg, fixture, search


def test_google_maps_dataforseo() -> None:
    treg = FakeTreg({"treg.google.serp.maps": fixture("google_maps_dataforseo")})
    shop, no_phone = search(
        GoogleMapsSource(treg), SourceInput(query="botillería Avenida Grecia", commune="Ñuñoa")
    )

    assert treg.calls == [
        (
            "treg.google.serp.maps",
            {"q": "botillería Avenida Grecia Ñuñoa", "country": "cl", "language": "es"},
        )
    ]
    assert shop.source == "google_maps"
    assert shop.title == "Botillería Demo"
    assert shop.external_id == "ChIJDemoPlace1"
    assert shop.url == "https://www.google.com/maps/place/?q=place_id:ChIJDemoPlace1"
    assert shop.phones == ["+56911112222"]
    assert shop.commune == "Ñuñoa"
    assert (shop.latitude, shop.longitude) == (-33.4641578, -70.6012518)
    assert shop.metadata["rating"] == 4.3
    assert shop.metadata["reviews"] == 20
    assert shop.metadata["open_now"] == "open"
    assert shop.metadata["opening_hours"]["monday"][0]["open"] == {"hour": 12, "minute": 30}
    assert no_phone.phones == []
    assert no_phone.metadata["rating"] is None
