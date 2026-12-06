// Línea de tiempo del replay. Dueño: replay. Todo es puro y se prueba sin red.
//
// Un escenario tiene pasos de cuatro tipos (senal, llamada, gps, decision). La llamada se
// abre en varias acciones: iniciar, un segmento de transcripción por vez y terminar.
// D22 (cerrada): no hay reloj ni velocidad. El ReplayRunner recorre esta lista cuando alguien
// llama a avanzar(hasta?): hasta esa hora del escenario o hasta el siguiente evento (todas las
// acciones del mismo segundo).

import { CONFIG } from "../config";
import type { CentralId, DatosDecision, Escenario, EventoReplay, RolUnidad, Senal, Unidad } from "../contrato";

/** Segundos después del último segmento en que se termina la llamada. */
export const CIERRE_LLAMADA_S = CONFIG.replay.cierre_llamada_s;

/** Si la propuesta todavía no llega a la bandeja, se reintenta la decisión. */
export const REINTENTOS_DECISION = CONFIG.replay.reintentos_decision;
/** Espera real entre reintentos de una decisión, en milisegundos. */
export const ESPERA_REINTENTO_MS = CONFIG.replay.espera_reintento_ms;

/** Una acción que el replay inyecta por la misma entrada que en vivo. */
export type AccionReplay =
  | { tipo: "senal"; segundo: number; senal: Senal }
  | { tipo: "llamada.iniciar"; segundo: number; central: CentralId; llamada: string }
  | { tipo: "llamada.texto"; segundo: number; central: CentralId; llamada: string; texto: string }
  | { tipo: "llamada.terminar"; segundo: number; central: CentralId; llamada: string }
  | { tipo: "gps"; segundo: number; unidad: Unidad }
  | { tipo: "decision"; segundo: number; central: CentralId; rol: RolUnidad; decision: DatosDecision };

/** ID base de la llamada del paso `indice` de un escenario. */
export function idLlamada(escenario: string, indice: number): string {
  return `lla_${escenario}_${indice}`;
}

/**
 * Abre el escenario en acciones ordenadas por segundo. Si dos acciones caen en el mismo
 * segundo, conserva el orden del escenario (orden estable).
 */
export function expandir(escenario: Escenario): AccionReplay[] {
  const acciones: { accion: AccionReplay; orden: number }[] = [];
  let orden = 0;
  const sumar = (accion: AccionReplay) => acciones.push({ accion, orden: orden++ });

  escenario.pasos.forEach((paso, indice) => {
    switch (paso.tipo) {
      case "senal":
        sumar({ tipo: "senal", segundo: paso.segundo, senal: paso.senal });
        break;
      case "llamada": {
        const llamada = idLlamada(escenario.id, indice);
        const segmentos = [...paso.segmentos].sort((a, b) => a.segundo - b.segundo);
        sumar({ tipo: "llamada.iniciar", segundo: paso.segundo, central: paso.central, llamada });
        for (const s of segmentos) {
          sumar({ tipo: "llamada.texto", segundo: paso.segundo + s.segundo, central: paso.central, llamada, texto: s.texto });
        }
        const ultimo = segmentos[segmentos.length - 1]?.segundo ?? 0;
        sumar({ tipo: "llamada.terminar", segundo: paso.segundo + ultimo + CIERRE_LLAMADA_S, central: paso.central, llamada });
        break;
      }
      case "gps":
        sumar({ tipo: "gps", segundo: paso.segundo, unidad: paso.unidad });
        break;
      case "decision":
        sumar({ tipo: "decision", segundo: paso.segundo, central: paso.central, rol: paso.propuesta_rol, decision: paso.decision });
        break;
    }
  });

  return acciones.sort((a, b) => a.accion.segundo - b.accion.segundo || a.orden - b.orden).map((a) => a.accion);
}

// ─── Hora simulada ───────────────────────────────────────────────────────────

/** Desfase de zona de una hora ISO, en minutos ("-03:00" → -180, "Z" → 0). */
export function desfaseMinutos(iso: string): number {
  const m = /([+-])(\d{2}):(\d{2})$/.exec(iso);
  if (!m) return 0;
  const minutos = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === "-" ? -minutos : minutos;
}

function textoDesfase(minutos: number): string {
  if (minutos === 0) return "Z";
  const signo = minutos < 0 ? "-" : "+";
  const abs = Math.abs(minutos);
  return `${signo}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Hora simulada `segundo` segundos después de `inicio`, con la misma zona que `inicio`. */
export function horaSimulada(inicio: string, segundo: number): string {
  const ms = Date.parse(inicio) + Math.round(segundo * 1000);
  const desfase = desfaseMinutos(inicio);
  const local = new Date(ms + desfase * 60_000).toISOString().slice(0, 19);
  return `${local}${textoDesfase(desfase)}`;
}

/** Hora "HH:MM:SS" del segundo `segundo` del escenario, con la zona de `inicio`. */
export function horaCorta(inicio: string, segundo: number): string {
  return horaSimulada(inicio, segundo).slice(11, 19);
}

/**
 * Segundo del escenario que corresponde a una hora "HH:MM:SS" o "HH:MM" (en la zona del
 * inicio), o a una hora ISO completa. Una hora de reloj anterior al inicio es del día
 * siguiente (el escenario cruza la medianoche). Null si el texto no es una hora válida.
 */
export function segundoDeHora(inicio: string, hora: string): number | null {
  const texto = hora.trim();
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(texto);
  if (m) {
    const [h, mi, se] = [Number(m[1]), Number(m[2]), Number(m[3] ?? "0")];
    if (h > 23 || mi > 59 || se > 59) return null;
    const delInicio = horaCorta(inicio, 0).split(":").map(Number);
    const relojInicio = delInicio[0] * 3600 + delInicio[1] * 60 + delInicio[2];
    const reloj = h * 3600 + mi * 60 + se;
    return reloj >= relojInicio ? reloj - relojInicio : reloj + 86_400 - relojInicio;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(texto)) return null;
  const ms = Date.parse(texto);
  const ms0 = Date.parse(inicio);
  if (!Number.isFinite(ms) || !Number.isFinite(ms0)) return null;
  return (ms - ms0) / 1000;
}

// ─── Avance evento a evento ──────────────────────────────────────────────────

export type { EventoReplay };

const NOMBRE_ROL: Record<RolUnidad, string> = {
  seguir: "seguir",
  observar: "observar",
  interceptar: "interceptar",
  cubrir: "cubrir",
};

/** Frase corta de una acción. Sin nombres ni datos personales: el escenario es simulado. */
export function textoAccion(a: AccionReplay): string {
  switch (a.tipo) {
    case "senal":
      return `Señal simulada de ${a.senal.fuente}${a.senal.comuna ? ` en la comuna ${a.senal.comuna}` : ""}: ${a.senal.extracto.slice(0, 140)}`;
    case "llamada.iniciar":
      return `Entra una llamada simulada a ${a.central}`;
    case "llamada.texto":
      return `Llamada a ${a.central}: «${a.texto}»`;
    case "llamada.terminar":
      return `Termina la llamada a ${a.central}`;
    case "gps":
      return `GPS simulado de ${a.unidad.id} (${a.unidad.central}): ${a.unidad.estado}`;
    case "decision":
      return `Operador de ${a.central} decide la propuesta para ${NOMBRE_ROL[a.rol]}: ${a.decision.resultado}`;
  }
}

/** El evento del replay de la acción `paso`, o null si no existe. */
export function eventoReplay(acciones: readonly AccionReplay[], paso: number, inicio: string): EventoReplay | null {
  const a = acciones[paso];
  if (!a) return null;
  return { paso, hora: horaCorta(inicio, a.segundo), t: horaSimulada(inicio, a.segundo), tipo: a.tipo, texto: textoAccion(a) };
}

/**
 * Hasta qué acción avanzar (índice exclusivo) desde `desde`.
 * - Sin hora (`hastaSegundo` null): el siguiente evento, con todas las acciones de su segundo.
 * - Con hora: todas las acciones pendientes con segundo <= esa hora. Si la hora ya pasó, no
 *   avanza: el replay no retrocede.
 */
export function finDelAvance(acciones: readonly AccionReplay[], desde: number, hastaSegundo: number | null): number {
  if (desde >= acciones.length) return acciones.length;
  let fin = desde;
  const limite = hastaSegundo ?? acciones[desde].segundo;
  while (fin < acciones.length && acciones[fin].segundo <= limite) fin += 1;
  return fin;
}

// ─── Corridas ────────────────────────────────────────────────────────────────

/**
 * Cada vez que se inicia el replay es una corrida nueva. Los IDs de señales y llamadas llevan
 * el número de corrida: así una segunda corrida no choca con la primera (el orquestador
 * descarta un ID repetido). Los textos y horas no cambian, así que la caché por hash sigue
 * sirviendo: el ID no entra en lo que se le pregunta a Jev ni al LLM.
 */
export function conCorrida(id: string, corrida: number): string {
  return `${id}-c${corrida}`;
}

/** La señal del escenario con los IDs de esta corrida. Siempre `simulada: true`. */
export function senalDeCorrida(senal: Senal, corrida: number): Senal {
  return {
    ...senal,
    id: conCorrida(senal.id, corrida),
    fuente_raiz: conCorrida(senal.fuente_raiz, corrida),
    simulada: true,
  };
}

/** La unidad con la hora simulada. Siempre `simulada: true`. */
export function unidadEnHora(unidad: Unidad, t: string): Unidad {
  return { ...unidad, actualizada_en: t, simulada: true };
}

// ─── Máquina de estados ──────────────────────────────────────────────────────

export type EstadoCorrida = "detenido" | "en_curso" | "terminado";

/** Lo que el runner guarda además de EstadoReplay (en el storage del DO). */
export interface Interno {
  /** Número de corrida: cambia los IDs de señales y llamadas (conCorrida). */
  corrida: number;
}

export const INTERNO_INICIAL: Interno = { corrida: 0 };

/** Motivo para no correr el replay, o null si se puede. Con MODO "vivo" solo si la config lo permite. */
export function replayBloqueado(modo: string, permitirEnVivo: boolean): string | null {
  if (modo === "vivo" && !permitirEnVivo) {
    return 'El replay no corre con MODO "vivo": reinicia lo simulado en todas las centrales y decide propuestas con un operador de guion (CONFIG.replay.permitir_en_vivo)';
  }
  return null;
}

/** Qué hacer cuando una decisión no encuentra su propuesta en la bandeja. */
export function trasDecisionFallida(intentos: number, max: number = REINTENTOS_DECISION): "reintentar" | "saltar" {
  return intentos < max ? "reintentar" : "saltar";
}
