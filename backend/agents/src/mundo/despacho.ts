// Qué misión sale de una decisión del operador (#37, #42, #43). Puro.
//
// Un móvil sale de su ronda (o cambia de destino) SOLO cuando el operador confirma una
// propuesta de despacho o de corte de ruta. Con "cambiada" (el operador la rechaza o la cambia)
// o sin decisión, el móvil sigue en lo suyo. Lo usa CentralAgent.decidirPropuesta.
//
// D32 (ventana de veto): dentro de la ventana, una propuesta "cambiada" también mueve el móvil:
// la versión cambiada se ejecuta. Sin veto, "cambiada" no mueve a nadie.

import type { Propuesta, ResultadoDecision } from "../contrato";
import type { DatosMision } from "./rondas";

/** Acciones que, confirmadas, mandan al móvil al destino de la propuesta. */
export const ACCIONES_DESPACHO: ReadonlySet<Propuesta["accion"]> = new Set<Propuesta["accion"]>(["unidad.despachar", "ruta.cortar"]);

/**
 * La misión que pide la decisión, o null si no mueve a nadie. La interceptora queda en la
 * escena (`quedarse`): solo el operador la libera (#42).
 *
 * En la ventana de veto (D32), una propuesta "cambiada" también mueve el móvil: la versión
 * cambiada se ejecuta. Fuera de la ventana, "cambiada" no mueve a nadie.
 */
export function misionAlDecidir(
  p: Pick<Propuesta, "id" | "unidad" | "accion" | "destino" | "incidente_id" | "rol" | "autonomia">,
  resultado: ResultadoDecision,
): DatosMision | null {
  const mueve = resultado === "confirmada" || (resultado === "cambiada" && p.autonomia === "veto");
  if (!mueve || !p.unidad || !ACCIONES_DESPACHO.has(p.accion)) return null;
  return {
    destino: { lat: p.destino.lat, lon: p.destino.lon },
    incidente_id: p.incidente_id,
    propuesta_id: p.id,
    quedarse: p.rol === "interceptar",
  };
}
