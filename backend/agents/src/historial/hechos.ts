// Historial de hechos (#26). Dueño: historial.
//
// Lee la tabla `hechos` de D1 (la llena ingest: prensa, fuentes web y redes, sin verificar) cerca
// del origen de un incidente y la entrega de dos formas:
// - `aHistorial`: los hechos parecidos para el término historial del motor de rutas (D26). El
//   motor no lee D1: los recibe como argumento.
// - `capaPuntosCalientes`: la capa de la vista del caso, agrupada por coordenada, con fuente y
//   período explícitos.
//
// Solo hechos con un punto propio (precisión mejor que "comuna": esquina, calle, sector, hito o
// fuente). Un hecho de precisión "comuna" tiene el centro de la comuna, no el lugar.
// Sin tabla, sin columnas de ubicación o sin binding: lista vacía, y el historial vale 0.
// Nunca sale el título, el texto ni el enlace: solo tipo, fecha y punto.

import { CONFIG } from "../config";
import type { CapaPuntosCalientes, TipoIncidente } from "../contrato";
import { distanciaM } from "../../../shared/tactico/geo";
import type { HechoHistorial } from "../tactico";

export const FUENTE_HECHOS =
  "Publicaciones recolectadas por ingest (prensa, fuentes web y redes sociales), sin verificar. " +
  "Ubicación: lugar de la nota geocodificado con © OpenStreetMap (Nominatim), ~100 m";

export const LIMITES_HECHOS =
  "Publicaciones sin verificar, no delitos confirmados: no sumar con las cifras de Carabineros. " +
  "Solo hechos con punto propio (esquina, calle, sector o hito), no los ubicados en el centro de la comuna. " +
  "Sin accidentes ni incendios. Coordenadas con 3 decimales (~100 m); un punto agrupa los hechos de esa coordenada. " +
  "Es contexto del lugar, no una señal del incidente.";

/** Una fila de `hechos` con punto (lo que se lee de D1). */
export interface FilaHecho {
  item_id: string;
  tipo: string;
  /** Fecha ISO del hecho. */
  fecha: string;
  lat: number;
  lon: number;
  precision: string | null;
}

/** Dónde y cuándo buscar: el origen del incidente y su hora. */
export interface ConsultaHechos {
  lat: number;
  lon: number;
  /** Hora ISO del origen: la ventana es [hasta - dias, hasta]. */
  hasta: string;
  dias?: number;
  radio_m?: number;
}

/** Lo mínimo de D1 que se usa (para probar sin Worker). */
export interface BaseHechos {
  prepare(sql: string): { bind(...valores: unknown[]): { all<T>(): Promise<{ results: T[] }> } };
}

const DIA_MS = 86_400_000;
const M_POR_GRADO_LAT = 111_320;

/** Ventana de la consulta: desde y hasta en ISO. Null si `hasta` no es una hora válida. */
export function ventana(c: Pick<ConsultaHechos, "hasta" | "dias">): { desde: string; hasta: string } | null {
  const fin = Date.parse(c.hasta);
  if (Number.isNaN(fin)) return null;
  const dias = c.dias ?? CONFIG.historial.dias;
  return { desde: new Date(fin - dias * DIA_MS).toISOString(), hasta: new Date(fin).toISOString() };
}

/** Caja lat/lon que contiene el círculo del radio (para filtrar en SQL). */
function caja(lat: number, lon: number, radio_m: number) {
  const dLat = radio_m / M_POR_GRADO_LAT;
  const dLon = radio_m / (M_POR_GRADO_LAT * Math.cos((lat * Math.PI) / 180));
  return { latMin: lat - dLat, latMax: lat + dLat, lonMin: lon - dLon, lonMax: lon + dLon };
}

const esPreciso = (p: string | null | undefined) => !!p && p !== "comuna";

/**
 * Filtro exacto en memoria (puro): precisión mejor que comuna, delitos, dentro del radio y de la
 * ventana, uno por suceso (item_id; queda el más reciente). Ordenados del más reciente al más antiguo.
 */
export function filtrarHechos(filas: readonly FilaHecho[], c: ConsultaHechos): FilaHecho[] {
  const v = ventana(c);
  if (!v) return [];
  const desde = Date.parse(v.desde);
  const hasta = Date.parse(v.hasta);
  const radio = c.radio_m ?? CONFIG.historial.radio_m;
  const noDelitos = new Set(CONFIG.historial.no_delitos);
  const vistos = new Set<string>();
  return [...filas]
    .filter((f) => Number.isFinite(f.lat) && Number.isFinite(f.lon) && esPreciso(f.precision) && !noDelitos.has(f.tipo))
    .filter((f) => {
      const t = Date.parse(f.fecha);
      return !Number.isNaN(t) && t >= desde && t <= hasta;
    })
    .filter((f) => distanciaM([c.lon, c.lat], [f.lon, f.lat]) <= radio)
    .sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha) || (a.item_id < b.item_id ? -1 : 1))
    .filter((f) => !vistos.has(f.item_id) && !!vistos.add(f.item_id));
}

const SQL_HECHOS = (noDelitos: number) =>
  `SELECT item_id, tipo, fecha, lat, lon, precision FROM hechos
   WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?
     AND precision IS NOT NULL AND precision != 'comuna'
     AND substr(fecha, 1, 10) >= ? AND substr(fecha, 1, 10) <= ?
     ${noDelitos ? `AND tipo NOT IN (${Array.from({ length: noDelitos }, () => "?").join(", ")})` : ""}
   ORDER BY fecha DESC LIMIT ?`;

const cache = new Map<string, { hasta: number; filas: FilaHecho[] }>();

/** Para pruebas: vacía la caché de lecturas. */
export function vaciarCacheHechos(): void {
  cache.clear();
}

/**
 * Hechos con punto propio cerca del origen, en la ventana [hasta - dias, hasta]. Nunca falla: sin
 * binding, sin tabla o sin columnas de ubicación devuelve [] (el historial vale 0).
 * Reusa la lectura `CONFIG.historial.cache_s` segundos en el mismo isolate.
 */
export async function leerHechosCerca(db: BaseHechos | null | undefined, c: ConsultaHechos, ahoraMs = Date.now()): Promise<FilaHecho[]> {
  const v = ventana(c);
  if (!db || !v || !Number.isFinite(c.lat) || !Number.isFinite(c.lon)) return [];
  const radio = c.radio_m ?? CONFIG.historial.radio_m;
  const clave = `${c.lat.toFixed(4)}|${c.lon.toFixed(4)}|${v.desde}|${v.hasta}|${radio}`;
  const guardada = cache.get(clave);
  if (guardada && guardada.hasta > ahoraMs) return guardada.filas;
  const b = caja(c.lat, c.lon, radio);
  const noDelitos = CONFIG.historial.no_delitos;
  let filas: FilaHecho[];
  try {
    const { results } = await db
      .prepare(SQL_HECHOS(noDelitos.length))
      .bind(b.latMin, b.latMax, b.lonMin, b.lonMax, v.desde.slice(0, 10), v.hasta.slice(0, 10), ...noDelitos, CONFIG.historial.max_filas)
      .all<FilaHecho>();
    filas = filtrarHechos(results, { ...c, radio_m: radio });
  } catch (error) {
    // Sin tabla `hechos` (D1 local) o sin columnas de ubicación: el historial vale 0.
    console.warn("historial: sin hechos de D1:", error instanceof Error ? error.message : error);
    filas = [];
  }
  cache.set(clave, { hasta: ahoraMs + CONFIG.historial.cache_s * 1000, filas });
  return filas;
}

/** Tipos de `hechos` parecidos a un tipo de incidente; null = todos los delitos. */
export function tiposParecidos(tipo: TipoIncidente | null | undefined): readonly string[] | null {
  return (tipo && CONFIG.historial.tipos_por_incidente[tipo]) || null;
}

/**
 * Hechos para el término historial del motor (D26): los parecidos al tipo del incidente. Se pasa
 * `tipo: null` porque el motor compara tipos con su propio vocabulario; el filtro por tipo ya va aquí.
 */
export function aHistorial(filas: readonly FilaHecho[], tipo: TipoIncidente | null | undefined): HechoHistorial[] {
  const parecidos = tiposParecidos(tipo);
  return filas
    .filter((f) => !parecidos || parecidos.includes(f.tipo))
    .map((f) => ({ lat: f.lat, lon: f.lon, ocurrio_en: f.fecha, tipo: null, simulado: false }));
}

/** Fecha corta en Santiago: { dia: "06/11", anio: "2026" }. */
function fechaSantiago(iso: string): { dia: string; anio: string } {
  const partes = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", year: "numeric" })
    .formatToParts(new Date(iso))
    .reduce<Record<string, string>>((a, p) => ({ ...a, [p.type]: p.value }), {});
  return { dia: `${partes.day}/${partes.month}`, anio: partes.year };
}

/** "hechos recientes, 06/11 a 06/12/2026" (con el año en los dos extremos si cambia). */
export function textoPeriodo(desde: string, hasta: string): string {
  const a = fechaSantiago(desde);
  const b = fechaSantiago(hasta);
  return a.anio === b.anio ? `hechos recientes, ${a.dia} a ${b.dia}/${b.anio}` : `hechos recientes, ${a.dia}/${a.anio} a ${b.dia}/${b.anio}`;
}

/**
 * Capa de puntos calientes de la vista del caso (pura). Agrupa por coordenada redondeada y deja
 * los `max` grupos más cercanos al origen. Null si `hasta` no es una hora válida.
 */
export function capaPuntosCalientes(
  filas: readonly FilaHecho[],
  c: ConsultaHechos & { tipo?: TipoIncidente | null },
  max: number = CONFIG.historial.max_puntos_caso,
): CapaPuntosCalientes | null {
  const v = ventana(c);
  if (!v) return null;
  const hechos = filtrarHechos(filas, c);
  const k = 10 ** CONFIG.historial.decimales;
  const redondear = (n: number) => Math.round(n * k) / k;
  const grupos = new Map<string, { lat: number; lon: number; n: number; tipos: Map<string, number>; ultima: string }>();
  for (const h of hechos) {
    const lat = redondear(h.lat);
    const lon = redondear(h.lon);
    const clave = `${lat}|${lon}`;
    const g = grupos.get(clave) ?? { lat, lon, n: 0, tipos: new Map<string, number>(), ultima: h.fecha };
    g.n += 1;
    g.tipos.set(h.tipo, (g.tipos.get(h.tipo) ?? 0) + 1);
    if (Date.parse(h.fecha) > Date.parse(g.ultima)) g.ultima = h.fecha;
    grupos.set(clave, g);
  }
  const parecidos = tiposParecidos(c.tipo);
  const puntos = [...grupos.values()]
    .map((g) => ({ g, d: distanciaM([c.lon, c.lat], [g.lon, g.lat]) }))
    .sort((a, b) => a.d - b.d || b.g.n - a.g.n || a.g.lat - b.g.lat || a.g.lon - b.g.lon)
    .slice(0, max)
    .map(({ g }) => ({
      lat: g.lat,
      lon: g.lon,
      n: g.n,
      tipos: [...g.tipos.entries()]
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, 2)
        .map(([t]) => t),
      ultima: g.ultima.slice(0, 10),
    }));
  return {
    fuente: FUENTE_HECHOS,
    periodo: { desde: v.desde.slice(0, 10), hasta: v.hasta.slice(0, 10), texto: textoPeriodo(v.desde, v.hasta) },
    radio_m: c.radio_m ?? CONFIG.historial.radio_m,
    total: hechos.length,
    parecidos: parecidos ? hechos.filter((h) => parecidos.includes(h.tipo)).length : hechos.length,
    puntos,
    limites: LIMITES_HECHOS,
    simulado: false,
  };
}
