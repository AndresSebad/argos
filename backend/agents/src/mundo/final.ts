// Qué hace cada patrulla cuando termina la persecución (#42). Puro.
//
// - Atrapado: la interceptora (rol interceptar o la que capturó) queda en la escena hasta que
//   el operador la libera (liberarMovil). Las demás con misión en el incidente vuelven solas a
//   su ronda, con aviso en la bitácora.
// - Escapado: todas vuelven solas, con aviso. No hay escena que cuidar.
//
// Nada aquí manda una unidad a un punto nuevo. Un re-objetivo (el auto cambia de ruta en un
// cruce) es una propuesta que espera al operador (#43, src/mundo/reobjetivo.ts), nunca un
// movimiento automático.

import type { CentralId, Decision, Propuesta } from "../contrato";
import type { FinalCriminal } from "../criminal/criminal";
import { ejecucionAlDecidir } from "./despacho";

export interface UnidadDeCentral {
  unidad: string;
  central: CentralId;
}

export interface PlanFinal {
  /** Quedan en la escena: solo el operador las libera. */
  en_escena: UnidadDeCentral[];
  /** Vuelven solas a su ronda (sin aprobación), con aviso en la bitácora. */
  vuelven: UnidadDeCentral[];
  /** true en el escape: también vuelve una unidad que estaba en escena. */
  incluye_escena: boolean;
}

type UnidadConMision = UnidadDeCentral & { rol: Propuesta["rol"] };

/** Resuelve las unidades que salieron según las decisiones guardadas. */
export function misionesEjecutadas(propuestas: readonly Propuesta[], decisiones: readonly Decision[]): UnidadConMision[] {
  const porPropuesta = new Map(decisiones.map((d) => [d.propuesta_id, d]));
  const conMision: UnidadConMision[] = [];
  for (const p of propuestas) {
    if (p.estado !== "confirmada" && p.estado !== "cambiada") continue;
    const d = porPropuesta.get(p.id);
    // Las propuestas confirmadas de estados antiguos pueden no tener una decisión guardada.
    const decision = d?.resultado === p.estado ? d : p.estado === "confirmada" ? { resultado: p.estado } as const : null;
    const sale = decision && ejecucionAlDecidir(p, decision);
    if (sale) conMision.push({ unidad: sale.unidad, central: p.central, rol: p.rol });
  }
  return conMision;
}

/** Reparte las unidades que salieron en misión según el final. */
export function planFinal(final: FinalCriminal, propuestas: readonly Propuesta[], decisiones: readonly Decision[] = []): PlanFinal {
  const conMision = new Map<string, UnidadConMision>();
  for (const mision of misionesEjecutadas(propuestas, decisiones)) {
    const previa = conMision.get(mision.unidad);
    // Si la unidad tuvo más de un rol, manda el de interceptar.
    if (!previa || mision.rol === "interceptar") conMision.set(mision.unidad, mision);
  }

  if (final.resultado === "escapado") {
    return { en_escena: [], vuelven: [...conMision.values()].map(({ unidad, central }) => ({ unidad, central })), incluye_escena: true };
  }

  const en_escena: UnidadDeCentral[] = [{ unidad: final.unidad, central: final.central as CentralId }];
  const vuelven: UnidadDeCentral[] = [];
  for (const u of conMision.values()) {
    if (u.unidad === final.unidad) continue;
    (u.rol === "interceptar" ? en_escena : vuelven).push({ unidad: u.unidad, central: u.central });
  }
  return { en_escena, vuelven, incluye_escena: false };
}
