// Graba la ronda por calles de cada sector del mundo vivo: un circuito cerrado de Mapbox
// Directions por cuatro puntos alrededor del centro del sector (norte, oriente, sur, poniente).
// Así los móviles patrullan las calles de su barrio y no solo las avenidas de la red troncal.
// Se graba una vez (data/rondas.json): la demo no llama a Mapbox para las rondas.
//
//   MAPBOX_TOKEN=pk... bun scripts/grabar-rondas.ts
//
// Sectores: las unidades vecinales del plan del turno (data/planes/) y los sectores fijos de
// las comunas sin plan (src/mundo/dotacion.ts).

import { writeFileSync } from "node:fs";
import { destino, largoM } from "../../shared/tactico/geo";
import { SECTORES_SIN_PLAN } from "../src/mundo/dotacion";
import { PLAN_TURNO } from "../src/mundo/flota";

const TOKEN = process.env.MAPBOX_TOKEN;
if (!TOKEN) throw new Error("Falta MAPBOX_TOKEN");
const DESTINO = new URL("../data/rondas.json", import.meta.url);
/**
 * Distancia del centro a cada punto del circuito, metros. Si un punto cae en una autopista,
 * Mapbox da un rodeo enorme: se reintenta más cerca del centro hasta que la ronda mida
 * LARGO_MAX_M o menos (si ninguna, queda la más corta).
 */
const RADIOS_M = [350, 250, 180, 120];
const LARGO_MAX_M = 8000;

const sectores = [
  ...PLAN_TURNO.comunas.flatMap((c) => c.plan.zonas.flatMap((z) => (z.centro ? [{ id: z.id, centro: z.centro }] : []))),
  ...Object.values(SECTORES_SIN_PLAN).flatMap((l) => l.map((s) => ({ id: s.id, centro: s.centro }))),
];

const redondear = (x: number) => Math.round(x * 1e6) / 1e6;
const rondas: Record<string, { geometria: number[][]; largo_m: number }> = {};
async function circuito(centro: number[], radio: number): Promise<number[][]> {
  const vertices = [0, 90, 180, 270, 0].map((r) => destino(centro, r, radio));
  const coords = vertices.map((c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(";");
  const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${coords}?geometries=geojson&overview=full&access_token=${TOKEN}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const cuerpo = (await r.json()) as { routes?: { geometry: { coordinates: number[][] } }[] };
  const geometria = cuerpo.routes?.[0]?.geometry.coordinates.map((c) => [redondear(c[0]), redondear(c[1])]);
  if (!geometria || geometria.length < 2) throw new Error("Mapbox no devolvió ruta");
  return geometria;
}

for (const s of sectores) {
  let mejor: { geometria: number[][]; largo_m: number; radio: number } | null = null;
  for (const radio of RADIOS_M) {
    const geometria = await circuito(s.centro, radio);
    const largo_m = Math.round(largoM(geometria));
    if (!mejor || largo_m < mejor.largo_m) mejor = { geometria, largo_m, radio };
    if (largo_m <= LARGO_MAX_M) break;
  }
  rondas[s.id] = { geometria: mejor!.geometria, largo_m: mejor!.largo_m };
  console.log(`${s.id}: ${mejor!.largo_m} m, radio ${mejor!.radio} m, ${mejor!.geometria.length} puntos`);
}

writeFileSync(
  DESTINO,
  `${JSON.stringify({ fuente: "Mapbox Directions (driving), © Mapbox, © OpenStreetMap", radios_m: RADIOS_M, grabado_en: new Date().toISOString(), rondas })}\n`,
);
console.log(`${sectores.length} rondas grabadas en ${DESTINO.pathname}`);
