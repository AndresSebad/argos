"""Corrida del recolector sobre R2 y un stream. Sin dependencias de Cloudflare.

Cada paso devuelve su error en vez de lanzarlo: si el Workflow reintentara un paso tras un
CAPTCHA o un 404, empeoraría el bloqueo del WAF.
"""

import json
from dataclasses import asdict
from datetime import UTC, datetime
from typing import Any

from leystop.catalog import Unidad, obtener_semanas
from leystop.client import LeyStopClient
from leystop.collect import estadistica_path
from leystop.delitos import CAMPOS_DELITO, filas_delito
from leystop.errors import LeyStopError

PREFIX = "leystop"
REGION_RM = 13
LOTE = 10


def raw_key(semana_id: int, nivel: str, unidad_id: int) -> str:
    return f"{PREFIX}/raw/{semana_id:04d}/{nivel}/{unidad_id}.json"


async def _unidades_rm(client: LeyStopClient, store: Any) -> list[dict[str, Any]]:
    """Región, provincias y comunas de la RM; se pide una vez y queda en R2."""
    key = f"{PREFIX}/catalogo_rm.json"
    if cached := await store.get_text(key):
        return json.loads(cached)
    unidades = []
    for region in await client.get_json("/api/regiones"):
        if int(region["id"]) == REGION_RM:
            unidades.append(Unidad("REGION", REGION_RM, region["nombre"], 0))
    for prov in await client.get_json(f"/api/regiones/{REGION_RM}/provincias"):
        unidades.append(Unidad("PROVINCIA", int(prov["id"]), prov["nombre"], REGION_RM))
        for comuna in await client.get_json(f"/api/provincias/{int(prov['id'])}/comunas"):
            unidades.append(
                Unidad("COMUNA", int(comuna["id"]), comuna["nombre"], int(prov["id"]))
            )
    result = [asdict(u) for u in unidades]
    await store.put_text(key, json.dumps(result, ensure_ascii=False))
    return result


async def run_job(
    client: LeyStopClient,
    store: Any,
    sink: Any,
    step: Any,
    params: dict[str, Any],
    run_id: str,
) -> dict[str, Any]:
    async def plan() -> dict[str, Any]:
        try:
            semanas = await obtener_semanas(client)
            unidades = await _unidades_rm(client, store)
        except LeyStopError as exc:
            return {"error": f"{type(exc).__name__}: {exc}"}
        recientes = sorted(semanas, key=lambda s: int(s["id"]), reverse=True)
        if params.get("max_unidades"):
            unidades = unidades[: int(params["max_unidades"])]
        return {"semanas": recientes[: int(params.get("semanas", 1))], "unidades": unidades}

    planned = await step.do("plan", plan)
    summary: dict[str, Any] = {"run_id": run_id, "descargados": 0, "filas": 0}
    error = planned.get("error")

    for semana in planned.get("semanas", []):
        if error:
            break
        semana_id = int(semana["id"])
        unidades = planned["unidades"]

        for n in range(0, len(unidades), LOTE):
            lote = unidades[n : n + LOTE]

            async def fetch(semana_id=semana_id, lote=lote) -> dict[str, Any]:
                bajadas = 0
                for u in lote:
                    key = raw_key(semana_id, u["nivel"], u["id"])
                    if await store.get_text(key) is not None:
                        continue
                    path = estadistica_path(semana_id, u["nivel"], u["id"])
                    try:
                        data = await client.get_json(path)
                    except LeyStopError as exc:
                        return {"descargados": bajadas, "error": f"{type(exc).__name__}: {exc}"}
                    envelope = {
                        "fetched_at": datetime.now(UTC).isoformat(timespec="seconds"),
                        "url": path,
                        "data": data,
                    }
                    await store.put_text(key, json.dumps(envelope, ensure_ascii=False))
                    bajadas += 1
                return {"descargados": bajadas}

            result = await step.do(f"fetch:{semana_id}:{n // LOTE}", fetch)
            summary["descargados"] += result["descargados"]
            if error := result.get("error"):
                break

        # Publica lo guardado y aún no publicado, también si la descarga se cortó
        async def publish(semana=semana, unidades=unidades) -> int:
            semana_id = int(semana["id"])
            state_key = f"{PREFIX}/state/published/{semana_id:04d}.json"
            published = set(json.loads(await store.get_text(state_key) or "[]"))
            rows = []
            for u in unidades:
                unit = f"{u['nivel']}:{u['id']}"
                text = await store.get_text(raw_key(semana_id, u["nivel"], u["id"]))
                if unit in published or text is None:
                    continue
                envelope = json.loads(text)
                for delito, *valores in filas_delito(envelope["data"]):
                    rows.append(
                        {
                            "semana_id": semana_id,
                            "fecha_desde": semana.get("fecha_desde_iso"),
                            "fecha_hasta": semana.get("fecha_hasta_iso"),
                            "nivel": u["nivel"],
                            "unidad_id": u["id"],
                            "unidad": u["nombre"],
                            "delito": delito,
                            **dict(zip(CAMPOS_DELITO, valores, strict=True)),
                            "fetched_at": envelope["fetched_at"],
                        }
                    )
                published.add(unit)
            if rows:
                await sink.send(rows)
                await store.put_text(state_key, json.dumps(sorted(published)))
            return len(rows)

        summary["filas"] += await step.do(f"publish:{semana_id}", publish)

    summary["error"] = error

    async def checkpoint() -> bool:
        await store.put_text(f"{PREFIX}/runs/{run_id}/summary.json", json.dumps(summary))
        return True

    await step.do("summary", checkpoint)
    return summary
