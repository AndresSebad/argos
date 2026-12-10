// Cómo termina de verdad una persecución: por un evento, no por un punto del mapa.
//
// En la prensa chilena (35 persecuciones en la RM, 2022–2026) dos de cada tres terminan en un
// choque y una de cada cuatro cuando se bajan del auto y huyen a pie. En los datos de California
// (13.627 persecuciones en 2023) el desenlace depende del evento: tras un choque se detiene al 88 %,
// tras una huida a pie al 70 % y tras una panne al 95 %. Detalle y fuentes en
// docs/product/13-persecucion-y-captura.md.
//
// Mientras el auto huye, en cada revisión puede pasar uno de tres eventos, con una tasa por minuto
// de persecución:
//
// - choque: sube en avenida de día (tráfico) y a alta velocidad;
// - a pie: se bajan y corren (presionados o con el auto dañado);
// - panne: el auto queda inutilizado.
//
// Las tasas son las de un auto presionado: alguna unidad del caso a ≤ radio_presion_m. Sin nadie
// cerca, el conductor baja el ritmo y se mezcla con el tráfico: las tasas se multiplican por
// factor_sin_presion. Ocurrido el evento, se detiene a los ocupantes según cuántas unidades del caso
// estén a ≤ radio_respuesta_m (las que llegan en el primer minuto). Si no, escapan a pie.
//
// Así las patrullas no «paran» el auto: lo presionan y están cerca cuando choca o se bajan. Es
// donde Argos aporta: la unidad de contacto y las cámaras mantienen la presión, y las unidades
// apostadas adelante quedan cerca del lugar donde termina.
//
// El azar tiene semilla por crimen y hora de la revisión: el mismo caso da el mismo resultado.
// Puro: se prueba en Node.

import { CONFIG } from "../config";
import type { Coordenada, Unidad } from "../contrato";
import { distanciaM } from "../../../shared/tactico/geo";
import type { Entorno } from "./detencion";

export type EventoHuida = "choque" | "a_pie" | "panne";

export type ParametrosEventos = typeof CONFIG.criminal.eventos;

export interface ResultadoEvento {
  evento: EventoHuida;
  /** true: detuvieron a los ocupantes. */
  detenido: boolean;
  /** La unidad del caso más cercana: la que detiene (o la que llegó primero). */
  unidad: Unidad | null;
  /** Unidades del caso a ≤ radio_respuesta_m. */
  cerca: number;
  /** Probabilidad que tenía de detenerlos tras el evento (0 a 1). */
  probabilidad: number;
  punto: Coordenada;
  texto: string;
}

/** Probabilidad por minuto de cada evento en estas condiciones. */
export function tasasPorMinuto(
  op: { presionado: boolean; entorno: Entorno; velocidad_kmh: number },
  e: ParametrosEventos = CONFIG.criminal.eventos,
): Record<EventoHuida, number> {
  const presion = op.presionado ? 1 : e.factor_sin_presion;
  const rapido = op.velocidad_kmh >= e.velocidad_alta_kmh;
  return {
    choque: e.tasa_min.choque * presion * e.factor_entorno_choque[op.entorno] * (rapido ? e.factor_velocidad_alta_choque : 1),
    a_pie: e.tasa_min.a_pie * presion,
    panne: e.tasa_min.panne,
  };
}

/** Probabilidad de que ocurra algún evento en `segundos` de persecución. */
export function probabilidadEvento(tasas: Record<EventoHuida, number>, segundos: number): number {
  const total = tasas.choque + tasas.a_pie + tasas.panne;
  return 1 - Math.exp(-total * (segundos / 60));
}

/** Cuál evento, según su peso, con `u` en [0, 1). */
export function elegirEvento(tasas: Record<EventoHuida, number>, u: number): EventoHuida {
  const total = tasas.choque + tasas.a_pie + tasas.panne;
  if (total <= 0) return "choque";
  if (u < tasas.choque / total) return "choque";
  if (u < (tasas.choque + tasas.a_pie) / total) return "a_pie";
  return "panne";
}

/** Probabilidad de detenerlos tras el evento con `cerca` unidades del caso a mano. */
export function probabilidadTrasEvento(evento: EventoHuida, cerca: number, e: ParametrosEventos = CONFIG.criminal.eventos): number {
  const tabla = e.prob_detencion[evento];
  return tabla[Math.min(cerca, tabla.length - 1)];
}

const NOMBRE: Record<EventoHuida, string> = {
  choque: "chocó",
  a_pie: "se detuvo y los ocupantes huyeron a pie",
  panne: "quedó en panne",
};

/** El texto del evento para la bitácora. */
export function textoEvento(op: { evento: EventoHuida; detenido: boolean; unidad: string | null; cerca: number; donde: string }): string {
  const que = `El auto ${NOMBRE[op.evento]} (${op.donde}).`;
  if (op.detenido) {
    const con = op.cerca === 2 ? ", con otra unidad," : op.cerca > 2 ? `, con ${op.cerca - 1} unidades más,` : "";
    if (op.evento === "a_pie") return `${que} ${op.unidad}${con} los alcanzó a pie y los detuvo.`;
    return `${que} ${op.unidad}${con} llegó de inmediato y detuvo a los ocupantes.`;
  }
  if (!op.cerca) return `${que} No había unidades cerca: los ocupantes escaparon a pie. Escapó.`;
  return `${que} ${op.unidad} llegó, pero los ocupantes escaparon a pie entre las calles. Escapó.`;
}

/**
 * ¿Pasa algo en esta revisión? Null si el auto sigue. `segundos` es el tiempo de persecución desde
 * la revisión anterior; `azar` da tres números en [0, 1) con semilla.
 */
export function revisarEvento(
  op: {
    punto: Coordenada;
    segundos: number;
    entorno: Entorno;
    donde: string;
    velocidad_kmh: number;
    /** Unidades del caso (con misión o de contacto), con su posición actual. */
    del_caso: readonly Unidad[];
    azar: () => number;
  },
  e: ParametrosEventos = CONFIG.criminal.eventos,
): ResultadoEvento | null {
  if (op.segundos <= 0) return null;
  const distancias = op.del_caso
    .map((u) => ({ u, d: distanciaM([u.lon, u.lat], op.punto) }))
    .sort((a, b) => a.d - b.d || (a.u.id < b.u.id ? -1 : 1));
  const presionado = distancias.some((x) => x.d <= e.radio_presion_m);
  const tasas = tasasPorMinuto({ presionado, entorno: op.entorno, velocidad_kmh: op.velocidad_kmh }, e);
  if (op.azar() >= probabilidadEvento(tasas, op.segundos)) return null;
  const evento = elegirEvento(tasas, op.azar());
  const aMano = distancias.filter((x) => x.d <= e.radio_respuesta_m);
  const probabilidad = probabilidadTrasEvento(evento, aMano.length, e);
  const detenido = aMano.length > 0 && op.azar() < probabilidad;
  const unidad = aMano[0]?.u ?? null;
  return {
    evento,
    detenido,
    unidad,
    cerca: aMano.length,
    probabilidad,
    punto: op.punto,
    texto: textoEvento({ evento, detenido, unidad: unidad?.id ?? null, cerca: aMano.length, donde: op.donde }),
  };
}
