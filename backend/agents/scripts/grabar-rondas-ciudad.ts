// Graba la flota de Carabineros del resto de la Región Metropolitana (fuera de D23): una
// radiopatrulla por cuadrante del Plan Cuadrante, con su ronda por calles DENTRO de su cuadrante.
// Sale data/rondas-ciudad.json, que lee src/mundo/flota.ts (FLOTA_CIUDAD).
//
//   bun scripts/grabar-rondas-ciudad.ts <cuadrantes.geojson> [VALHALLA_URL]
//
// <cuadrantes.geojson>: la capa Plan_Cuadrante:plan_cuadrante de IDE Chile (Carabineros de Chile,
// 2018), filtrada a la región (com_codigo LIKE '13%'), en EPSG:4326. Se baja del WFS público:
//   https://geoportal.cl/geoserver/Plan_Cuadrante/wfs?service=WFS&version=1.1.0&request=GetFeature
//     &typeName=Plan_Cuadrante:plan_cuadrante&outputFormat=application/json&srsName=EPSG:4326
//     &CQL_FILTER=com_codigo LIKE '13%'
// Las rutas salen del Valhalla local (`make valhalla`, sobre OpenStreetMap): sin costo.
//
// La ronda: cuatro puntos dentro del cuadrante (norte, oriente, sur y poniente del centro) unidos
// por calles en un circuito cerrado. Las comunas de D23 no entran: su flota sale de dotacion.ts y
// del plan del turno.

import { readFileSync, writeFileSync } from "node:fs";
import { COMUNAS_FLOTA } from "../src/mundo/dotacion";

const [archivo, valhalla = "http://localhost:8002"] = process.argv.slice(2);
if (!archivo) throw new Error("Uso: bun scripts/grabar-rondas-ciudad.ts <cuadrantes.geojson> [VALHALLA_URL]");
const DESTINO = new URL("../data/rondas-ciudad.json", import.meta.url);

type Anillo = number[][];
interface Cuadrante {
  properties: { cua_codigo: string; comuna: string; com_codigo: string; unidad: string; num_cuad: string; cua_descri: string };
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: Anillo[] | Anillo[][] };
}

const capa = JSON.parse(readFileSync(archivo, "utf8")) as { features: Cuadrante[] };

/** El anillo exterior del polígono más grande. */
function anilloMayor(g: Cuadrante["geometry"]): Anillo {
  const polis = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Anillo[][];
  return polis.map((p) => p[0]).sort((a, b) => area(b) - area(a))[0];
}
function area(r: Anillo): number {
  let s = 0;
  for (let i = 0; i < r.length - 1; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return Math.abs(s / 2);
}
function dentro([x, y]: number[], r: Anillo): boolean {
  let d = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
function centroide(r: Anillo): number[] {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < r.length - 1; i++) {
    const f = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
    a += f;
    cx += (r[i][0] + r[i + 1][0]) * f;
    cy += (r[i][1] + r[i + 1][1]) * f;
  }
  const c = [cx / (3 * a), cy / (3 * a)];
  return dentro(c, r) ? c : r[Math.floor(r.length / 2)];
}

/**
 * Cuatro puntos dentro del cuadrante, hacia el norte, oriente, sur y poniente del centro: el 55 %
 * del camino al borde (así la ronda recorre el cuadrante y no se sale). Si las calles los juntan en
 * un mismo punto (cuadrantes rurales con pocas calles), se prueba más afuera y más adentro.
 */
function puntosDeRonda(r: Anillo, fraccion = 0.55): number[][] {
  const c = centroide(r);
  const salida: number[][] = [];
  for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    let borde = 0;
    for (let k = 1; k <= 200; k++) {
      const p = [c[0] + dx * k * 0.0005, c[1] + dy * k * 0.0005];
      if (!dentro(p, r)) break;
      borde = k;
    }
    const k = Math.max(1, Math.round(borde * fraccion));
    salida.push([c[0] + dx * k * 0.0005, c[1] + dy * k * 0.0005]);
  }
  return salida;
}

/** Polilínea codificada de Valhalla (precisión 6) a [lon, lat]. */
function decodificar(texto: string): number[][] {
  const puntos: number[][] = [];
  let i = 0, lat = 0, lon = 0;
  const siguiente = () => {
    let r = 0, s = 0, b: number;
    do {
      b = texto.charCodeAt(i++) - 63;
      r |= (b & 0x1f) << s;
      s += 5;
    } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < texto.length) {
    lat += siguiente();
    lon += siguiente();
    puntos.push([lon / 1e6, lat / 1e6]);
  }
  return puntos;
}

async function circuito(puntos: number[][]): Promise<number[][] | null> {
  const locations = [...puntos, puntos[0]].map(([lon, lat]) => ({ lat, lon, type: "break" }));
  const r = await fetch(`${valhalla}/route`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ locations, costing: "auto" }),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as { trip?: { legs: { shape: string }[] } };
  const linea = j.trip?.legs.flatMap((l) => decodificar(l.shape)) ?? [];
  return linea.length > 1 ? linea : null;
}

/** Douglas-Peucker en grados (suficiente a esta escala): deja la ronda liviana. */
function simplificar(l: number[][], tol = 0.00004): number[][] {
  if (l.length < 3) return l;
  const [a, b] = [l[0], l[l.length - 1]];
  let max = 0, idx = 0;
  for (let i = 1; i < l.length - 1; i++) {
    const [x, y] = l[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const d = dx || dy ? Math.abs(dy * x - dx * y + b[0] * a[1] - b[1] * a[0]) / Math.hypot(dx, dy) : Math.hypot(x - a[0], y - a[1]);
    if (d > max) [max, idx] = [d, i];
  }
  if (max <= tol) return [a, b];
  return [...simplificar(l.slice(0, idx + 1), tol).slice(0, -1), ...simplificar(l.slice(idx), tol)];
}

/** Una ronda más corta que esto no es un circuito (las calles juntaron los cuatro puntos). */
const RONDA_MIN_M = 800;
function largoM(l: number[][]): number {
  let s = 0;
  for (let i = 1; i < l.length; i++) {
    const coslat = Math.cos((l[i][1] * Math.PI) / 180);
    s += Math.hypot((l[i][0] - l[i - 1][0]) * 111_320 * coslat, (l[i][1] - l[i - 1][1]) * 111_320);
  }
  return s;
}

const slug = (t: string) => t.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const redondear = (p: number[]) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];

const fuera = new Set<string>(COMUNAS_FLOTA);
const cuadrantes = capa.features
  .filter((f) => f.properties.com_codigo.startsWith("13") && !fuera.has(f.properties.com_codigo))
  .sort((a, b) => a.properties.com_codigo.localeCompare(b.properties.com_codigo) || a.properties.num_cuad.localeCompare(b.properties.num_cuad, "es", { numeric: true }));

const rondas: { unidad_id: string; comuna: string; nombre: string; cuadrante: string; unidad: string; geometria: number[][] }[] = [];
const sinRuta: string[] = [];
for (const c of cuadrantes) {
  const p = c.properties;
  const anillo = anilloMayor(c.geometry);
  let linea: number[][] | null = null;
  for (const fraccion of [0.55, 0.8, 0.3]) {
    const l = await circuito(puntosDeRonda(anillo, fraccion));
    if (l && largoM(l) >= RONDA_MIN_M) {
      linea = l;
      break;
    }
  }
  const id = `cb-${slug(p.comuna)}-c${slug(p.num_cuad)}`;
  if (!linea) {
    sinRuta.push(id);
    continue;
  }
  rondas.push({
    unidad_id: id,
    comuna: p.com_codigo,
    nombre: `${p.cua_descri} (${p.unidad})`,
    cuadrante: p.num_cuad,
    unidad: p.unidad,
    geometria: simplificar(linea).map(redondear),
  });
}
const ids = new Set(rondas.map((r) => r.unidad_id));
if (ids.size !== rondas.length) throw new Error("IDs repetidos");

writeFileSync(
  DESTINO,
  JSON.stringify(
    {
      fuente:
        "Una radiopatrulla por cuadrante del Plan Cuadrante (capa Plan_Cuadrante de IDE Chile, Carabineros de Chile, 2018). " +
        "Rondas por calles dentro de cada cuadrante: Valhalla sobre OpenStreetMap. Posiciones simuladas.",
      generado_en: new Date().toISOString(),
      rondas,
    },
    null,
    0,
  ),
);
console.log(`${rondas.length} rondas grabadas (${sinRuta.length} sin ruta: ${sinRuta.join(", ") || "ninguna"})`);
