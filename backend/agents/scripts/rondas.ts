// Graba el trazado por calles de cada ronda (D27) con Mapbox Directions.
//
//   bun scripts/rondas.ts
//
// Lee data/rondas/rondas.json, pide el bucle esquina 1 → … → esquina N → esquina 1
// (driving, geometries=geojson, overview=full), lo simplifica a ~15 m (máx. 200 puntos) y escribe
// data/rondas/trazados.json. Token: MAPBOX_TOKEN del entorno o el público (pk.) de
// backend/mcp/wrangler.jsonc. Con el archivo grabado, el mundo vivo corre sin red.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { simplificarHasta, trazado, type Punto, type Trazado } from "../src/mundo/geo";
import type { ArchivoRondas, ArchivoTrazados } from "../src/mundo/rondas";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const RONDAS = resolve(AQUI, "../data/rondas/rondas.json");
const TRAZADOS = resolve(AQUI, "../data/rondas/trazados.json");
const WRANGLER_MCP = resolve(AQUI, "../../mcp/wrangler.jsonc");
const TOLERANCIA_M = 15;
const MAX_PUNTOS = 200;

function token(): string {
  if (process.env.MAPBOX_TOKEN) return process.env.MAPBOX_TOKEN;
  const texto = existsSync(WRANGLER_MCP) ? readFileSync(WRANGLER_MCP, "utf8") : "";
  const m = /"MAPBOX_TOKEN"\s*:\s*"(pk\.[^"]+)"/.exec(texto);
  if (!m) throw new Error("Falta MAPBOX_TOKEN (entorno o vars de backend/mcp/wrangler.jsonc).");
  return m[1];
}

async function bucle(esquinas: { lat: number; lon: number }[], tk: string): Promise<Trazado> {
  const pasos = [...esquinas, esquinas[0]].map((e) => `${e.lon},${e.lat}`).join(";");
  const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${pasos}?geometries=geojson&overview=full&access_token=${tk}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Mapbox respondió ${r.status}`);
  const d = (await r.json()) as { routes?: { geometry: { coordinates: Punto[] } }[] };
  const linea = d.routes?.[0]?.geometry.coordinates;
  if (!linea?.length) throw new Error("Mapbox no devolvió ruta");
  const puntos = simplificarHasta(linea.map(([lon, lat]) => [round(lon), round(lat)] as Punto), TOLERANCIA_M, MAX_PUNTOS);
  // Cierra el bucle: el último punto es el primero, así el módulo del largo no salta.
  const [a, b] = [puntos[0], puntos[puntos.length - 1]];
  if (a[0] !== b[0] || a[1] !== b[1]) puntos.push([a[0], a[1]]);
  return trazado(puntos);
}

const round = (x: number) => Math.round(x * 1e6) / 1e6;

const archivo = JSON.parse(readFileSync(RONDAS, "utf8")) as ArchivoRondas;
const tk = token();
const trazados: Record<string, Trazado> = {};
for (const ronda of archivo.rondas) {
  const t = await bucle(ronda.esquinas, tk);
  trazados[ronda.unidad] = t;
  console.log(`${ronda.unidad}: ${t.puntos.length} puntos, ${Math.round(t.largo_m)} m`);
}
const salida: ArchivoTrazados = {
  fuente: "Mapbox Directions (driving) sobre las esquinas de rondas.json; rondas simuladas",
  tolerancia_m: TOLERANCIA_M,
  trazados,
};
writeFileSync(TRAZADOS, JSON.stringify(salida) + "\n");
console.log(`Escrito ${TRAZADOS}`);
