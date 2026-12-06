// Capa de agentes de IA para decisiones deterministas (issue #44, T27).
// Patrón: el algoritmo calcula el conjunto de candidatos y los tiempos (exactos);
// el agente decide cuál tomar y por qué, con contexto cualitativo; la persona decide siempre.
//
// Wrapper sobre pedirJson (zod) con presupuesto, caché por hash, fallback determinista y
// origen (red/cache/fallback) en cada salida. Cada salida dice origen, simulada y la
// justificación (la justificación va dentro del JSON del agente, validado por zod).
//
// Lo que NO hace:
// - Nunca reemplaza la decisión determinista: el agente propone, la persona decide.
// - Nunca inventa: si no hay salida válida, devuelve el fallback determinista.
// - Nunca recibe datos que el motor no le debe dar (la ruta "verdad", por ejemplo).

import { z } from "zod";
import {
  pedirJson,
  Presupuesto,
  type EnvLLM,
  type MensajeChat,
  type OpcionesChat,
} from "../clientes/llm";
import type { OrigenRespuesta } from "../contrato";

export interface Decision<T> {
  /** La salida validada por zod. Debe incluir `justificacion` (ver el contrato). */
  valor: T;
  /** "red" (vivo), "cache" (replay) o "fallback" (sin respuesta válida). */
  origen: OrigenRespuesta;
  /** true si lo que se midió es simulado (por defecto: MODO replay). */
  simulada: boolean;
  /** Clave de caché de la entrada ("<servicio>/<sha256>"). Sirve para registrar fixtures. */
  clave: string;
}

export interface OpcionesDecision<T> {
  /** Esquema de la salida. Debe incluir `justificacion: z.string()`. */
  esquema: z.ZodType<T>;
  sistema: string;
  usuario: string;
  /** Mensajes previos (ej. la transcripción anterior). */
  historial?: MensajeChat[];
  /** Respuesta determinista si no hay salida válida. Honesta: nulls, no inventos. */
  fallback: () => T;
  presupuesto?: Presupuesto;
  max_tokens?: number;
  /** true si el contexto es simulado (por defecto: MODO replay). */
  simulada?: boolean;
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">;
  /** Caché empaquetada para pruebas (por defecto: la del paquete). */
  empaquetada?: Readonly<Record<string, unknown>>;
}

/**
 * Pide una decisión con IA sobre un conjunto de candidatos.
 *
 * El algoritmo ya calculó los candidatos (rutas, asignaciones, señales): el agente recibe
 * ese conjunto y el contexto, y decide cuál tomar y por qué. El fallback es determinista y
 * es la fuente de verdad: si el agente no responde, o su salida no valida, la decisión es la
 * del fallback. La persona decide siempre: nada de esto despacha, avisa ni ejecuta.
 */
export async function decidir<T>(env: EnvLLM, op: OpcionesDecision<T>): Promise<Decision<T>> {
  const r = await pedirJson(env, {
    esquema: op.esquema,
    sistema: op.sistema,
    usuario: op.usuario,
    historial: op.historial,
    fallback: op.fallback,
    presupuesto: op.presupuesto,
    max_tokens: op.max_tokens,
    opciones: op.opciones,
    empaquetada: op.empaquetada,
  });
  return {
    valor: r.valor,
    origen: r.origen,
    simulada: op.simulada ?? env.MODO === "replay",
    clave: r.clave,
  };
}

/**
 * Devuelve la salida lista para emitir: el valor del agente + origen + simulada.
 * El tipo exige `justificacion` en la salida, para que nadie olvide la razón.
 */
export function salida<T extends { justificacion: string }>(
  d: Decision<T>,
): T & { origen: OrigenRespuesta; simulada: boolean } {
  return { ...d.valor, origen: d.origen, simulada: d.simulada };
}
