// Configuración del recolector, toda por vars para ajustarla sin deploy.
// Cualquier valor inválido revienta al arrancar: es preferible a scrapear un bbox mal escrito.

export type Bbox = readonly [minLat: number, minLng: number, maxLat: number, maxLng: number];

export interface Cfg {
  bbox: Bbox;
  /** Radio de las celdas raíz. */
  radioInicial: number;
  /** Bajo ~350 m el servidor devuelve 0 aunque haya reportes: no se baja de acá. */
  radioPiso: number;
  profundidadMax: number;
  maxCeldas: number;
  concurrencia: number;
  jitterMin: number;
  jitterMax: number;
  /** Cada cuánto se vuelve a mirar una celda raíz; las hijas van a la mitad por nivel. */
  intervaloMs: number;
  intervaloMinMs: number;
  /** Celdas que se piden por invocación del cron. */
  celdasPorCorrida: number;
  topeDiario: number;
  /** Pasado esto sin cron, `/api/health` responde 503. */
  cronMaxMin: number;
  /** Pasado esto sin una respuesta buena, `/api/health` responde 503. */
  frescuraMaxMin: number;
  muestreoCrudos: number;
  corteCrudosDias: number;
  deviceId: string;
}

export const BBOX = "-33.62,-70.82,-33.28,-70.48";
export const DEVICE_ID = "853fa103-b443-498c-a75a-354618632438";

function bbox(valor: string): Bbox {
  const partes = valor.split(",").map((p) => Number(p.trim()));
  if (partes.length !== 4 || partes.some((p) => !Number.isFinite(p))) {
    throw new Error(`BBOX debe ser "minLat,minLng,maxLat,maxLng" (llegó "${valor}")`);
  }
  const [a, b, c, d] = partes as [number, number, number, number];
  if (a >= c || b >= d) throw new Error(`BBOX invertido: ${valor}`);
  if (a < -90 || c > 90 || b < -180 || d > 180) throw new Error(`BBOX fuera de rango: ${valor}`);
  return [a, b, c, d];
}

function entero(valor: string | undefined, def: number, min: number, max: number, nombre: string): number {
  if (valor == null || valor.trim() === "") return def;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${nombre} inválido: ${valor}`);
  return n;
}

export function leerCfg(env: Record<string, unknown>): Cfg {
  const s = (k: string) => (typeof env[k] === "string" ? (env[k] as string) : undefined);
  const radioInicial = entero(s("RADIO_INICIAL"), 2000, 200, 5000, "RADIO_INICIAL");
  const radioPiso = entero(s("RADIO_PISO"), 400, 300, 2000, "RADIO_PISO");
  if (radioPiso > radioInicial) throw new Error("RADIO_PISO no puede superar a RADIO_INICIAL");
  const intervalo = entero(s("INTERVALO_MIN"), 20, 2, 1440, "INTERVALO_MIN");
  return {
    bbox: bbox(s("BBOX") ?? BBOX),
    radioInicial,
    radioPiso,
    profundidadMax: entero(s("PROFUNDIDAD_MAX"), 2, 0, 8, "PROFUNDIDAD_MAX"),
    maxCeldas: entero(s("MAX_CELDAS"), 4000, 50, 100000, "MAX_CELDAS"),
    concurrencia: entero(s("CONCURRENCIA"), 3, 1, 10, "CONCURRENCIA"),
    jitterMin: entero(s("JITTER_MIN"), 120, 0, 5000, "JITTER_MIN"),
    jitterMax: entero(s("JITTER_MAX"), 350, 0, 10000, "JITTER_MAX"),
    intervaloMs: intervalo * 60_000,
    intervaloMinMs: entero(s("INTERVALO_PISO"), 5, 1, 1440, "INTERVALO_PISO") * 60_000,
    celdasPorCorrida: entero(s("CELDAS_POR_CORRIDA"), 30, 1, 500, "CELDAS_POR_CORRIDA"),
    topeDiario: entero(s("TOPE_DIARIO"), 60_000, 200, 2_000_000, "TOPE_DIARIO"),
    cronMaxMin: entero(s("CRON_MAX_MIN"), 5, 1, 1440, "CRON_MAX_MIN"),
    frescuraMaxMin: entero(s("FRESCURA_MAX_MIN"), 360, 5, 10_080, "FRESCURA_MAX_MIN"),
    muestreoCrudos: entero(s("MUESTREO_CRUDOS"), 10, 1, 1000, "MUESTREO_CRUDOS"),
    corteCrudosDias: entero(s("CORTE_CRUDOS"), 7, 1, 90, "CORTE_CRUDOS"),
    deviceId: s("SOSAFE_DEVICE_ID") || DEVICE_ID,
  };
}
