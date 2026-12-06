// Qué propuestas de un plan nuevo entran al incidente (PlaybookWorkflow, un ciclo por señal).
// Función pura: el playbook la corre dentro de step.do.
//
// - Una unidad que ya confirmó ese rol sigue en lo suyo: no se le pide otra aprobación.
// - Una unidad que el operador frenó o rechazó no vuelve al caso, en ningún rol (D32: frenar no
//   puede volver como otra propuesta que se ejecuta sola 15 s después; el motivo suele ser la
//   unidad, «está en otro procedimiento»). Igual que la patrulla más cercana (mundo/cercana.ts).
// - La patrulla más cercana y el re-objetivo (MundoAgent) ya piden ese móvil: no se duplica.
// - Una propuesta con veto que sigue pendiente y es la misma acción (misma unidad, rol, central
//   y destino a ≤ DESTINO_IGUAL_M) se mantiene: el plan nuevo no la vence ni reinicia la cuenta.
//   Solo en el reloj real, donde IncidenteAgent.cerrarVentana la cierra sola aunque el playbook
//   ya no la espere (en replay la cierra el plazo del escenario con el playbook).

import type { Decision, Propuesta } from "../contrato";
import { enRelojReal } from "../copiloto/central";
import { distanciaM } from "../especialistas/expediente";
import { esPropuestaDelMundo } from "../mundo/reobjetivo";

/** Distancia máxima entre dos destinos para que cuenten como el mismo punto. */
export const DESTINO_IGUAL_M = 25;

export interface PlanDepurado {
  /** Las propuestas del ciclo: nuevas o heredadas del plan anterior. */
  propuestas: Propuesta[];
  /** IDs de las heredadas: ya están en el expediente con su ventana; no se esperan otra vez. */
  heredadas: string[];
}

const clave = (p: Pick<Propuesta, "unidad" | "rol">) => `${p.unidad}|${p.rol}`;

/**
 * Filtra el plan nuevo contra lo que ya tiene el incidente. `nuevas` ya trae el vencimiento
 * (conVencimiento); las heredadas conservan su ID, creada_en y vence_en.
 */
export function depurarPlan(
  nuevas: readonly Propuesta[],
  previas: readonly Propuesta[],
  decisiones: readonly Decision[],
  ahoraMs: number,
): PlanDepurado {
  const confirmadas = new Set(previas.filter((p) => p.estado === "confirmada" && p.unidad).map(clave));
  const rechazadas = new Set(decisiones.filter((d) => d.rechazada === true).map((d) => d.propuesta_id));
  const frenadas = new Set(
    previas.filter((p) => p.unidad && (p.estado === "frenada" || rechazadas.has(p.id))).map((p) => p.unidad),
  );
  const delMundo = new Set(
    previas
      .filter((p) => esPropuestaDelMundo(p) && (p.estado === "pendiente" || p.estado === "confirmada"))
      .map((p) => p.unidad),
  );
  const vigentes = previas.filter(
    (p) =>
      p.estado === "pendiente" &&
      p.autonomia === "veto" &&
      p.unidad &&
      !esPropuestaDelMundo(p) &&
      !!p.creada_en &&
      enRelojReal(p.creada_en, ahoraMs),
  );

  const usadas = new Set<string>();
  const heredadas: string[] = [];
  const propuestas: Propuesta[] = [];
  for (const p of nuevas) {
    if (p.unidad && (confirmadas.has(clave(p)) || frenadas.has(p.unidad) || delMundo.has(p.unidad))) continue;
    const igual = p.unidad
      ? vigentes.find(
          (x) =>
            !usadas.has(x.id) &&
            x.unidad === p.unidad &&
            x.rol === p.rol &&
            x.central === p.central &&
            x.accion === p.accion &&
            distanciaM(x.destino, p.destino) <= DESTINO_IGUAL_M,
        )
      : undefined;
    if (igual) {
      usadas.add(igual.id);
      heredadas.push(igual.id);
      propuestas.push(igual);
    } else {
      propuestas.push(p);
    }
  }
  return { propuestas, heredadas };
}
