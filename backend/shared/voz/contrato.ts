// Contrato de la puerta de voz (D29): lo que se entiende de una llamada y el crimen que se registra
// en el mundo vivo. Lo escribe argos-voz, lo lee argos-mcp (llamadas_recientes, mapa) y argos-agents
// lo recibe como Señal. Solo tipos y funciones puras: sin dependencias, para que cualquiera lo importe.
//
// Privacidad (Ley 21.719): nunca viaja el número que llama ni el audio. La ubicación va redondeada
// a ~100 m.

/** Lo que se entendió de la llamada en un paso de la conversación. Lo no dicho llega null: no se inventa. */
export interface EntradaLlamada {
  /** CallSid de Twilio o id de la conversación de ElevenLabs: estable durante toda la llamada. */
  conversation_id: string;
  /** Qué pasó, en palabras simples: "portonazo", "robo a transeúnte". */
  tipo: string;
  /** Dónde, como lo dijo la persona: "Kennedy con Manquehue". */
  lugar: string;
  comuna?: string | null;
  /** Hacia dónde huyeron: "por Kennedy hacia el poniente". */
  huida?: string | null;
  /** Vehículo, con la patente si la dijo: "sedán gris BBCL12". */
  vehiculo?: string | null;
  personas?: number | null;
  arma: "si" | "no" | "no_se_sabe";
  /** Resumen breve de lo que pasó. */
  descripcion?: string | null;
}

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
  /** Cuántas veces se registró o corrigió en la llamada. */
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
  /** Twilio (twilio.ts) o el agente de voz de ElevenLabs por WhatsApp o navegador (agente.ts). */
  fuente: "Llamada a la central (Twilio)" | "Llamada a la central (agente de voz ElevenLabs)";
  /** Siempre true: la demo no recibe denuncias reales. */
  simulado: true;
}

/** Datos importantes que faltan en el crimen, para preguntarlos o para que el operador los revise. */
export function faltantes(c: CrimenLlamada): string[] {
  const f: string[] = [];
  if (c.lugar.opciones?.length) f.push(`la comuna: hay varias esquinas con ese nombre (${c.lugar.opciones.join("; ")})`);
  else if (c.lugar.precision === "sin_ubicar" || c.lugar.precision === "comuna") f.push("una esquina o un punto de referencia del lugar");
  if (!c.huida) f.push("hacia dónde huyeron");
  if (!c.vehiculo) f.push("en qué vehículo y su patente");
  if (c.arma === "no_se_sabe") f.push("si vio un arma");
  return f;
}
