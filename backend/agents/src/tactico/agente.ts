// Agente de IA para la asignación de unidades (issue #48, T31): propone ajustes a la
// asignación con contexto cualitativo ("la unidad X está cerca, mejor para seguir").
// La heurística sigue siendo la fuente de verdad; el agente propone ajustes y la persona
// decide. El fallback es la heurística: sin ajustes.

import { z } from "zod";
import { decidir, salida } from "../agentes/capa";
import type { EnvLLM, OpcionesChat } from "../clientes/llm";
import type { OrigenRespuesta } from "../contrato";
import type { PropuestaMotor } from "../../../shared/tactico/tipos";

export interface AjusteAsignacion {
  /** ID de la unidad que cambiaría. */
  unidad: string;
  /** Punto al que se movería (nodo o nombre). Null para quitar la asignación. */
  a_punto: string | null;
  /** Por qué. */
  motivo: string;
}

export interface ContextoAsignacion {
  /** Texto de las señales / boletines para el contexto cualitativo. */
  senales?: string | null;
  /** Notas del operador. */
  notas?: string | null;
}

export interface SalidaAsignacion {
  ajustes: AjusteAsignacion[];
  justificacion: string;
  origen: OrigenRespuesta;
  simulada: boolean;
}

const esquema = z.object({
  ajustes: z.array(
    z.object({
      unidad: z.string(),
      a_punto: z.string().nullable(),
      motivo: z.string(),
    }),
  ),
  justificacion: z.string(),
});

/** Los ajustes propuestos por el agente sobre la asignación determinista. */
export async function decidirAsignacion(
  env: EnvLLM,
  propuestas: PropuestaMotor[],
  contexto: ContextoAsignacion = {},
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<SalidaAsignacion> {
  const seg = (n: number | null) => (n === null ? "s/d" : `${Math.round(n)} s`);
  const lista = propuestas
    .filter((p) => p.unidad !== null)
    .map((p) => `- ${p.unidad} (${p.rol}): ${p.destino.nombre ?? `${p.destino.lat}, ${p.destino.lon}`}, eta ${seg(p.eta)}, margen ${seg(p.margen)}`)
    .join("\n");
  const d = await decidir(env, {
    esquema,
    sistema:
      "Eres el estratega del plan. La heurística asignó cada unidad a un punto. Tu tarea: proponer " +
      "ajustes (qué unidad cambiaría, a qué punto) con un motivo en una línea. La heurística sigue " +
      "siendo la fuente de verdad: propones ajustes, la persona decide. Si no hay ajustes, ajustes es []. " +
      "No inventes unidades ni puntos que no estén en la asignación.",
    usuario:
      `Asignación actual (heurística):\n${lista}\n\n` +
      (contexto.senales ? `Señales: ${contexto.senales}\n` : "") +
      (contexto.notas ? `Notas del operador: ${contexto.notas}\n` : "") +
      `\n¿Qué ajustes proponerías?`,
    fallback: () => ({
      ajustes: [],
      justificacion: "La heurística ya es la mejor asignación.",
    }),
    simulada: propuestas.some((p) => p.simulada),
    opciones,
  });
  return salida(d);
}
