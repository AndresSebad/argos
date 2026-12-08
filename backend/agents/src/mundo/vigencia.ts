// Las unidades que carga el replay no se mueven solas: son una posición fija del escenario. Se
// muestran mientras el replay las acaba de mandar; después salen de la lista, para que en la sala
// queden solo las patrullas del mundo vivo (y las que reporte un GPS real).

import { CONFIG } from "../config";
import type { Unidad } from "../contrato";

/** Clave del storage del DO: unidad → hora real (ms) en que llegó su última actualización. */
export const CLAVE_RECIBIDAS = "replay:recibidas";

export type Recibidas = Record<string, number>;

/** Quita las unidades del replay que no se actualizaron hace poco. Puro. */
export function unidadesVigentes(unidades: readonly Unidad[], recibidas: Recibidas, ahora: number): Unidad[] {
  const plazo_ms = CONFIG.replay.unidades_vigentes_min * 60_000;
  return unidades.filter((u) => !u.simulada || u.mundo_vivo || ahora - (recibidas[u.id] ?? 0) < plazo_ms);
}
