// Qué misión sale de una decisión del operador (#37, #42, #43). Puro.
//
// Un móvil sale de su ronda (o cambia de destino) SOLO cuando se ejecuta una propuesta de
// despacho o de corte de ruta. Lo usan CentralAgent.decidirPropuesta (decide el operador) e
// IncidenteAgent.ejecutarAutomatico (el sistema, al vencer la ventana de veto).
//
// D32 (ventana de veto) unido a #25: hay un solo camino de decisión.
// - Confirmada (por el operador o por el sistema al vencer la ventana): se ejecuta tal cual.
// - Cambiada con una alternativa (otra unidad u otro punto, con el margen recalculado): se
//   ejecuta la versión cambiada, en la ventana de veto o en aprobación.
// - Cambiada solo con texto (argos-mcp): en la ventana de veto se ejecuta la propuesta con la
//   nota (el texto no dice qué otra unidad ni qué punto); fuera de la ventana no mueve a nadie.
// - Frenada o rechazada: no se ejecuta nada.

import type { Decision, Propuesta, ResultadoDecision } from "../contrato";
import type { DatosMision } from "./rondas";

/** Acciones que, confirmadas, mandan al móvil al destino de la propuesta. */
export const ACCIONES_DESPACHO: ReadonlySet<Propuesta["accion"]> = new Set<Propuesta["accion"]>(["unidad.despachar", "ruta.cortar"]);

type PropuestaEjecutable = Pick<Propuesta, "id" | "unidad" | "accion" | "destino" | "incidente_id" | "rol" | "autonomia">;
type DecisionEjecutable = Pick<Decision, "resultado"> & Partial<Pick<Decision, "rechazada" | "cambio_a">>;

/**
 * true si la decisión ejecuta la acción de la propuesta (la original o la cambiada). Frenar o
 * rechazar nunca ejecuta; con eso se arma (o no) el aviso a las otras centrales.
 */
export function decisionEjecuta(p: Pick<Propuesta, "autonomia">, d: DecisionEjecutable): boolean {
  if (d.rechazada === true || d.resultado === "frenada") return false;
  if (d.resultado === "confirmada") return true;
  return d.cambio_a != null || p.autonomia === "veto";
}

/**
 * La unidad y la misión que pide la decisión, o null si no mueve a nadie. Con `cambio_a`, la
 * unidad y el destino son los de la versión cambiada. La interceptora queda en la escena
 * (`quedarse`): solo el operador la libera (#42).
 */
export function ejecucionAlDecidir(p: PropuestaEjecutable, d: DecisionEjecutable): { unidad: string; mision: DatosMision } | null {
  if (!decisionEjecuta(p, d) || !ACCIONES_DESPACHO.has(p.accion)) return null;
  const cambio = d.resultado === "cambiada" ? (d.cambio_a ?? null) : null;
  const unidad = cambio ? cambio.unidad : p.unidad;
  if (!unidad) return null;
  const destino = cambio ? cambio.destino : p.destino;
  return {
    unidad,
    mision: {
      destino: { lat: destino.lat, lon: destino.lon },
      incidente_id: p.incidente_id,
      propuesta_id: p.id,
      quedarse: p.rol === "interceptar",
    },
  };
}

/**
 * La misión que pide la decisión para la unidad de la propuesta, o null si no mueve a nadie.
 * Atajo de ejecucionAlDecidir sin versión cambiada.
 */
export function misionAlDecidir(p: PropuestaEjecutable, resultado: ResultadoDecision): DatosMision | null {
  return ejecucionAlDecidir(p, { resultado })?.mision ?? null;
}
