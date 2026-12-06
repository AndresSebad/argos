// Genera ui/geo/comunas.json: límites comunales para el mapa, solo de las regiones pedidas.
// Fuente: División Político-Administrativa de la BCN (Mapas Vectoriales), en GeoJSON por región en
// https://github.com/caracena/chile-geojson. `cod_comuna` es el código CUT = id de comuna en D1.
// Uso: bun scripts/geo.ts [regiones separadas por coma, default 13]
export {};
const BASE = "https://raw.githubusercontent.com/caracena/chile-geojson/master";
const regiones = (process.argv[2] ?? "13").split(",").map(Number);

type Anillo = number[][];
interface Entrada {
  properties: Record<string, unknown>;
  geometry: { type: "Polygon"; coordinates: Anillo[] } | { type: "MultiPolygon"; coordinates: Anillo[][] };
}

// 5 decimales ≈ 1 m: de sobra para un mapa de comunas y achica el archivo a la mitad.
const redondear = (a: Anillo): Anillo =>
  a.map(([lng, lat]) => [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]);

const features = [];
for (const region of regiones) {
  const res = await fetch(`${BASE}/${region}.geojson`);
  if (!res.ok) throw new Error(`Región ${region}: HTTP ${res.status}`);
  const fc = (await res.json()) as { features: Entrada[] };
  for (const f of fc.features) {
    const g = f.geometry;
    const id = Number(f.properties.cod_comuna);
    features.push({
      type: "Feature",
      id,
      properties: { id, nombre: String(f.properties.Comuna) },
      geometry:
        g.type === "Polygon"
          ? { type: g.type, coordinates: g.coordinates.map(redondear) }
          : { type: g.type, coordinates: g.coordinates.map((p) => p.map(redondear)) },
    });
  }
}
const salida = new URL("../ui/geo/comunas.json", import.meta.url);
await Bun.write(salida, JSON.stringify({ type: "FeatureCollection", features }));
console.log(`${features.length} comunas de las regiones ${regiones.join(", ")} → ${salida.pathname}`);
