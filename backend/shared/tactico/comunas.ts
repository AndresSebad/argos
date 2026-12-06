// Comuna de un punto (point-in-polygon) con los límites de la BCN. Copia de
// backend/mcp/ui/geo/comunas.json (sin modificar el original). Sirve para todas las comunas.

import type { CentralId, CodigoComuna, Coordenada, Polilinea } from "./tipos";
import datos from "./comunas.json";
import { distanciaM, interpolar, puntoEnPoligono, sinRepetidos } from "./geo";

interface ComunaGeo {
  codigo: CodigoComuna;
  nombre: string;
  poligono: Coordenada[][];
  /** [minLon, minLat, maxLon, maxLat] para descartar rápido. */
  caja: [number, number, number, number];
}

function caja(poligono: Coordenada[][]): [number, number, number, number] {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of poligono[0]) {
    minLon = Math.min(minLon, lon);
    minLat = Math.min(minLat, lat);
    maxLon = Math.max(maxLon, lon);
    maxLat = Math.max(maxLat, lat);
  }
  return [minLon, minLat, maxLon, maxLat];
}

const COMUNAS: ComunaGeo[] = (datos.features as { properties: { codigo: string; nombre: string }; geometry: { coordinates: number[][][] } }[]).map(
  (f) => ({
    codigo: f.properties.codigo,
    nombre: f.properties.nombre,
    poligono: f.geometry.coordinates,
    caja: caja(f.geometry.coordinates),
  }),
);

/** Código de la comuna que contiene el punto, o null si cae fuera de todas. */
export function comunaDe(p: Coordenada): CodigoComuna | null {
  for (const c of COMUNAS) {
    const [a, b, x, y] = c.caja;
    if (p[0] < a || p[0] > x || p[1] < b || p[1] > y) continue;
    if (puntoEnPoligono(p, c.poligono)) return c.codigo;
  }
  return null;
}

/** Nombre de una comuna por su código ("13132" → "Vitacura"). */
export function nombreComuna(codigo: CodigoComuna | null): string {
  if (!codigo) return "fuera de las comunas conocidas";
  return COMUNAS.find((c) => c.codigo === codigo)?.nombre ?? codigo;
}

/**
 * Punto donde cambia la comuna entre a y b (bisección sobre la recta). Null si a y b están en
 * la misma comuna. Precisión de unos 5 m.
 */
export function puntoDeCruce(a: Coordenada, b: Coordenada): Coordenada | null {
  const ca = comunaDe(a);
  if (ca === comunaDe(b)) return null;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20 && distanciaM(interpolar(a, b, lo), interpolar(a, b, hi)) > 5; i++) {
    const m = (lo + hi) / 2;
    if (comunaDe(interpolar(a, b, m)) === ca) lo = m;
    else hi = m;
  }
  return interpolar(a, b, hi);
}

/** Un tramo de polilínea dentro de una sola comuna. */
export interface TramoComuna {
  comuna: CodigoComuna | null;
  linea: Polilinea;
  /** Metros desde el inicio de la polilínea hasta el inicio del tramo. */
  desde_m: number;
  hasta_m: number;
}

/**
 * Corta una polilínea por comuna, en orden de recorrido. Antes densifica cada segmento cada
 * `paso_m` metros para no saltarse comunas angostas.
 */
export function tramosPorComuna(linea: Polilinea, paso_m = 100, min_tramo_m = 500): TramoComuna[] {
  if (linea.length === 0) return [];
  const tramos: TramoComuna[] = [];
  let actual: TramoComuna = { comuna: comunaDe(linea[0]), linea: [linea[0]], desde_m: 0, hasta_m: 0 };
  let metros = 0;
  let previo = linea[0];
  for (let i = 1; i < linea.length; i++) {
    const a = linea[i - 1];
    const b = linea[i];
    const n = Math.max(1, Math.ceil(distanciaM(a, b) / paso_m));
    for (let k = 1; k <= n; k++) {
      const p = k === n ? b : interpolar(a, b, k / n);
      const c = comunaDe(p);
      if (c !== actual.comuna) {
        const cruce = puntoDeCruce(previo, p) ?? p;
        const hastaCruce = metros + distanciaM(previo, cruce);
        actual.linea.push(cruce);
        actual.hasta_m = hastaCruce;
        tramos.push(actual);
        actual = { comuna: c, linea: [cruce], desde_m: hastaCruce, hasta_m: hastaCruce };
      }
      if (k === n) actual.linea.push(p);
      metros += distanciaM(previo, p);
      previo = p;
    }
  }
  actual.hasta_m = metros;
  tramos.push(actual);
  return suavizar(tramos, min_tramo_m);
}

/**
 * Une los tramos más cortos que `min_m` con su vecino. Pasa cuando la vía es el límite
 * comunal (Av. Kennedy entre Las Condes y Vitacura): la línea salta de un lado al otro.
 */
function suavizar(tramos: TramoComuna[], min_m: number): TramoComuna[] {
  const lista = tramos.map((t) => ({ ...t, linea: [...t.linea] }));
  for (let guardia = 0; guardia < 1000 && lista.length > 1; guardia++) {
    let i = -1;
    let menor = min_m;
    lista.forEach((t, k) => {
      if (t.hasta_m - t.desde_m < menor) {
        menor = t.hasta_m - t.desde_m;
        i = k;
      }
    });
    if (i < 0) break;
    const t = lista[i];
    if (i > 0) {
      const previo = lista[i - 1];
      previo.linea.push(...t.linea);
      previo.hasta_m = t.hasta_m;
    } else {
      const siguiente = lista[1];
      siguiente.linea = [...t.linea, ...siguiente.linea];
      siguiente.desde_m = t.desde_m;
    }
    lista.splice(i, 1);
    // Une vecinos de la misma comuna.
    for (let k = lista.length - 1; k > 0; k--) {
      if (lista[k].comuna === lista[k - 1].comuna) {
        lista[k - 1].linea.push(...lista[k].linea);
        lista[k - 1].hasta_m = lista[k].hasta_m;
        lista.splice(k, 1);
      }
    }
  }
  for (const t of lista) t.linea = sinRepetidos(t.linea);
  return lista.filter((t) => t.linea.length >= 2 || lista.length === 1);
}

/** Central municipal de una comuna: "municipal-<código>". */
export function idCentralMunicipal(comuna: CodigoComuna): CentralId {
  return `municipal-${comuna}`;
}

/** Comuna de una central municipal, o null si no es municipal. */
export function comunaDeCentral(central: CentralId): CodigoComuna | null {
  return central.startsWith("municipal-") ? central.slice("municipal-".length) : null;
}
