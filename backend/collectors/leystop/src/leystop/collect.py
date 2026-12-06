"""Descarga /api/estadistica/{semana}/{nivel}/{id} para cada combinación pendiente."""

import asyncio
import logging
import time
from collections.abc import Iterable
from dataclasses import dataclass, field

from leystop.catalog import Unidad
from leystop.client import LeyStopClient
from leystop.errors import NotFoundError, TooManyNotFoundError, WafBlockedError
from leystop.store import RawStore

logger = logging.getLogger("leystop")


def estadistica_path(semana_id: int, nivel: str, unidad_id: int) -> str:
    return f"/api/estadistica/{int(semana_id)}/{nivel}/{int(unidad_id)}"


@dataclass
class Resumen:
    pendientes: int = 0
    descargados: int = 0
    omitidos: int = 0
    no_encontrados: list[str] = field(default_factory=list)


def plan(
    store: RawStore,
    semana_ids: Iterable[int],
    unidades: Iterable[Unidad],
    *,
    force: bool = False,
) -> tuple[list[tuple[int, Unidad]], int]:
    """Lista lo que falta bajar, semanas más recientes primero."""
    unidades = list(unidades)
    pendientes: list[tuple[int, Unidad]] = []
    omitidos = 0
    for semana_id in sorted(set(semana_ids), reverse=True):
        for unidad in unidades:
            if not force and store.exists(semana_id, unidad.nivel, unidad.id):
                omitidos += 1
            else:
                pendientes.append((semana_id, unidad))
    return pendientes, omitidos


async def _bajar_semana(
    client: LeyStopClient,
    store: RawStore,
    semana_id: int,
    unidades: list[Unidad],
    resumen: Resumen,
    concurrency: int,
) -> int:
    queue: asyncio.Queue[Unidad] = asyncio.Queue()
    for unidad in unidades:
        queue.put_nowait(unidad)
    bajadas = 0

    async def worker() -> None:
        nonlocal bajadas
        while True:
            try:
                unidad = queue.get_nowait()
            except asyncio.QueueEmpty:
                return
            path = estadistica_path(semana_id, unidad.nivel, unidad.id)
            try:
                data = await client.get_json(path)
            except NotFoundError:
                logger.warning("404: %s", path)
                resumen.no_encontrados.append(path)
                continue
            store.write(semana_id, unidad.nivel, unidad.id, path, data)
            resumen.descargados += 1
            bajadas += 1

    # Si un worker topa con el WAF, TaskGroup cancela al resto y la excepción sube.
    try:
        async with asyncio.TaskGroup() as tg:
            for _ in range(max(1, concurrency)):
                tg.create_task(worker())
    except* (WafBlockedError, TooManyNotFoundError) as group:
        raise group.exceptions[0] from None
    return bajadas


async def collect(
    client: LeyStopClient,
    store: RawStore,
    semana_ids: Iterable[int],
    unidades: Iterable[Unidad],
    *,
    concurrency: int = 1,
    force: bool = False,
    pausa_semana: float = 0.0,
) -> Resumen:
    """Baja semana por semana (la más reciente primero).

    Antes de cada semana renueva la sesión (si el cliente usa sesión) y, desde la segunda,
    espera `pausa_semana` segundos, como dashboard-regional-chile.
    """
    pendientes, omitidos = plan(store, semana_ids, unidades, force=force)
    resumen = Resumen(pendientes=len(pendientes), omitidos=omitidos)
    logger.info("Pendientes: %d (ya guardados: %d)", len(pendientes), omitidos)
    if not pendientes:
        return resumen

    por_semana: dict[int, list[Unidad]] = {}
    for semana_id, unidad in pendientes:
        por_semana.setdefault(semana_id, []).append(unidad)

    inicio = time.monotonic()
    for i, (semana_id, unidades_semana) in enumerate(por_semana.items()):
        if i and pausa_semana > 0:
            await asyncio.sleep(pausa_semana)
        await client.iniciar_sesion()
        bajadas = await _bajar_semana(
            client, store, semana_id, unidades_semana, resumen, concurrency
        )
        ritmo = resumen.descargados / max(time.monotonic() - inicio, 1e-9)
        restantes = len(pendientes) - resumen.descargados
        logger.info(
            "[%d/%d] semana %d: %d/%d unidades (total %d/%d, faltan ~%.0f min)",
            i + 1,
            len(por_semana),
            semana_id,
            bajadas,
            len(unidades_semana),
            resumen.descargados,
            len(pendientes),
            restantes / ritmo / 60 if ritmo else 0,
        )
    return resumen
