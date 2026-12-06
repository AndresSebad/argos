"""Catálogo de semanas y unidades territoriales.

Todas las rutas de datos se arman con ids sacados de aquí, nunca adivinados:
los 404 hacen que el WAF bloquee la IP.
"""

import json
import logging
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from leystop.client import LeyStopClient

logger = logging.getLogger("leystop")

NIVELES = ("NACIONAL", "REGION", "PROVINCIA", "COMUNA")


@dataclass(frozen=True)
class Unidad:
    nivel: str
    id: int
    nombre: str
    padre_id: int | None


@dataclass
class Catalogo:
    semanas: list[dict[str, Any]]
    unidades: list[Unidad]

    def semana_ids(self) -> list[int]:
        return [int(s["id"]) for s in self.semanas]

    def region_de(self, unidad: Unidad) -> int | None:
        """Id de la región a la que pertenece la unidad (None para NACIONAL)."""
        por_clave = {(u.nivel, u.id): u for u in self.unidades}
        padre = {"COMUNA": "PROVINCIA", "PROVINCIA": "REGION"}
        actual: Unidad | None = unidad
        while actual is not None and actual.nivel in padre:
            actual = por_clave.get((padre[actual.nivel], actual.padre_id))
        return actual.id if actual is not None and actual.nivel == "REGION" else None

    def unidades_de(
        self, niveles: tuple[str, ...], regiones: tuple[int, ...] | None = None
    ) -> list[Unidad]:
        """Unidades de esos niveles; con `regiones`, solo las que caen dentro de ellas."""
        elegidas = [u for u in self.unidades if u.nivel in niveles]
        if regiones:
            elegidas = [u for u in elegidas if self.region_de(u) in regiones]
        return elegidas

    def guardar(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        data = {"semanas": self.semanas, "unidades": [asdict(u) for u in self.unidades]}
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(path)

    @classmethod
    def cargar(cls, path: Path) -> Catalogo:
        data = json.loads(path.read_text(encoding="utf-8"))
        return cls(semanas=data["semanas"], unidades=[Unidad(**u) for u in data["unidades"]])


async def obtener_semanas(client: LeyStopClient) -> list[dict[str, Any]]:
    return await client.get_json("/api/semanas")


async def obtener_unidades(client: LeyStopClient) -> list[Unidad]:
    """Recorre regiones → provincias → comunas (~73 peticiones)."""
    unidades = [Unidad("NACIONAL", 0, "NACIONAL", None)]
    for region in await client.get_json("/api/regiones"):
        unidades.append(Unidad("REGION", int(region["id"]), region["nombre"], 0))
        for provincia in await client.get_json(f"/api/regiones/{int(region['id'])}/provincias"):
            unidades.append(
                Unidad("PROVINCIA", int(provincia["id"]), provincia["nombre"], int(region["id"]))
            )
            comunas = await client.get_json(f"/api/provincias/{int(provincia['id'])}/comunas")
            for comuna in comunas:
                unidades.append(
                    Unidad("COMUNA", int(comuna["id"]), comuna["nombre"], int(provincia["id"]))
                )
    conteo = {n: sum(u.nivel == n for u in unidades) for n in NIVELES}
    logger.info("Unidades: %s", conteo)
    return unidades


async def obtener_catalogo(client: LeyStopClient) -> Catalogo:
    semanas = await obtener_semanas(client)
    logger.info("Semanas publicadas: %d", len(semanas))
    return Catalogo(semanas=semanas, unidades=await obtener_unidades(client))
