// Geometría mínima para los perfiles de zona: punto en polígono, caja y distancia. Dueño: ingesta.
// Coordenadas [lon, lat] (orden GeoJSON).

import type { Coordenada, Poligono } from "../contrato";

/** Punto dentro de un anillo (ray casting). */
function enAnillo(p: Coordenada, anillo: Coordenada[]): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Punto dentro de un polígono con huecos. */
export function enPoligono(p: Coordenada, poligono: Poligono): boolean {
  if (!poligono.length || !enAnillo(p, poligono[0])) return false;
  for (let k = 1; k < poligono.length; k++) if (enAnillo(p, poligono[k])) return false;
  return true;
}

/** Punto dentro de alguno de los polígonos. */
export function enPoligonos(p: Coordenada, poligonos: Poligono[]): boolean {
  return poligonos.some((pol) => enPoligono(p, pol));
}

/** [oeste, sur, este, norte] de una lista de polígonos. */
export function cajaDe(poligonos: Poligono[]): number[] {
  let [o, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const pol of poligonos) {
    for (const [x, y] of pol[0] ?? []) {
      o = Math.min(o, x);
      s = Math.min(s, y);
      e = Math.max(e, x);
      n = Math.max(n, y);
    }
  }
  return [o, s, e, n];
}

/** ¿El punto cae en la caja? */
export function enCaja(p: Coordenada, caja: number[]): boolean {
  return p[0] >= caja[0] && p[0] <= caja[2] && p[1] >= caja[1] && p[1] <= caja[3];
}

/** Distancia en metros (haversine). */
export function distanciaM(a: Coordenada, b: Coordenada): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Redondea a 5 decimales (~1 m), para que el JSON sea más corto. */
export function redondear(p: Coordenada): Coordenada {
  return [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];
}
