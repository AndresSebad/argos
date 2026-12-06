from app.sources.entities import phones, plates, ruts


def test_ruts_require_valid_check_digit():
    assert ruts("RUT 12.345.678-5 y 11111111-1") == ["12345678-5", "11111111-1"]
    assert ruts("folio 12.345.678-9") == []


def test_plates():
    assert plates("auto BBCL-23 y camioneta patente AB1234") == ["BBCL23", "AB1234"]
    # Códigos de alertas y hashes no son patentes
    assert plates("ACF26-01240 AB1234 CVE-2026-12345") == []


def test_phones():
    assert phones("llamar al +56 9 1234 5678") == ["+56912345678"]
    assert phones("IP 162.240.22.198, causa 2600123456") == []
