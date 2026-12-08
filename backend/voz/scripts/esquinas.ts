// Genera src/esquinas.json: los cruces de calles con nombre de las comunas de D23 (Las Condes,
// Vitacura, Lo Barnechea y Providencia), para ubicar "Kennedy con Manquehue" sin red. Los
// geocodificadores (Mapbox, Nominatim) no resuelven esquinas: devuelven el centro de una calle.
// Fuente: OpenStreetMap vía Overpass. © colaboradores de OpenStreetMap, licencia ODbL.
// Uso: bun scripts/esquinas.ts [url de overpass]
import comunasGeo from "../ui/geo/comunas.json";

const OVERPASS = process.argv[2] ?? "https://overpass.openstreetmap.fr/api/interpreter";
const COMUNAS_D23 = ["Las Condes", "Vitacura", "Lo Barnechea", "Providencia"];
const TIPOS = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street";

type Anillo = number[][];
interface ComunaGeo {
  properties: { nombre: string };
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: Anillo[] | Anillo[][] };
}
const comunas = (comunasGeo as unknown as { features: ComunaGeo[] }).features.filter((f) =>
  COMUNAS_D23.includes(f.properties.nombre),
);
const poligonos = comunas.map((f) => ({
  nombre: f.properties.nombre,
  partes: (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as Anillo[][],
}));

function dentro(lon: number, lat: number, anillo: Anillo): boolean {
  let c = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const comunaDe = (lon: number, lat: number) =>
  poligonos.find((p) => p.partes.some((pt) => dentro(lon, lat, pt[0])))?.nombre ?? null;

// Caja que cubre las cuatro comunas (sur, oeste, norte, este).
const todos = poligonos.flatMap((p) => p.partes.flatMap((pt) => pt[0]));
const caja = [
  Math.min(...todos.map((c) => c[1])),
  Math.min(...todos.map((c) => c[0])),
  Math.max(...todos.map((c) => c[1])),
  Math.max(...todos.map((c) => c[0])),
].map((x) => x.toFixed(4));

const consulta = `[out:json][timeout:120];
way["highway"~"^(${TIPOS})(_link)?$"]["name"](${caja.join(",")});
out body;
>;
out skel qt;`;

const res = await fetch(OVERPASS, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "hack-infra-future-26 (demo)" },
  body: new URLSearchParams({ data: consulta }),
});
if (!res.ok) throw new Error(`Overpass: HTTP ${res.status}`);
const { elements } = (await res.json()) as {
  elements: ({ type: "way"; id: number; nodes: number[]; tags: { name: string } } | { type: "node"; id: number; lat: number; lon: number })[];
};

const nodos = new Map<number, { lat: number; lon: number }>();
const nombresPorNodo = new Map<number, Set<string>>();
for (const e of elements) if (e.type === "node") nodos.set(e.id, { lat: e.lat, lon: e.lon });
for (const e of elements) {
  if (e.type !== "way") continue;
  for (const n of e.nodes) {
    const s = nombresPorNodo.get(n) ?? new Set<string>();
    s.add(e.tags.name.trim());
    nombresPorNodo.set(n, s);
  }
}

// Un cruce = un nodo compartido por calles con nombres distintos. Las avenidas con doble calzada
// generan varios nodos por cruce: se agrupan los de un mismo par de calles a menos de 80 m.
const metros = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));
const grupos = new Map<string, { lat: number; lon: number; n: number }[]>();
for (const [id, nombres] of nombresPorNodo) {
  if (nombres.size < 2) continue;
  const p = nodos.get(id);
  if (!p) continue;
  const lista = [...nombres].sort();
  for (let i = 0; i < lista.length; i++) {
    for (let j = i + 1; j < lista.length; j++) {
      const clave = `${lista[i]}|${lista[j]}`;
      const g = grupos.get(clave) ?? [];
      const cerca = g.find((x) => metros(x, p) < 80);
      if (cerca) {
        cerca.lat = (cerca.lat * cerca.n + p.lat) / (cerca.n + 1);
        cerca.lon = (cerca.lon * cerca.n + p.lon) / (cerca.n + 1);
        cerca.n++;
      } else g.push({ ...p, n: 1 });
      grupos.set(clave, g);
    }
  }
}

// Cruces a distinto nivel (puentes, pasos bajo nivel, como Manquehue sobre Kennedy): las calles no
// comparten nodo. Se toman como cruce los nodos de calles con nombre distinto a menos de 25 m.
const CELDA = 0.0003; // ~30 m
const celdas = new Map<string, { id: number; lat: number; lon: number }[]>();
for (const [id, p] of nodos) {
  if (!nombresPorNodo.has(id)) continue;
  const k = `${Math.floor(p.lat / CELDA)}:${Math.floor(p.lon / CELDA)}`;
  (celdas.get(k) ?? celdas.set(k, []).get(k)!).push({ id, ...p });
}
for (const [k, lista] of celdas) {
  const [ci, cj] = k.split(":").map(Number);
  for (const n of lista) {
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (const m of celdas.get(`${ci + di}:${cj + dj}`) ?? []) {
          if (m.id <= n.id || metros(n, m) > 25) continue;
          for (const an of nombresPorNodo.get(n.id)!) {
            for (const bm of nombresPorNodo.get(m.id)!) {
              if (an === bm) continue;
              const [x, y] = [an, bm].sort();
              const clave = `${x}|${y}`;
              const p = { lat: (n.lat + m.lat) / 2, lon: (n.lon + m.lon) / 2 };
              const g = grupos.get(clave) ?? [];
              if (!g.some((q) => metros(q, p) < 80)) g.push({ ...p, n: 1 });
              grupos.set(clave, g);
            }
          }
        }
      }
    }
  }
}

const esquinas: [string, string, number, number, string][] = [];
for (const [clave, puntos] of grupos) {
  const [a, b] = clave.split("|");
  for (const p of puntos) {
    const comuna = comunaDe(p.lon, p.lat);
    if (comuna) esquinas.push([a, b, Math.round(p.lat * 1e5) / 1e5, Math.round(p.lon * 1e5) / 1e5, comuna]);
  }
}
esquinas.sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));

const salida = new URL("../src/esquinas.json", import.meta.url);
await Bun.write(
  salida,
  JSON.stringify({
    fuente: "© colaboradores de OpenStreetMap (ODbL), vía Overpass",
    generado: new Date().toISOString().slice(0, 10),
    comunas: COMUNAS_D23,
    columnas: ["calle_a", "calle_b", "lat", "lon", "comuna"],
    esquinas,
  }),
);
console.log(`${esquinas.length} esquinas en ${COMUNAS_D23.join(", ")} → ${salida.pathname}`);
