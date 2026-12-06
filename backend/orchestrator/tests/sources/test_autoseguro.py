"""Autoseguro: sin red, devuelve el enlace para verificar a mano."""

import asyncio
from datetime import datetime

import pytest

from app.sources import SourceInput
from app.sources.autoseguro import URL, AutoseguroSource, normalize_plate


def _search(**criteria):
    return asyncio.run(AutoseguroSource().search(SourceInput(**criteria)))


@pytest.mark.parametrize(
    ("value", "expected"),
    [("BBCL23", "BBCL23"), ("bb-cl·23", "BBCL23"), (" AB 1234 ", "AB1234"), ("BBCL2", None)],
)
def test_normalize_plate(value, expected):
    assert normalize_plate(value) == expected


def test_plate_returns_pending_check():
    [item] = _search(plate="bbcl-23")

    assert item.source == "autoseguro"
    assert item.url == URL
    assert item.plates == ["BBCL23"]
    assert item.category == "verificacion_pendiente"
    assert item.metadata["status"] == "requires_manual_check"
    assert "BBCL23" in item.title


@pytest.mark.parametrize(
    "criteria",
    [
        {},
        {"plate": "no es patente"},
        {"plate": "BBCL23", "limit": 0},
        {"plate": "BBCL23", "rut": "11111111-1"},
        {"plate": "BBCL23", "since": datetime(2020, 1, 1)},
    ],
)
def test_without_a_matching_plate_returns_nothing(criteria):
    assert _search(**criteria) == []
