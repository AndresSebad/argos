"""Filas por delito de una respuesta. Aparte de normalize para no arrastrar sqlite3 al Worker."""

from typing import Any

CAMPOS_DELITO = (
    "ultima_semana",
    "ultima_semana_anterior",
    "ultimos_28_dias",
    "ultimos_28_dias_anterior",
    "anno_a_la_fecha",
    "anno_a_la_fecha_anterior",
    "umbral",
)


def filas_delito(data: dict[str, Any]) -> list[tuple[Any, ...]]:
    """Una fila por delito desde `registros`; si no viene, cae a `casos_umbrales`."""
    registros = data.get("registros")
    if isinstance(registros, list) and registros:
        return [
            (r["nombre"], *(r.get(c) for c in CAMPOS_DELITO))
            for r in registros
            if isinstance(r, dict) and r.get("nombre")
        ]
    umbrales = data.get("casos_umbrales")
    if isinstance(umbrales, dict):
        return [(d, None, None, None, None, None, None, v) for d, v in umbrales.items()]
    return []
