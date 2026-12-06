import asyncio

import httpx

from app.pipeline.geo import CommuneShapes, Geocoder, Locator, clean_place
from app.repositories.hechos import COLUMNS, ROWS_PER_INSERT, filas_hechos, insert_sql

# Puntos conocidos (lat, lon)
VITACURA = (-33.392, -70.581)  # Av. Vitacura con Alonso de Córdova
PLAZA_DE_ARMAS = (-33.4378, -70.6504)


async def _nothing(_):
    return None


def _locator(config, answers, cache=None, calls=None):
    """Geocodificador simulado: responde según el texto buscado."""

    def handler(request: httpx.Request) -> httpx.Response:
        query = request.url.params["q"]
        if calls is not None:
            calls.append(query)
        for text, points in answers.items():
            if query.startswith(text):
                return httpx.Response(
                    200, json=[{"lat": str(la), "lon": str(lo)} for la, lo in points]
                )
        return httpx.Response(200, json=[])

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    geocoder = Geocoder(client, "https://geo.test", sleep=_nothing)
    return Locator(CommuneShapes(config), geocoder, {} if cache is None else cache)


def test_shapes_cover_every_commune(config):
    shapes = CommuneShapes(config)
    assert set(shapes.rings) == {c.id for c in config.communes}
    assert shapes.contains("vitacura", *VITACURA)
    assert not shapes.contains("las-condes", *PLAZA_DE_ARMAS)
    assert shapes.contains("santiago", *PLAZA_DE_ARMAS)
    for commune in config.communes:
        lat, lon = shapes.center(commune.id)
        assert shapes.contains(commune.id, lat, lon), commune.id


def test_clean_place_drops_house_numbers_only():
    assert clean_place("Avenida Pajaritos 1234") == "Avenida Pajaritos"
    assert clean_place("Pasaje Los Aromos N° 455") == "Pasaje Los Aromos"
    assert clean_place("Calle 21 de Mayo") == "Calle 21 de Mayo"
    assert clean_place("Ruta 68") == "Ruta 68"
    assert clean_place("  ") is None and clean_place(None) is None


def test_point_must_fall_inside_the_commune(config):
    # El geocodificador devuelve primero un punto en Santiago centro: se descarta
    locator = _locator(config, {"Avenida Vitacura": [PLAZA_DE_ARMAS, VITACURA]})
    place = asyncio.run(locator.locate("vitacura", "Vitacura", "Avenida Vitacura 5000", "calle"))
    assert (place.precision, place.lugar) == ("calle", "Avenida Vitacura")
    # Redondeado a ~100 m
    assert (place.lat, place.lon) == (round(VITACURA[0], 3), round(VITACURA[1], 3))


def test_unknown_place_falls_back_to_commune_center(config):
    locator = _locator(config, {"Calle Inventada": [PLAZA_DE_ARMAS]})
    place = asyncio.run(locator.locate("vitacura", "Vitacura", "Calle Inventada", "calle"))
    assert place.precision == "comuna"
    assert CommuneShapes(config).contains("vitacura", place.lat, place.lon)


def test_corner_falls_back_to_first_street_and_uses_cache(config):
    calls, cache = [], {}
    locator = _locator(config, {"Avenida Vitacura,": [VITACURA]}, cache, calls)
    lugar = "Avenida Vitacura con Alonso de Córdova"
    place = asyncio.run(locator.locate("vitacura", "Vitacura", lugar, "esquina"))
    assert place.precision == "calle"  # no se encontró la esquina, sí la calle
    assert calls == [f"{lugar}, Vitacura", "Avenida Vitacura, Vitacura"]
    asyncio.run(locator.locate("vitacura", "Vitacura", lugar, "esquina"))
    assert len(calls) == 2  # la segunda vez sale de la caché, también lo que no existe


def test_source_coordinates_win_when_inside(config):
    locator = Locator(CommuneShapes(config), None, {})
    place = asyncio.run(locator.locate("vitacura", "Vitacura", None, None, *VITACURA))
    assert place.precision == "fuente"
    outside = asyncio.run(locator.locate("vitacura", "Vitacura", None, None, *PLAZA_DE_ARMAS))
    assert outside.precision == "comuna"


def test_hechos_rows_carry_location():
    row = {
        "item_id": "a",
        "commune_id": "vitacura",
        "crime_type_id": "disparos",
        "source": "prensa",
        "severity": None,
        "occurred_at": "2026-12-01T00:00:00+00:00",
        "ingested_at": "2026-12-01T00:00:00+00:00",
        "title": "Balacera",
        "url": "https://x.cl",
    }
    place = {"lat": -33.392, "lon": -70.581, "precision": "calle", "lugar": "Av. Vitacura"}
    fila = filas_hechos([row], {}, {}, {"a|vitacura": place})[0]
    assert len(fila) == len(COLUMNS.split(","))
    assert fila[11:15] == (-33.392, -70.581, "Av. Vitacura", "calle")
    assert fila[15:] == (1, "prensa", "a")  # una mención, su fuente y la publicación
    # Sin ubicación: centinelas que el INSERT convierte en NULL
    assert filas_hechos([row], {})[0][11:15] == (-999, -999, "", "")
    assert insert_sql(ROWS_PER_INSERT).count("?") <= 100


def test_generic_places_are_not_geocoded():
    from app.pipeline.geo import clean_place, is_generic_place

    for generico in ("colegio", "el Cesfam", "un edificio", "zona industrial", "casa", "la calle"):
        assert is_generic_place(generico) and clean_place(generico) is None
    for propio in ("La Legua", "Av. Pajaritos 1234", "Colegio Villa España", "Mall Plaza Sur",
                   "Bajos de Mena", "Ruta 68", "Plaza de Maipú"):
        assert not is_generic_place(propio), propio
    assert clean_place("Av. Pajaritos 1234") == "Av. Pajaritos"
