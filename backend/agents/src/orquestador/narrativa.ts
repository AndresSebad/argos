// Narrativa del agente de IA de la unión en el flujo real (T33, cablea T30).
//
// Solo cuando la regla no decide y Jev desempata ("dudoso" → unida por Jev). Jev sigue
// decidiendo el veredicto; el agente da el "por qué" en una línea. Sin respuesta válida
// (fallback), no hay narrativa: vale la razón de la regla (RazonUnion.texto).

import type { EnvLLM, OpcionesChat } from "../clientes/llm";
import { CONFIG } from "../config";
import type { NarrativaIA, RazonUnion, ResumenIncidente, Senal } from "../contrato";
import { textoSeguro } from "../incidente/caso";
import { decidirUnion } from "./agente";

/** Caracteres máximos de la narrativa. */
const MAX_TEXTO = 300;

/** La narrativa de una unión que decidió Jev. Null si el agente no respondió. */
export async function narrarUnion(
  env: EnvLLM,
  senal: Senal,
  inc: ResumenIncidente,
  razon: RazonUnion,
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<NarrativaIA | null> {
  const r = await decidirUnion(
    env,
    senal,
    inc,
    // El veredicto final es de Jev: unir. La razón de la regla es el fallback.
    { veredicto: "unir", razon: razon.texto },
    { razonamiento: CONFIG.agentes_ia.razonamiento, timeout_ms: CONFIG.agentes_ia.timeout_ms, ...opciones },
  );
  if (r.origen === "fallback") {
    console.warn(`IA unión ${senal.id} → ${inc.id}: sin respuesta válida (fallback); vale la razón de la regla.`);
    return null;
  }
  console.info(`IA unión ${senal.id} → ${inc.id}: narrativa del agente (origen ${r.origen}).`);
  return { texto: textoSeguro(r.justificacion).slice(0, MAX_TEXTO), origen: r.origen, simulada: r.simulada };
}
