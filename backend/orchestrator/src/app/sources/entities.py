"""Extracción de entidades desde texto. Prefiere omitir antes que inventar."""

import re

from app.sources.base import SourceOutput

RUT = re.compile(r"(?<![\w.-])(\d{1,2}(?:\.\d{3}){2}|\d{7,8})-([\dkK])(?![\w-])")
# Patente actual (BBBB12); la antigua (AB1234) solo si el texto dice "patente"
PLATE = re.compile(r"(?<![\w-])([BCDFGHJKLPRSTVWXYZ]{4})[ ·.-]?(\d{2})(?![\w-])")
OLD_PLATE = re.compile(r"(?i:patente)\s+(?:única\s+)?([A-Z]{2})[ ·.-]?(\d{4})(?![\w-])")
PHONE = re.compile(r"(?<![\w+])\+?56[ -]?9[ -]?(\d{4})[ -]?(\d{4})(?!\w)")
WORD = r"[A-ZÁÉÍÓÚÑ][a-záéíóúñü']+"
COMMUNE = re.compile(rf"(?i:\bcomuna de)\s+({WORD}(?:\s(?:de\s|del\s)?{WORD})*)")


def _valid_rut(number: str, digit: str) -> bool:
    total = sum(int(n) * (2 + i % 6) for i, n in enumerate(reversed(number)))
    return "0123456789K0"[11 - total % 11] == digit.upper()


def ruts(text: str) -> list[str]:
    found = ((number.replace(".", ""), digit) for number, digit in RUT.findall(text))
    return list(dict.fromkeys(f"{n}-{d.upper()}" for n, d in found if _valid_rut(n, d)))


def plates(text: str) -> list[str]:
    found = PLATE.findall(text) + OLD_PLATE.findall(text)
    return list(dict.fromkeys(letters + numbers for letters, numbers in found))


def phones(text: str) -> list[str]:
    return list(dict.fromkeys(f"+569{a}{b}" for a, b in PHONE.findall(text)))


def enrich(item: SourceOutput) -> SourceOutput:
    text = f"{item.title}. {item.content}"
    communes = set(COMMUNE.findall(text))
    return item.model_copy(
        update={
            "ruts": list(dict.fromkeys(item.ruts + ruts(text))),
            "plates": list(dict.fromkeys(item.plates + plates(text))),
            "phones": list(dict.fromkeys(item.phones + phones(text))),
            # Con varias comunas no se sabe cuál corresponde al hecho
            "commune": item.commune or (communes.pop() if len(communes) == 1 else None),
        }
    )
