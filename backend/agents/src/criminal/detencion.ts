// Intento de detención: toparse con el auto no es atraparlo.
//
// Cuando el auto llega al punto donde espera una patrulla (un corte), la patrulla intenta
// detenerlo. «Corte» es apostarse en el punto, no una barrera: la cartilla de Carabineros (OG 3376,
// marzo de 2026) prohíbe bloquear con el móvil un vehículo en movimiento y embestirlo. Lo detienen
// si el auto se frena ahí (taco, semáforo, una maniobra). Que lo logren depende de:
//
// - Seguimiento: una patrulla sola apostada rara vez lo detiene; con la unidad de contacto detrás
//   (src/mundo/contacto.ts) el auto va presionado y sin perderse de vista. Más patrullas en el
//   mismo punto ayudan.
// - Entorno: en una avenida con gente en la vereda, de día, se privilegia no intervenir (riesgo
//   para terceros). En una autopista el riesgo es el choque a alta velocidad. En una calle
//   residencial, se intenta.
// - Velocidad: a alta velocidad no se embiste; se deja pasar y se sigue.
//
// Calibración y fuentes: docs/product/13-persecucion-y-captura.md.
//
// Si no lo logra, el auto sigue: «no intervino» (por riesgo) o «pasó sin detenerse». Esa patrulla
// queda libre y puede pasar a ser la unidad de contacto (ya no corta adelante). Cada patrulla
// intenta una vez por caso. El azar tiene semilla por crimen y unidad: el mismo caso da el mismo
// resultado.
//
// Puro: se prueba en Node.

import { CONFIG } from "../config";
import type { Coordenada, Polilinea } from "../contrato";
import { distanciaALinea } from "../../../shared/tactico/geo";
import { ARISTAS_TRONCAL, NODOS_TRONCAL, type TipoVia } from "../../../shared/tactico/troncal";

export type ResultadoIntento = "atrapado" | "no_intervino" | "esquivo";

export type Entorno = "avenida_dia" | "avenida_noche" | "autopista" | "calle";

export interface IntentoDetencion {
  unidad: string;
  central: string;
  resultado: ResultadoIntento;
  /** Probabilidad de detenerlo que tenía (0 a 1). */
  probabilidad: number;
  /** Dónde: el punto de la patrulla. */
  punto: Coordenada;
  entorno: Entorno;
  /** Había una unidad de contacto detrás (encajonado). */
  encajonado: boolean;
  /** Patrullas en el punto (la que intenta incluida). */
  en_el_punto: number;
  /** Hora del intento (ISO). */
  hora: string;
  /** «CAR 2 lo tuvo de frente en Apoquindo y no intervino: mucha gente en la vereda.» */
  texto: string;
}

/** Parámetros del intento. Valores de simulación, configurables (CONFIG.criminal.detencion). */
export type ParametrosDetencion = typeof CONFIG.criminal.detencion;

const NOMBRE_ENTORNO: Record<Entorno, string> = {
  avenida_dia: "avenida con gente en la vereda",
  avenida_noche: "avenida de noche",
  autopista: "autopista con tráfico rápido",
  calle: "calle residencial",
};

/** «avenida con gente en la vereda», «calle residencial»… */
export function nombreEntorno(e: Entorno): string {
  return NOMBRE_ENTORNO[e];
}

/** Hora del día en Santiago (0 a 23). */
function horaSantiago(iso: string): number {
  const h = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "numeric", hourCycle: "h23" }).format(new Date(iso));
  return Number(h) % 24;
}

/** El tipo de vía del tramo de la red troncal más cercano, si está a ≤ radio_m. */
function viaCercana(p: Coordenada, radio_m: number): TipoVia | null {
  const coord = new Map(NODOS_TRONCAL.map((n) => [n.id, n.coord as Coordenada]));
  let mejor: { tipo: TipoVia; d: number } | null = null;
  for (const a of ARISTAS_TRONCAL) {
    const x = coord.get(a.desde);
    const y = coord.get(a.hasta);
    if (!x || !y) continue;
    const d = distanciaALinea([x, y] as Polilinea, p);
    if (d <= radio_m && (!mejor || d < mejor.d)) mejor = { tipo: a.tipo, d };
  }
  return mejor?.tipo ?? null;
}

/** El entorno del punto a esa hora: avenida (de día o de noche), autopista o calle residencial. */
export function entornoDe(p: Coordenada, hora: string, d: ParametrosDetencion = CONFIG.criminal.detencion): Entorno {
  const via = viaCercana(p, d.radio_via_m);
  if (via === "autopista") return "autopista";
  if (via === "avenida") {
    const h = horaSantiago(hora);
    return h >= d.dia_desde_h && h < d.dia_hasta_h ? "avenida_dia" : "avenida_noche";
  }
  return "calle";
}

/** Probabilidad de detenerlo en ese encuentro. */
export function probabilidadDetencion(
  op: { encajonado: boolean; en_el_punto: number; entorno: Entorno; velocidad_kmh: number },
  d: ParametrosDetencion = CONFIG.criminal.detencion,
): number {
  const base = op.encajonado ? d.base_encajonado : d.base_corte;
  const refuerzo = Math.max(0, op.en_el_punto - 1) * d.bono_por_unidad;
  const velocidad = op.velocidad_kmh >= d.velocidad_alta_kmh ? d.factor_velocidad_alta : 1;
  const p = Math.min(d.prob_max, base + refuerzo) * d.factor_entorno[op.entorno] * velocidad;
  return Math.round(Math.max(0, Math.min(1, p)) * 100) / 100;
}

/** Cómo terminó: con el azar bajo la probabilidad, atrapado; si no, por riesgo o porque esquivó. */
export function resultadoIntento(p: number, azar: number, entorno: Entorno, d: ParametrosDetencion = CONFIG.criminal.detencion): ResultadoIntento {
  if (azar < p) return "atrapado";
  return d.factor_entorno[entorno] < 1 ? "no_intervino" : "esquivo";
}

/** El texto del intento para la bitácora y el mapa. */
export function textoIntento(op: {
  unidad: string;
  resultado: ResultadoIntento;
  entorno: Entorno;
  encajonado: boolean;
  en_el_punto: number;
  velocidad_alta: boolean;
}): string {
  const donde = NOMBRE_ENTORNO[op.entorno];
  if (op.resultado === "atrapado") {
    const con = op.encajonado ? ", con la unidad que lo seguía detrás," : op.en_el_punto > 1 ? `, con ${op.en_el_punto - 1} patrulla(s) más en el punto,` : "";
    return `${op.unidad} esperaba apostada${con} y el auto tuvo que frenar: lo detuvo sin bloquearlo (${donde}).`;
  }
  if (op.resultado === "no_intervino") {
    const porque = op.velocidad_alta ? `iba muy rápido en una ${donde}` : `${donde}: detenerlo ponía en riesgo a otros`;
    return `${op.unidad} lo tuvo de frente y no intervino: ${porque}. Sigue el seguimiento.`;
  }
  return `${op.unidad} esperaba apostada, pero el auto pasó sin detenerse${op.encajonado ? "" : " (nadie lo seguía de cerca)"}. Sigue la huida.`;
}
