// La grilla es un quadtree sobre el bbox. Cada celda es un cuadrado y se consulta con su
// circunradio, así las 4 hijas cubren el padre exacto (el esquema del recolector Python dejaba
// agujeros porque ponía los centros a 0,6 radios).
//
// El feed devuelve los 300 más nuevos de un punto. Una celda puede estar tapando historia solo
// si vuelve el tope **y** su reporte más viejo es más nuevo que la última vez que se miró: si no,
// los 300 cubren todo lo que pasó desde la pasada anterior y no hace falta partirla.

import type { Cfg } from "./config";

export const TOPE_API = 300;

export interface Celda {
  id: string;
  x: number;
  y: number;
  depth: number;
  lat: number;
  lng: number;
  /** Circunradio del cuadrado: lo que se le pide a la API. */
  r: number;
  /** ms desde epoch en que toca mirarla. */
  due: number;
  /** ms de la última respuesta buena; 0 si nunca. */
  ultimaOk: number;
  sat: number;
  /** Saturada en el piso: no se puede partir más. */
  enSuelo: number;
  hits: number;
}

const ladoDe = (r: number) => r * Math.SQRT2;
const gradosLat = (metros: number) => metros / 111_320;

function gradosLng(metros: number, lat: number) {
  return metros / (111_320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.2));
}

function celda(x: number, y: number, depth: number, lat: number, lng: number, r: number, ahora: number): Celda {
  return {
    id: `${depth}/${x}/${y}`,
    x,
    y,
    depth,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    r,
    due: ahora,
    ultimaOk: 0,
    sat: 0,
    enSuelo: 0,
    hits: 0,
  };
}

/** Raíces del quadtree: cubren el bbox con el RADIO_INICIAL. */
export function semillar(bbox: Cfg["bbox"], radio: number, ahora = Date.now()): Celda[] {
  const [minLat, minLng, maxLat, maxLng] = bbox;
  const lado = ladoDe(radio);
  const pasoLat = gradosLat(lado);
  const celdaLat = semillarEje(minLat, maxLat, pasoLat);
  const celdas: Celda[] = [];
  for (let iy = 0; iy < celdaLat.length; iy++) {
    const lat = celdaLat[iy];
    const pasoLng = gradosLng(lado, lat);
    const celdaLng = semillarEje(minLng, maxLng, pasoLng);
    for (let ix = 0; ix < celdaLng.length; ix++) {
      celdas.push(celda(ix, iy, 0, lat, celdaLng[ix], radio, ahora));
    }
  }
  return celdas;
}

/** Centros de una fila/columna, alineados al borde para que no se corran entre reinicios. */
function semillarEje(min: number, max: number, paso: number): number[] {
  const salida: number[] = [];
  for (let v = min + paso / 2; v < max + paso / 2; v += paso) if (v - paso / 2 < max) salida.push(v);
  return salida;
}

/** Las 4 hijas que cubren la celda, podadas si su cuadrado no toca el bbox. */
export function hijos(c: Celda, cfg: Cfg, ahora: number): Celda[] {
  const r = c.r / 2;
  if (r < cfg.radioPiso || c.depth + 1 > cfg.profundidadMax) return [];
  const [minLat, minLng, maxLat, maxLng] = cfg.bbox;
  const lado = ladoDe(c.r);
  const dLat = gradosLat(lado) / 4;
  const dLng = gradosLng(lado, c.lat) / 4;
  const mitad = ladoDe(r) / 2;
  const salida: Celda[] = [];
  for (const [dy, dx] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    const lat = c.lat + dy * dLat;
    const lng = c.lng + dx * dLng;
    const tocaLat = lat + gradosLat(mitad) >= minLat && lat - gradosLat(mitad) <= maxLat;
    const tocaLng = lng + gradosLng(mitad, lat) >= minLng && lng - gradosLng(mitad, lat) <= maxLng;
    if (!tocaLat || !tocaLng) continue;
    salida.push(celda(c.x * 2 + (dx > 0 ? 1 : 0), c.y * 2 + (dy > 0 ? 1 : 0), c.depth + 1, lat, lng, r, ahora));
  }
  return salida;
}

/** `createdAt` más viejo de la respuesta: el que dice si los 300 tapan historia. */
export function masViejo(fechas: (string | undefined)[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const f of fechas) {
    if (!f) continue;
    const ms = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(f) ? f : `${f.trim().replace(" ", "T")}Z`);
    if (Number.isFinite(ms) && ms < min) min = ms;
  }
  return Number.isFinite(min) ? min : 0;
}

/**
 * Solo si los 300 tapan historia. La primera vez no se parte a ciegas: se compara contra
 * "ahora menos el intervalo", así una celda llena de un barrio tranquilo no se abre en 4.
 */
export function debeSubdividir(c: Celda, n: number, viejo: number, ahora: number, intervaloMs: number): boolean {
  if (n < TOPE_API) return false;
  const desde = c.ultimaOk || ahora - intervaloMs;
  return viejo > desde;
}

export function intervalo(c: Celda, cfg: Cfg): number {
  return Math.max(cfg.intervaloMinMs, Math.round(cfg.intervaloMs / 2 ** c.depth));
}

/** Estado nuevo de la celda después de una respuesta. */
export function nuevoEstado(c: Celda, cfg: Cfg, ahora: number, n: number, viejo: number, partida: boolean): Celda {
  const sat = n >= TOPE_API;
  const enElTope = c.r <= cfg.radioPiso || c.depth >= cfg.profundidadMax;
  const enSuelo = sat && !partida && enElTope ? 1 : 0;
  return {
    ...c,
    hits: c.hits + n,
    sat: sat ? 1 : 0,
    enSuelo: sat ? Math.max(c.enSuelo, enSuelo) : 0,
    ultimaOk: ahora,
    due: ahora + intervalo(c, cfg),
  };
}

/** Veces el intervalo que se deja en paz a un padre ya cubierto por sus hijas. */
export const ESPERA_PADRE = 6;

/** Estaciona un padre partido: si no entraron todas las hijas, sigue siendo él el que cubre. */
export function estacionar(c: Celda, completo: boolean, cfg: Cfg, ahora: number): number {
  return completo ? ahora + intervalo(c, cfg) * ESPERA_PADRE : c.due;
}

export function resumenCeldas(celdas: Pick<Celda, "sat" | "enSuelo" | "depth">[]) {
  let porProfundidad: Record<number, number> = {};
  let saturadas = 0;
  let enSuelo = 0;
  for (const c of celdas) {
    porProfundidad[c.depth] = (porProfundidad[c.depth] ?? 0) + 1;
    if (c.sat) saturadas++;
    if (c.enSuelo) enSuelo++;
  }
  return { total: celdas.length, saturadas, enSuelo, porProfundidad };
}
