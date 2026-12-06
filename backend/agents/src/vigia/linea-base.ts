// Línea base de un vigía: cuántas señales de un tipo son lo habitual para su comuna a una
// hora del día. Puro.
//
// Orden de preferencia:
// 1. Historia propia del vigía (conteos por día, hora y tipo), si tiene suficientes días.
// 2. Casos de Carabineros en D1 (casos por semana de la comuna), llevada a señales por hora con un factor.
// 3. Un valor por defecto.

import { PARAMETROS_VIGIA } from "./parametros";

export interface ConteoHora {
  /** Día local "AAAA-MM-DD". */
  dia: string;
  /** Hora local 0..23. */
  hora: number;
  tipo: string;
  n: number;
}

export interface LineaBase {
  /** Señales esperadas en una hora. */
  esperado: number;
  fuente: "historia" | "carabineros" | "defecto";
  /** Texto con la fuente y el período, para citar en la alerta. */
  detalle: string;
}

/** Día y hora locales de un instante. */
export function diaHoraLocal(ms: number, zona: string = PARAMETROS_VIGIA.zona_horaria): { dia: string; hora: number } {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: zona,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const v = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "00";
  return { dia: `${v("year")}-${v("month")}-${v("day")}`, hora: Number(v("hour")) % 24 };
}

/** Señales esperadas por hora según Carabineros: casos por semana / 168 × factor. */
export function priorLeyStop(
  casosPorSemana: number | null,
  factor: number = PARAMETROS_VIGIA.linea_base.senales_por_caso,
): number | null {
  if (casosPorSemana === null || !Number.isFinite(casosPorSemana) || casosPorSemana <= 0) return null;
  return (casosPorSemana / 168) * factor;
}

/**
 * Lo habitual para un tipo a una hora. `hoy` se excluye de la historia: el día en curso no es
 * "lo habitual".
 */
export function lineaBase(
  conteos: readonly ConteoHora[],
  hora: number,
  tipo: string,
  hoy: string,
  prior: number | null,
  parametros = PARAMETROS_VIGIA.linea_base,
): LineaBase {
  const dias = new Set(conteos.filter((c) => c.dia !== hoy).map((c) => c.dia));
  if (dias.size >= parametros.dias_min) {
    const total = conteos
      .filter((c) => c.dia !== hoy && c.hora === hora && c.tipo === tipo)
      .reduce((s, c) => s + c.n, 0);
    return {
      esperado: total / dias.size,
      fuente: "historia",
      detalle: `promedio propio del vigía, ${dias.size} días, ${hora}:00 a ${hora}:59`,
    };
  }
  if (prior !== null) {
    return {
      esperado: prior,
      fuente: "carabineros",
      detalle: `Carabineros, promedio de las últimas ${PARAMETROS_VIGIA.linea_base.semanas_ley_stop} semanas`,
    };
  }
  return { esperado: parametros.defecto_por_hora, fuente: "defecto", detalle: "valor por defecto (provisional)" };
}
