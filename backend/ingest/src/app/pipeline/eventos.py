"""Junta las publicaciones que hablan del mismo hecho.

Un robo en Maipú sale en tres medios y en Google News varias veces: son 4 publicaciones y
un solo hecho. La tabla `hechos` guarda una fila por hecho (la primera publicación) y cuenta
las menciones, así una corrida nueva no repite lo ya guardado ni lo infla.

Dos publicaciones son el mismo hecho si coinciden comuna y tipo, caen a menos de
`VENTANA_DIAS` días y sus títulos se parecen. Es una regla simple a propósito: sin LLM no hay
mejor. Un modelo podría mejorarla después.
"""

import re
import unicodedata
from datetime import datetime, timedelta
from typing import Any

VENTANA_DIAS = 3
STOP = {
    "tras", "para", "como", "desde", "entre", "sobre", "hacia", "ante", "pero", "este", "esta",
    "esto", "estos", "estas", "otro", "otra", "otros", "otras", "queda", "quedo", "dejo", "deja",
    "tiene", "tienen", "habia", "hubo", "tambien", "segun", "donde", "cuando", "luego", "ahora",
    "video", "videos", "fotos", "foto", "ultimo", "minuto", "urgente", "chile", "comuna",
    "carabineros", "carabinero", "detenidos", "detenido", "persona", "personas", "hombre",
    "mujer", "joven", "murio", "muere", "muerto", "herido", "heridos", "hecho", "caso",
}


def _sin_medio(titulo: str) -> str:
    """Google News termina los títulos con " - Medio"."""
    partes = re.split(r"\s+[-–|]\s+", titulo.strip())
    return partes[0] if len(partes) > 1 and len(partes[-1]) < 40 else titulo


def tokens(titulo: str | None) -> set[str]:
    texto = unicodedata.normalize("NFD", _sin_medio(titulo or "")).encode("ascii", "ignore")
    palabras = re.findall(r"[a-z0-9]+", texto.decode().lower())
    return {p for p in palabras if (len(p) >= 4 or p.isdigit()) and p not in STOP}


def parecidos(a: set[str], b: set[str]) -> bool:
    if not a or not b:
        return False
    comunes = a & b
    if len(comunes) < 2:
        return False
    jaccard = len(comunes) / len(a | b)
    menor = len(comunes) / min(len(a), len(b))
    cifra = any(t.isdigit() for t in comunes)  # misma edad o cantidad: señal fuerte
    return jaccard >= 0.4 or menor >= 0.6 or (cifra and len(comunes) >= 3)


def _fecha(valor: str) -> datetime | None:
    try:
        return datetime.fromisoformat(valor.replace("Z", "+00:00")[:19])
    except ValueError:
        return None


def agrupar(
    nuevos: list[dict[str, Any]], existentes: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Devuelve (hechos nuevos, hechos existentes con más menciones).

    Cada hecho es un dict con item_id, comuna_id, tipo, fuente, fecha, titulo, menciones,
    fuentes (lista) y miembros (item_id de cada publicación). Los existentes vienen de la D1.
    """
    grupos: list[dict[str, Any]] = []
    for fila in existentes:
        grupos.append({**fila, "_tok": tokens(fila.get("titulo")), "_nuevo": False, "_cambio": False})
    vistos = {m for g in grupos for m in g["miembros"]}

    for fila in sorted(nuevos, key=lambda f: f["fecha"]):
        if fila["item_id"] in vistos:
            continue  # la misma publicación de otra corrida: no suma
        vistos.add(fila["item_id"])
        tok = tokens(fila.get("titulo"))
        fecha = _fecha(fila["fecha"])
        elegido = None
        for g in grupos:
            if g["comuna_id"] != fila["comuna_id"] or g["tipo"] != fila["tipo"]:
                continue
            otra = _fecha(g["fecha"])
            if fecha and otra and abs(fecha - otra) > timedelta(days=VENTANA_DIAS):
                continue
            if parecidos(tok, g["_tok"]):
                elegido = g
                break
        if elegido is None:
            grupos.append(
                {
                    **fila,
                    "menciones": 1,
                    "fuentes": [fila["fuente"]],
                    "miembros": [fila["item_id"]],
                    "_tok": tok,
                    "_nuevo": True,
                    "_cambio": False,
                }
            )
            continue
        elegido["menciones"] += 1
        elegido["miembros"].append(fila["item_id"])
        if fila["fuente"] not in elegido["fuentes"]:
            elegido["fuentes"].append(fila["fuente"])
        # El hecho se queda con la publicación más antigua; solo toma lo que le falta
        for campo in ("url", "texto", "lugar"):
            if not elegido.get(campo) and fila.get(campo):
                elegido[campo] = fila[campo]
        if (elegido.get("precision") in (None, "", "comuna")) and fila.get("precision") not in (
            None,
            "",
            "comuna",
        ):
            for campo in ("lat", "lon", "lugar", "precision"):
                elegido[campo] = fila.get(campo)
        elegido["_cambio"] = True

    creados = [{k: v for k, v in g.items() if not k.startswith("_")} for g in grupos if g["_nuevo"]]
    cambiados = [
        {k: v for k, v in g.items() if not k.startswith("_")}
        for g in grupos
        if g["_cambio"] and not g["_nuevo"]
    ]
    return creados, cambiados
