// Agente de IA para la unión (issue #47, T30): da el "por qué" de la unión cuando la regla
// no decide. Jev sigue decidiendo el veredicto (unir/no_unir); el agente da la narrativa.
//
// El fallback es la regla: la razón determinista de evaluarUnion. La persona decide siempre.

import { z } from "zod";
import { decidir, salida } from "../agentes/capa";
import type { EnvLLM, OpcionesChat } from "../clientes/llm";
import type { OrigenRespuesta, ResumenIncidente, Senal } from "../contrato";

export interface ContextoUnion {
  /** Veredicto de la regla ("unir", "dudoso", "no_unir"). */
  veredicto?: "unir" | "dudoso" | "no_unir" | null;
  /** La razón determinista de la regla (para el fallback). */
  razon?: string | null;
}

export interface SalidaUnion {
  justificacion: string;
  origen: OrigenRespuesta;
  simulada: boolean;
}

const esquema = z.object({
  justificacion: z.string(),
});

/** La narrativa de la unión (o de la no unión). */
export async function decidirUnion(
  env: EnvLLM,
  senal: Senal,
  incidente: ResumenIncidente,
  contexto: ContextoUnion = {},
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<SalidaUnion> {
  const d = await decidir(env, {
    esquema,
    sistema:
      "Eres el narrador de la unión. Una señal llegó cerca de un incidente abierto. " +
      "Jev (el clasificador) decidió el veredicto; tu tarea es dar el por qué de la unión o de la " +
      "no unión, en una línea, citando los datos: minutos, distancia, tipo, vehículo. No cambies el veredicto.",
    usuario:
      `Señal: ${senal.extracto}\n` +
      `Fuente: ${senal.fuente} · recibida: ${senal.recibida_en}\n` +
      `Incidente ${incidente.id}: tipo ${incidente.tipo ?? "?"}, comuna ${incidente.comuna_actual ?? "?"}, ` +
      `última señal ${incidente.ultima_senal_en}, vehículo ${incidente.vehiculo?.marca_modelo ?? "?"} ${incidente.vehiculo?.color ?? ""}\n` +
      `Veredicto de la regla: ${contexto.veredicto ?? "?"}\n\n` +
      `¿Por qué se une (o no se une) esta señal al incidente?`,
    fallback: () => ({
      justificacion: contexto.razon ?? "La regla no decidió; la razón determinista es la de la regla.",
    }),
    simulada: senal.simulada || incidente.simulada,
    opciones,
  });
  return salida(d);
}
