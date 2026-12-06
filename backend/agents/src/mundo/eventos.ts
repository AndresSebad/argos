// Eventos del mundo vivo (D22, D28). Solo se guardan eventos, nunca posiciones: la posición de
// cada unidad se calcula con su ronda, la hora y estos eventos (ver posiciones.ts).

import type { Trazado } from "./geo";

interface Base {
  /** Hora del evento (ISO 8601 con zona). */
  hora: string;
}

/** La unidad empieza (o reinicia) su ronda en el primer punto del bucle. */
export interface EventoInicioRonda extends Base {
  tipo: "inicio_ronda";
  unidad: string;
}

/** Entra un crimen (D29). No mueve unidades por sí solo. */
export interface EventoCrimen extends Base {
  tipo: "crimen";
  id: string;
  lat: number;
  lon: number;
  descripcion?: string;
}

/** El operador confirma o rechaza la propuesta para una unidad (D16). */
export interface EventoDecision extends Base {
  tipo: "decision";
  unidad: string;
  crimen_id: string | null;
  resultado: "confirmada" | "rechazada";
}

/** La unidad sale de su ronda y va por `trazado` hasta el destino. Llega a la hora `llegada`. */
export interface EventoDespacho extends Base {
  tipo: "despacho";
  id: string;
  unidad: string;
  crimen_id: string | null;
  destino: { lat: number; lon: number };
  /** Línea desde la posición de la unidad hasta el destino (recta o de Mapbox). */
  trazado: Trazado;
  llegada: string;
}

/** Marca que la unidad llegó (lo escribe el DO cuando suena la alarma de `proximaAlarma`). */
export interface EventoLlegada extends Base {
  tipo: "llegada";
  unidad: string;
  despacho_id: string;
}

/** La unidad vuelve a su ronda desde el punto del bucle más cercano. */
export interface EventoVolver extends Base {
  tipo: "volver";
  unidad: string;
}

export type EventoMundo =
  | EventoInicioRonda
  | EventoCrimen
  | EventoDecision
  | EventoDespacho
  | EventoLlegada
  | EventoVolver;

export const ms = (iso: string): number => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`Hora inválida: ${iso}`);
  return t;
};

/** Eventos ordenados por hora; a igual hora se mantiene el orden de llegada. */
export function ordenar<T extends EventoMundo>(eventos: readonly T[]): T[] {
  return eventos
    .map((e, i) => ({ e, i, t: ms(e.hora) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.e);
}

/** Inicio de ronda para todas las unidades a la misma hora. */
export function iniciarRondas(unidades: readonly string[], hora: string): EventoInicioRonda[] {
  return unidades.map((unidad) => ({ tipo: "inicio_ronda", unidad, hora }));
}

/** Despacho en curso de cada unidad (sin llegada, sin volver ni reinicio posterior). */
function despachosVigentes(eventos: readonly EventoMundo[]): EventoDespacho[] {
  const ultimo = new Map<string, EventoDespacho | null>();
  const llegados = new Set<string>();
  for (const e of ordenar(eventos)) {
    if (e.tipo === "despacho") ultimo.set(e.unidad, e);
    else if (e.tipo === "volver" || e.tipo === "inicio_ronda") ultimo.set(e.unidad, null);
    else if (e.tipo === "llegada") llegados.add(e.despacho_id);
  }
  return [...ultimo.values()].filter((d): d is EventoDespacho => d !== null && !llegados.has(d.id));
}

/**
 * Hora de la próxima llegada pendiente, para que el DO use `schedule()`. Solo mira eventos hasta
 * `ahora`. Una llegada sin evento `llegada` sigue pendiente aunque su hora ya pasó: se devuelve
 * igual, para que el DO la procese apenas despierte. Null si no hay unidades en camino.
 */
export function proximaAlarma(eventos: readonly EventoMundo[], ahora: string): string | null {
  const t = ms(ahora);
  const pendientes = despachosVigentes(eventos.filter((e) => ms(e.hora) <= t)).sort((a, b) => ms(a.llegada) - ms(b.llegada));
  return pendientes[0]?.llegada ?? null;
}
