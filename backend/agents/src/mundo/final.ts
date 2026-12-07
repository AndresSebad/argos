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

import type { CentralId, Expediente, Propuesta } from "../contrato";
import type { FinalCriminal } from "../criminal/criminal";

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

/** Reparte las unidades con despacho confirmado en el incidente según el final. */
export function planFinal(final: FinalCriminal, propuestas: readonly Propuesta[]): PlanFinal {
  const conMision = new Map<string, UnidadDeCentral & { rol: Propuesta["rol"] }>();
  for (const p of propuestas) {
    if (p.estado !== "confirmada" || !p.unidad) continue;
    const previa = conMision.get(p.unidad);
    // Si la unidad tuvo más de un rol, manda el de interceptar.
    if (!previa || p.rol === "interceptar") conMision.set(p.unidad, { unidad: p.unidad, central: p.central, rol: p.rol });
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

/**
 * ¿Sigue la persecución? No, si el caso está cerrado o si el mundo ya anotó el final (atrapado o
 * escapado). Una propuesta que vence en su ventana de veto después de eso no despacha a nadie.
 */
export function persecucionEnCurso(e: Pick<Expediente, "incidente" | "hallazgos">): boolean {
  if (e.incidente && e.incidente.estado !== "abierto") return false;
  return !e.hallazgos.some((h) => {
    const r = (h.datos as { resultado?: unknown } | null)?.resultado;
    return h.especialista === "mundo" && (r === "atrapado" || r === "escapado");
  });
}
