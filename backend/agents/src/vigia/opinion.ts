// Segunda opinión del agente de IA del vigía en el flujo real (T33, cablea T29).
//
// Solo cuando la P de Jev de las señales de la alerta queda en la banda "señal" de D16
// (0,5 a 0,8): ahí Jev no alcanza para avisar solo y el operador gana con una razón en texto.
// Bajo 0,5 (revisión humana) o desde 0,8 (aviso automático), no se pregunta.
//
// Jev y las reglas siguen decidiendo: la alerta sale igual, con o sin opinión. El agente no la
// quita, no avisa ni despacha. Sin respuesta válida (fallback), la alerta queda como estaba.

import { confianzaGrupo, nivelJev } from "../autonomia";
import type { EnvLLM, OpcionesChat } from "../clientes/llm";
import { CONFIG } from "../config";
import type { AlertaVigia, Senal } from "../contrato";
import { textoSeguro } from "../incidente/caso";
import { decidirRuido } from "./agente";

/** Caracteres máximos del texto del agente que se guarda en la alerta. */
const MAX_TEXTO = 300;

/** true si la P de Jev de las señales (fuentes independientes, D16) queda entre 0,5 y 0,8. */
export function enBandaSenal(senales: readonly Senal[]): boolean {
  return senales.length > 0 && nivelJev(confianzaGrupo(senales)) === "senal";
}

/**
 * La alerta con la segunda opinión del agente, si corresponde. Devuelve la misma alerta si las
 * señales no están en la banda, si el agente no responde o si falla.
 */
export async function conSegundaOpinion(
  env: EnvLLM,
  alerta: AlertaVigia,
  senales: readonly Senal[],
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<AlertaVigia> {
  if (!enBandaSenal(senales)) return alerta;
  try {
    const r = await decidirRuido(
      env,
      [...senales],
      { regla: alerta.regla, sector: alerta.sector, tipo: alerta.tipo },
      { razonamiento: CONFIG.agentes_ia.razonamiento, timeout_ms: CONFIG.agentes_ia.timeout_ms, ...opciones },
    );
    if (r.origen === "fallback") {
      console.warn(`IA vigía ${alerta.id}: sin respuesta válida (fallback); la alerta sale sin segunda opinión.`);
      return alerta;
    }
    console.info(`IA vigía ${alerta.id}: segunda opinión del agente (origen ${r.origen}, es_hecho ${r.es_hecho}).`);
    return {
      ...alerta,
      segunda_opinion: {
        es_hecho: r.es_hecho,
        texto: textoSeguro(r.justificacion).slice(0, MAX_TEXTO),
        origen: r.origen,
        simulada: r.simulada || alerta.simulada,
      },
    };
  } catch (e) {
    console.warn(`IA vigía ${alerta.id}: el agente falló (${e instanceof Error ? e.name : "error"}); la alerta sale sin segunda opinión.`);
    return alerta;
  }
}
