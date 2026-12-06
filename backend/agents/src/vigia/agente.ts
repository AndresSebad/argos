// Agente de IA para el vigía (issue #46, T29): decide si un cluster de señales es ruido
// o un hecho real. Las reglas detectan el cluster (3 señales del mismo tipo en el mismo
// sector en una hora, fuera de lo normal); el agente da el juicio cualitativo.
//
// El fallback es la regla: el cluster es un hecho (la alerta se mantiene). La persona
// decide siempre: nada de esto emite alertas ni despacha.

import { z } from "zod";
import { decidir, salida } from "../agentes/capa";
import type { EnvLLM, OpcionesChat } from "../clientes/llm";
import type { OrigenRespuesta, Senal, TipoIncidente } from "../contrato";

export interface ContextoVigia {
  /** Regla que disparó el cluster ("concentracion", "fuera_de_lo_normal", ...). */
  regla?: string | null;
  /** Sector donde se concentraron (null si no aplica). */
  sector?: string | null;
  /** Tipo de hecho del cluster (null si no se sabe). */
  tipo?: TipoIncidente | null;
}

export interface SalidaRuido {
  es_hecho: boolean;
  justificacion: string;
  origen: OrigenRespuesta;
  simulada: boolean;
}

const esquema = z.object({
  es_hecho: z.boolean(),
  justificacion: z.string(),
});

/** El juicio del agente sobre un cluster de señales. */
export async function decidirRuido(
  env: EnvLLM,
  senales: Senal[],
  contexto: ContextoVigia = {},
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<SalidaRuido> {
  const lista = senales
    .map((s, i) => `${i + 1}. [${s.fuente}] ${s.extracto} (${s.recibida_en})`)
    .join("\n");
  const d = await decidir(env, {
    esquema,
    sistema:
      "Eres el juez del vigía. Las reglas detectaron un cluster de señales en el mismo sector. " +
      "Tu tarea: decidir si es ruido (celebración, noticia falsa, copia de un relato) o un hecho real. " +
      "Si dudas, di que es hecho: es mejor avisar de más. Responde solo el JSON.",
    usuario:
      `Cluster de señales detectado por el vigía:\n${lista}\n\n` +
      `Contexto: regla ${contexto.regla ?? "?"}, sector ${contexto.sector ?? "?"}, tipo ${contexto.tipo ?? "?"}.\n\n` +
      `¿Es ruido o un hecho real?`,
    fallback: () => ({
      es_hecho: true,
      justificacion: "El vigía detectó un cluster de señales; la regla lo trata como un hecho.",
    }),
    simulada: senales.some((s) => s.simulada),
    opciones,
  });
  return salida(d);
}
