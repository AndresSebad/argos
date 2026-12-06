// Línea de tiempo del replay. Dueño: replay. Todo es puro y se prueba sin red.
//
// Un escenario tiene pasos de cuatro tipos (senal, llamada, gps, decision). La llamada se
// abre en varias acciones: iniciar, un segmento de transcripción por vez y terminar. El
// ReplayRunner recorre esta lista de acciones en orden, una por vez, con this.schedule().

import { CONFIG } from "../config";
import type { CentralId, DatosDecision, Escenario, RolUnidad, Senal, Unidad } from "../contrato";

/** Segundos después del último segmento en que se termina la llamada. Provisional (D22). */
export const CIERRE_LLAMADA_S = CONFIG.replay.cierre_llamada_s;

/** Si la propuesta todavía no llega a la bandeja, se reintenta la decisión. Provisional (D22). */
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

/** Milisegundos reales entre dos acciones, según la velocidad (1 = tiempo real). */
export function retrasoMs(desde: number, hasta: number, velocidad: number): number {
  const v = velocidad > 0 ? velocidad : 1;
  return Math.max(0, Math.round(((hasta - desde) * 1000) / v));
}

/** Velocidad válida: la pedida si es un número positivo; si no, la de la config. */
export function velocidadValida(pedida: unknown, porDefecto: number): number {
  if (typeof pedida === "number" && Number.isFinite(pedida) && pedida > 0) return Math.min(pedida, 1000);
  return porDefecto;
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

export type EstadoCorrida = "detenido" | "corriendo" | "pausado" | "terminado";

/** Lo que el runner guarda además de EstadoReplay (en el storage del DO). */
export interface Interno {
  corrida: number;
  /** Segundo simulado de la última acción inyectada. */
  segundo: number;
  /** ID del schedule pendiente, para cancelarlo al pausar. */
  schedule: string | null;
  /** Reintentos hechos de la acción actual (solo decisiones). */
  intentos: number;
}

export const INTERNO_INICIAL: Interno = { corrida: 0, segundo: 0, schedule: null, intentos: 0 };

/** Payload del schedule de un paso. */
export interface PayloadPaso {
  corrida: number;
  paso: number;
}

/**
 * true si un schedule sigue vigente: misma corrida, mismo paso y el replay corriendo.
 * Un schedule viejo (de una corrida anterior o de antes de pausar) se ignora.
 */
export function pasoVigente(
  payload: PayloadPaso | undefined,
  estado: { estado: EstadoCorrida; paso: number },
  interno: Pick<Interno, "corrida">,
): boolean {
  if (!payload) return false;
  return estado.estado === "corriendo" && payload.corrida === interno.corrida && payload.paso === estado.paso;
}

/** Motivo para no correr el replay, o null si se puede. Con MODO "vivo" solo si la config lo permite. */
export function replayBloqueado(modo: string, permitirEnVivo: boolean): string | null {
  if (modo === "vivo" && !permitirEnVivo) {
    return 'El replay no corre con MODO "vivo": reinicia lo simulado en todas las centrales y decide propuestas con un operador de guion (CONFIG.replay.permitir_en_vivo)';
  }
  return null;
}

/**
 * Qué hacer después de inyectar un paso:
 * - "seguir": el replay sigue corriendo en ese paso; se avanza y se programa el siguiente.
 * - "avanzar_sin_programar": se pausó mientras se inyectaba y el paso ya se hizo. Se avanza
 *   (reanudar no lo repite), pero no se programa el siguiente.
 * - "ignorar": otra corrida, otro paso, o el paso no se hizo y quedó pausado (reanudar lo repite).
 */
export function trasInyectar(
  payload: PayloadPaso,
  estado: { estado: EstadoCorrida; paso: number },
  interno: Pick<Interno, "corrida">,
  hecho: boolean,
): "seguir" | "avanzar_sin_programar" | "ignorar" {
  if (payload.corrida !== interno.corrida || payload.paso !== estado.paso) return "ignorar";
  if (estado.estado === "corriendo") return "seguir";
  if (estado.estado === "pausado" && hecho) return "avanzar_sin_programar";
  return "ignorar";
}

/** Qué hacer cuando una decisión no encuentra su propuesta en la bandeja. */
export function trasDecisionFallida(intentos: number, max: number = REINTENTOS_DECISION): "reintentar" | "saltar" {
  return intentos < max ? "reintentar" : "saltar";
}
