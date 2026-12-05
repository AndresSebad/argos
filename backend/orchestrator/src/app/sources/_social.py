"""Utilidades compartidas por las fuentes de redes sociales (TikTok, Instagram, Facebook).

Los proveedores detrás de treg devuelven objetos con nombres de campo distintos, así que
cada valor se busca en varias rutas posibles con `pick`.
"""

import re
from collections.abc import Iterable
from datetime import UTC, datetime
from typing import Any

from app.sources.base import SourceInput, SourceOutput

TITLE_LENGTH = 80

# Patente chilena: 4 letras + 2 números (desde 2007) o 2 letras + 4 números
_SEP = r"[\s·.-]?"
_CONSONANTS = "[B-DF-HJ-LPR-TV-Z]{2}"
_PLATE = re.compile(
    rf"\b({_CONSONANTS}){_SEP}({_CONSONANTS}){_SEP}(\d{{2}})\b"
    rf"|\b([A-Z]{{2}}){_SEP}(\d{{2}}){_SEP}(\d{{2}})\b"
)
_PHONE = re.compile(r"(?:\+?56[\s-]?)?\b9[\s-]?\d{4}[\s-]?\d{4}\b")
_RUT = re.compile(r"\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b")
_MENTION = re.compile(r"@([A-Za-z0-9_.]{2,30})")


def pick(obj: Any, *paths: str) -> Any:
    """Primer valor no vacío entre varias rutas con puntos ("author.unique_id", "a.0.b")."""
    for path in paths:
        value = obj
        for part in path.split("."):
            if isinstance(value, dict):
                value = value.get(part)
            elif isinstance(value, list) and part.isdigit() and int(part) < len(value):
                value = value[int(part)]
            else:
                value = None
            if value is None:
                break
        if value not in (None, "", [], {}):
            return value
    return None


def pick_str(obj: Any, *paths: str) -> str | None:
    """Como `pick`, pero solo acepta texto: el mismo campo puede ser texto en un proveedor
    y objeto en otro (p. ej. `owner` o `image`)."""
    for path in paths:
        value = pick(obj, path)
        if isinstance(value, str):
            return value
    return None


def pick_int(obj: Any, *paths: str) -> int | None:
    """Como `pick`, pero solo acepta números (o texto numérico); `comments` puede ser un
    conteo en un proveedor y la lista de comentarios en otro."""
    for path in paths:
        value = pick(obj, path)
        if isinstance(value, bool):
            continue
        if isinstance(value, int):
            return value
        if isinstance(value, str) and value.strip().isdigit():
            return int(value)
    return None


def strip_query(url: str | None) -> str | None:
    """Quita parámetros de seguimiento (`?_r=1&u_code=...`) de un enlace compartido."""
    return url.split("?", 1)[0] if url else url


def find_list(payload: dict[str, Any], *keys: str) -> list[dict[str, Any]]:
    """Lista de objetos en la respuesta, venga en output.<key>, output.data.<key>,
    data.<key> o en la raíz."""
    output = payload.get("output")
    nested = output.get("data") if isinstance(output, dict) else None
    for root in (output, nested, payload.get("data"), payload):
        if isinstance(root, list):
            return [item for item in root if isinstance(item, dict)]
        if isinstance(root, dict):
            for key in keys:
                value = root.get(key)
                if isinstance(value, list):
                    return [item for item in value if isinstance(item, dict)]
    return []


def to_datetime(value: Any) -> datetime | None:
    """Epoch en segundos o milisegundos, o texto ISO 8601."""
    if value in (None, ""):
        return None
    if isinstance(value, str) and value.strip().isdigit():
        value = int(value)
    if isinstance(value, int | float):
        seconds = value / 1000 if value > 10**11 else value
        return datetime.fromtimestamp(seconds, UTC)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            try:
                # Formato de la API clásica de Twitter: "Wed Oct 10 20:19:24 +0000 2018"
                parsed = datetime.strptime(value, "%a %b %d %H:%M:%S %z %Y")
            except ValueError:
                return None
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    return None


def to_float(value: Any) -> float | None:
    try:
        return float(value) if value not in (None, "") else None
    except TypeError, ValueError:
        return None


def keyword(data: SourceInput) -> str | None:
    """Texto a buscar: la consulta más la comuna, porque las redes no buscan por lugar."""
    parts = [data.query, data.commune] if data.query else [data.plate]
    text = " ".join(part.strip() for part in parts if part and part.strip())
    return text or None


def title_from(text: str, fallback: str) -> str:
    text = " ".join(text.split())
    if not text:
        return fallback
    return text if len(text) <= TITLE_LENGTH else text[: TITLE_LENGTH - 1] + "…"


def entities(text: str, author: str | None = None) -> dict[str, list[str]]:
    """Patentes, teléfonos, RUT y usuarios mencionados en un texto."""
    upper = text.upper()
    plates = set()
    for match in _PLATE.finditer(upper):
        if match[1]:
            letters, number = match[1] + match[2], match[3]
        else:
            letters, number = match[4], match[5] + match[6]
        # "EN 2025" no es patente: se descartan los años en el formato antiguo
        if len(number) == 4 and 1900 <= int(number) <= 2099:
            continue
        plates.add(letters + number)
    usernames = {f"@{name}" for name in _MENTION.findall(text)}
    if author:
        usernames.add(f"@{author.lstrip('@')}")
    return {
        "plates": sorted(plates),
        "phones": sorted({re.sub(r"[\s-]", "", phone) for phone in _PHONE.findall(text)}),
        "ruts": sorted({rut.replace(".", "") for rut in _RUT.findall(text)}),
        "usernames": sorted(usernames),
    }


def in_range(item: SourceOutput, data: SourceInput) -> bool:
    """Filtra por fecha de publicación; lo que no trae fecha se conserva."""
    when = item.published_at
    if when is None:
        return True
    if data.since and when < _aware(data.since):
        return False
    return not (data.until and when > _aware(data.until))


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def dedupe(items: Iterable[SourceOutput]) -> list[SourceOutput]:
    seen: set[str] = set()
    unique: list[SourceOutput] = []
    for item in items:
        key = item.external_id or item.url or item.content
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    return unique
