// Geometría simple y hash corto. Puro.
// Coordenadas del contrato: [lon, lat] (orden GeoJSON).

import type { Polilinea, Punto } from "../contrato";

const RADIO_TIERRA_M = 6_371_000;
const RAD = Math.PI / 180;

/** Distancia en metros entre dos puntos (haversine). */
export function distanciaM(a: Punto, b: Punto): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIO_TIERRA_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Distancia en metros de un punto a una polilínea [lon, lat]. Proyección plana local: sirve
 * para distancias de una ciudad. Con una polilínea vacía devuelve Infinity.
 */
export function distanciaAPolilinea(p: Punto, linea: Polilinea): number {
  if (linea.length === 0) return Number.POSITIVE_INFINITY;
  const cosLat = Math.cos(p.lat * RAD);
  const plano = (c: number[]): [number, number] => [
    (c[0] - p.lon) * RAD * RADIO_TIERRA_M * cosLat,
    (c[1] - p.lat) * RAD * RADIO_TIERRA_M,
  ];
  if (linea.length === 1) {
    const [x, y] = plano(linea[0]);
    return Math.hypot(x, y);
  }
  let minimo = Number.POSITIVE_INFINITY;
  for (let i = 0; i < linea.length - 1; i++) {
    const [ax, ay] = plano(linea[i]);
    const [bx, by] = plano(linea[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const largo2 = dx * dx + dy * dy;
    const t = largo2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / largo2));
    minimo = Math.min(minimo, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return minimo;
}

/** Largo de una polilínea [lon, lat] en metros. */
export function largoPolilinea(linea: Polilinea): number {
  let total = 0;
  for (let i = 1; i < linea.length; i++) {
    total += distanciaM({ lon: linea[i - 1][0], lat: linea[i - 1][1] }, { lon: linea[i][0], lat: linea[i][1] });
  }
  return total;
}

/**
 * Punto a `metros` del inicio de la polilínea, siguiendo su trazado. Se acota al inicio y al
 * final. Null si la polilínea está vacía.
 */
export function puntoALoLargo(linea: Polilinea, metros: number): Punto | null {
  if (linea.length === 0) return null;
  const punto = (c: number[]): Punto => ({ lon: c[0], lat: c[1] });
  if (linea.length === 1 || metros <= 0) return punto(linea[0]);
  let recorrido = 0;
  for (let i = 1; i < linea.length; i++) {
    const a = punto(linea[i - 1]);
    const b = punto(linea[i]);
    const tramo = distanciaM(a, b);
    if (tramo > 0 && recorrido + tramo >= metros) {
      const f = (metros - recorrido) / tramo;
      return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
    }
    recorrido += tramo;
  }
  return punto(linea[linea.length - 1]);
}

/**
 * Sector de una grilla de `tamanoM` metros. Sirve mientras los perfiles de zona no entreguen
 * sectores. Null si no hay coordenadas.
 */
export function sectorGrilla(lat: number | null, lon: number | null, tamanoM: number): string | null {
  if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const pasoLat = tamanoM / (RAD * RADIO_TIERRA_M);
  const pasoLon = pasoLat / Math.cos(lat * RAD);
  return `g${Math.floor(lat / pasoLat)}_${Math.floor(lon / pasoLon)}`;
}

/** Hash corto y determinista (FNV-1a, 32 bits, base 36). Para IDs estables en replay. */
export function hashCorto(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).padStart(7, "0");
}
