"""Guarda cada respuesta de la API tal cual, en un archivo por (semana, nivel, unidad).

Los JSON crudos son la fuente de verdad: la base normalizada se puede reconstruir
desde ellos sin volver a consultar el sitio.
"""

import json
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class Registro:
    semana_id: int
    nivel: str
    unidad_id: int
    fetched_at: str
    url: str
    data: dict[str, Any]


class RawStore:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.dir = root / "raw" / "estadistica"

    def path(self, semana_id: int, nivel: str, unidad_id: int) -> Path:
        return self.dir / f"{semana_id:04d}" / nivel / f"{unidad_id}.json"

    def exists(self, semana_id: int, nivel: str, unidad_id: int) -> bool:
        return self.path(semana_id, nivel, unidad_id).exists()

    def write(self, semana_id: int, nivel: str, unidad_id: int, url: str, data: Any) -> None:
        path = self.path(semana_id, nivel, unidad_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        envelope = {
            "semana_id": semana_id,
            "nivel": nivel,
            "unidad_id": unidad_id,
            "fetched_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "url": url,
            "data": data,
        }
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(envelope, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)

    def iter_registros(self) -> Iterator[Registro]:
        for path in sorted(self.dir.glob("*/*/*.json")):
            raw = json.loads(path.read_text(encoding="utf-8"))
            yield Registro(**raw)
