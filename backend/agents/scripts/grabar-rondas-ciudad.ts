// Graba las rondas de Carabineros en el resto de Santiago (fuera de las comunas de D23):
// dos móviles por comuna urbana, cada uno con su circuito por calles reales.
//
//   bun scripts/grabar-rondas-ciudad.ts
//
// Para cada comuna se toman puntos dentro de su límite (shared/tactico/comunas.json), se parten
// en dos mitades por su eje más largo y, en el centro de cada mitad, un cuadrado de cuatro
// esquinas que se recorre por calles con el enrutador público de OSRM (OpenStreetMap). La
// geometría queda en data/rondas-ciudad.json: el mundo vivo no consulta nada al correr.
// Solo se mandan coordenadas de esquinas; nada de personas.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import limites from "../../shared/tactico/comunas.json";

type Punto = [number, number];
type Anillo = Punto[];

/** Provincia de Santiago (131xx) más Puente Alto y San Bernardo, sin las comunas de D23. */
const D23 = new Set(["13114", "13132", "13115", "13123"]);
const EXTRA = new Set(["13201", "13401"]);
const OSRM = "https://router.project-osrm.org/route/v1/driving";
const MAX_PUNTOS = 150;
/** Una ronda más larga que esto se desvió (zona rural, autopista): se reintenta más chica. */
const MAX_LARGO_M = 15_000;
const SALIDA = join(dirname(fileURLToPath(import.meta.url)), "../data/rondas-ciudad.json");

interface Feature {
  properties: { codigo: string; nombre: string };
  geometry: { type: "Polygon"; coordinates: Anillo[] } | { type: "MultiPolygon"; coordinates: Anillo[][] };
}

const poligonos = (f: Feature): Anillo[][] => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates);

function enAnillo([x, y]: Punto, anillo: Anillo): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

const dentroDe = (p: Punto, f: Feature) => poligonos(f).some(([ext, ...hoyos]) => enAnillo(p, ext) && !hoyos.some((h) => enAnillo(p, h)));

/** Metros por grado en Santiago. */
const M_LAT = 110_950;
const M_LON = 93_300;

/** Puntos de una grilla de ~150 m dentro de la comuna. */
function muestra(f: Feature): Punto[] {
  const todos = poligonos(f).flat(2);
  const xs = todos.map((p) => p[0]);
  const ys = todos.map((p) => p[1]);
  const pasoX = 150 / M_LON;
  const pasoY = 150 / M_LAT;
  const salida: Punto[] = [];
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += pasoX) {
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += pasoY) if (dentroDe([x, y], f)) salida.push([x, y]);
  }
  return salida;
}

const media = (ps: Punto[]): Punto => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];

/** Dos centros: la comuna partida en dos por su eje más largo. */
function dosCentros(ps: Punto[]): { centro: Punto; area_m2: number }[] {
  const ancho = (Math.max(...ps.map((p) => p[0])) - Math.min(...ps.map((p) => p[0]))) * M_LON;
  const alto = (Math.max(...ps.map((p) => p[1])) - Math.min(...ps.map((p) => p[1]))) * M_LAT;
  const eje = ancho >= alto ? 0 : 1;
  const orden = [...ps].sort((a, b) => a[eje] - b[eje]);
  const mitad = Math.floor(orden.length / 2);
  return [orden.slice(0, mitad), orden.slice(mitad)].map((parte) => {
    // El punto de la muestra más cercano a la media: siempre dentro de la comuna.
    const m = media(parte);
    const centro = parte.reduce((a, b) => (Math.hypot(a[0] - m[0], a[1] - m[1]) <= Math.hypot(b[0] - m[0], b[1] - m[1]) ? a : b));
    return { centro, area_m2: parte.length * 150 * 150 };
  });
}

/** Cuatro esquinas alrededor del centro, dentro de la comuna (se acercan al centro si quedan fuera). */
function esquinas(centro: Punto, radio: number, f: Feature): Punto[] {
  return [45, 135, 225, 315].map((g) => {
    const a = (g * Math.PI) / 180;
    for (let r = radio; r >= 120; r *= 0.75) {
      const p: Punto = [centro[0] + (Math.cos(a) * r) / M_LON, centro[1] + (Math.sin(a) * r) / M_LAT];
      if (dentroDe(p, f)) return p;
    }
    return centro;
  });
}

async function porCalles(puntos: Punto[]): Promise<Punto[]> {
  const ruta = [...puntos, puntos[0]].map((p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`).join(";");
  for (let intento = 0; intento < 4; intento++) {
    const r = await fetch(`${OSRM}/${ruta}?overview=full&geometries=geojson`);
    if (r.ok) {
      const j = (await r.json()) as { code: string; routes?: { geometry: { coordinates: Punto[] } }[] };
      if (j.code === "Ok" && j.routes?.[0]) return j.routes[0].geometry.coordinates;
    }
    await dormir(2000 * (intento + 1));
  }
  throw new Error(`OSRM no respondió para ${ruta}`);
}

const largoM = (l: Punto[]) => l.slice(1).reduce((s, p, i) => s + Math.hypot((p[0] - l[i][0]) * M_LON, (p[1] - l[i][1]) * M_LAT), 0);

/** La ronda alrededor del centro; si sale muy larga, con un cuadrado más chico. Null si ni así. */
async function rondaEn(centro: Punto, area_m2: number, f: Feature): Promise<Punto[] | null> {
  let radio = Math.min(1100, Math.max(450, 0.3 * Math.sqrt(area_m2)));
  for (;;) {
    const linea = await porCalles(esquinas(centro, radio, f));
    if (largoM(linea) <= MAX_LARGO_M) return linea;
    if (radio <= 250) return null;
    radio *= 0.6;
    await dormir(1100);
  }
}

/**
 * La ronda de una mitad de la comuna. Si el centro cae en cerros o zona rural (la ronda se
 * desvía), se corre hacia el centro de la comuna, en pasos, hasta que quede corta.
 */
async function ronda(centro: Punto, area_m2: number, f: Feature, comuna: Punto[]): Promise<Punto[]> {
  const m = media(comuna);
  for (const k of [0, 0.35, 0.7, 1]) {
    const objetivo: Punto = [centro[0] + (m[0] - centro[0]) * k, centro[1] + (m[1] - centro[1]) * k];
    // El punto de la muestra más cercano: siempre dentro de la comuna.
    const c = comuna.reduce((a, b) => (Math.hypot(a[0] - objetivo[0], a[1] - objetivo[1]) <= Math.hypot(b[0] - objetivo[0], b[1] - objetivo[1]) ? a : b));
    const linea = await rondaEn(c, area_m2, f);
    if (linea) return linea;
    await dormir(1100);
  }
  throw new Error(`${f.properties.nombre}: ninguna ronda quedó bajo ${MAX_LARGO_M / 1000} km`);
}

function simplificar(linea: Punto[]): Punto[] {
  const paso = Math.max(1, Math.ceil(linea.length / (MAX_PUNTOS - 1)));
  const salida = linea.filter((_, i) => i % paso === 0);
  if (salida.at(-1) !== linea.at(-1)) salida.push(linea.at(-1)!);
  return salida.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

const sinTildes = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Sigla corta y única: iniciales si son varias palabras, si no las primeras letras. */
function sigla(nombre: string, usadas: Set<string>): string {
  const palabras = sinTildes(nombre).split(/[^a-z]+/).filter(Boolean);
  const base = palabras.length > 1 ? palabras.map((p) => p[0]).join("") : palabras[0].slice(0, 4);
  let s = base;
  for (let n = 1; usadas.has(s); n++) s = base + (palabras.at(-1) ?? "").slice(1, 1 + n);
  usadas.add(s);
  return s;
}

const features = (limites as unknown as { features: Feature[] }).features
  .filter((f) => (f.properties.codigo.startsWith("131") && !D23.has(f.properties.codigo)) || EXTRA.has(f.properties.codigo))
  .sort((a, b) => a.properties.codigo.localeCompare(b.properties.codigo));

const usadas = new Set<string>();
const rondas: { unidad_id: string; comuna: string; nombre: string; geometria: Punto[] }[] = [];
for (const f of features) {
  const s = sigla(f.properties.nombre, usadas);
  const puntos = muestra(f);
  const centros = dosCentros(puntos);
  for (const [n, c] of centros.entries()) {
    const linea = simplificar(await ronda(c.centro, c.area_m2, f, puntos));
    rondas.push({ unidad_id: `cb-${s}${n + 1}`, comuna: f.properties.codigo, nombre: f.properties.nombre, geometria: linea });
    console.log(`${f.properties.nombre}: cb-${s}${n + 1}, ${linea.length} puntos`);
    await dormir(1100); // el servidor público pide no más de una consulta por segundo
  }
}

writeFileSync(
  SALIDA,
  `${JSON.stringify(
    {
      fuente: "Rutas: OSRM (router.project-osrm.org) sobre OpenStreetMap. Límites comunales: shared/tactico/comunas.json",
      generado_en: new Date().toISOString(),
      rondas,
    },
    null,
    0,
  )}\n`,
);
console.log(`${rondas.length} rondas en ${SALIDA}`);
