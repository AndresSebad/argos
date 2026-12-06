// Contrato de la puerta de voz (D29, #36): lo que el agente de ElevenLabs manda durante la llamada
// y el crimen que se registra en el mundo vivo (hack-agents, D28). hack-agents puede importar este
// archivo directo: no depende de nada exclusivo del MCP, solo de zod.
//
// Privacidad (Ley 21.719): nunca viaja el número que llama ni el audio. El vehículo va sin patente
// y la ubicación redondeada a ~100 m.

import { z } from "zod";

const texto = (max: number) => z.string().trim().max(max);

/**
 * Lo que manda la webhook tool `registrar_crimen` del agente. El LLM de ElevenLabs llena los campos
 * desde la conversación; `conversation_id` y `token_llamada` son variables dinámicas de la llamada.
 * Todo lo que la persona no dijo llega vacío o null: no se inventa.
 */
export const EntradaLlamada = z.object({
  conversation_id: texto(120).min(1),
  token_llamada: texto(200).min(1),
  tipo: texto(80).min(1).describe('Qué pasó, en palabras simples: "portonazo", "robo a transeúnte".'),
  lugar: texto(200).min(1).describe('Dónde, como lo dijo la persona: "Kennedy con Manquehue".'),
  comuna: texto(60).nullish().describe("Comuna si la persona la dijo."),
  huida: texto(200).nullish().describe('Hacia dónde huyeron: "por Kennedy hacia el poniente".'),
  vehiculo: texto(120).nullish().describe('Vehículo sin patente: "sedán gris".'),
  personas: z.coerce.number().int().min(1).max(20).nullish(),
  arma: z.enum(["si", "no", "no_se_sabe"]).default("no_se_sabe"),
  descripcion: texto(400).nullish().describe("Resumen breve de lo que pasó, sin nombres ni teléfonos."),
});
export type EntradaLlamada = z.infer<typeof EntradaLlamada>;

/** "comuna": solo se sabe la comuna; el punto es el centro de la comuna (aproximado). */
export type Precision = "lugar_conocido" | "esquina" | "geocodificado" | "comuna" | "sin_ubicar";

/** El crimen que entra al mundo vivo. Una llamada = un crimen (las correcciones lo actualizan). */
export interface CrimenLlamada {
  /** `LLA-` + conversation_id: estable durante toda la llamada. */
  id: string;
  conversation_id: string;
  /** ISO 8601. Primera vez que se registró. */
  recibido_en: string;
  /** ISO 8601. Última corrección. */
  actualizado_en: string;
  /** Cuántas veces el agente lo registró o corrigió en la llamada. */
  version: number;
  tipo: string;
  /** Categoría de Carabineros inferida del tipo, si calza (para la gravedad). */
  categoria: string | null;
  /** Escala D11: 10, 6, 3 o 1. Null si el tipo no calza con ninguna categoría. */
  gravedad: number | null;
  lugar: {
    texto: string;
    nombre: string | null;
    comuna: string | null;
    /** Redondeados a 3 decimales (~100 m). Null si no se pudo ubicar. */
    lat: number | null;
    lon: number | null;
    precision: Precision;
    /** Si el lugar es ambiguo (varias esquinas con ese nombre), las opciones para preguntar. */
    opciones?: string[];
  };
  huida: string | null;
  vehiculo: string | null;
  personas: number | null;
  arma: "si" | "no" | "no_se_sabe";
  descripcion: string | null;
  fuente: "Llamada a la central (agente de voz ElevenLabs)" | "Llamada a la central (Twilio)";
  /** Siempre true: la demo no recibe denuncias reales. */
  simulado: true;
}

/** Lo que el webhook le responde al agente para que lo diga en la llamada. */
export interface RespuestaAlAgente {
  registrado: boolean;
  crimen_id?: string;
  /** Frase corta para que el agente confirme en voz alta. */
  mensaje: string;
  /** Campos importantes que siguen faltando, para que el agente los pregunte. */
  faltan: string[];
}
