"""Genera `src/app/geo_data.py` desde los límites comunales del MCP (`ui/geo/comunas.json`).

Es un módulo .py (no un .json) para que el Python Worker lo empaquete sin configuración extra.
Lo corre `poe sync-sources`; el archivo generado está en .gitignore.
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT.parent / "mcp" / "ui" / "geo" / "comunas.json"
TARGET = ROOT / "src" / "app" / "geo_data.py"


def main() -> None:
    data = json.loads(SOURCE.read_text(encoding="utf-8"))
    shapes: dict[str, list[list[list[float]]]] = {}
    for feature in data["features"]:
        geometry = feature["geometry"]
        polygons = (
            [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        )
        # Solo el anillo exterior de cada polígono, en [lon, lat] con 5 decimales (~1 m)
        rings = [[[round(x, 5), round(y, 5)] for x, y in poly[0]] for poly in polygons]
        shapes.setdefault(feature["properties"]["nombre"], []).extend(rings)
    TARGET.write_text(
        '"""Generado por scripts/sync_geo.py desde backend/mcp/ui/geo/comunas.json."""\n\n'
        f"COMUNAS = {json.dumps(shapes, ensure_ascii=False, separators=(',', ':'))}\n",
        encoding="utf-8",
    )
    print(f"{TARGET.relative_to(ROOT)}: {len(shapes)} comunas")


if __name__ == "__main__":
    main()
