// Extracción con LLM de lo que dijo la persona en la llamada (Twilio transcribe; esto entiende).
// Mismo enfoque que backend/ingest (pipeline/extractor.py): API de chat compatible con OpenAI,
// Mistral por defecto (LLM_BASE_URL, LLM_MODEL, LLM_API_KEY). El LLM solo EXTRAE: tipo, categoría
// Ley STOP, lugar como texto, comuna, huida, vehículo, personas y arma. Las coordenadas las pone el
// geocodificador y la gravedad sale de la categoría (escala D11). Si no hay clave o la llamada falla,
// quedan las reglas de voz-twilio.ts.

import comunasGeo from "../ui/geo/comunas.json";
import { normalizar } from "./datos";
import { GRAVEDAD } from "./prevencion";
import type { EntradaLlamada } from "./voz-contrato";

export interface LlmEnv {
  /** Clave de la API (Mistral por defecto). Sin clave no se usa el LLM. Secret. */
  LLM_API_KEY?: string;
  /** API de chat compatible con OpenAI. Default https://api.mistral.ai/v1. */
  LLM_BASE_URL?: string;
  /** Default mistral-small-latest. */
  LLM_MODEL?: string;
}

export interface Extraccion {
  tipo: string;
  categoria: string | null;
  lugar: string | null;
  comuna: string | null;
  huida: string | null;
  vehiculo: string | null;
  personas: number | null;
  arma: EntradaLlamada["arma"];
  modelo: string;
}

export interface TextosLlamada {
  que: string;
  donde?: string | null;
  detalles?: string | null;
}

/** Twilio corta si el webhook tarda más de 15 s: el LLM tiene que contestar antes. */
const TIMEOUT_MS = 7000;

export const CATEGORIAS = Object.keys(GRAVEDAD);
const COMUNAS = (comunasGeo as unknown as { features: { properties: { nombre: string } }[] }).features.map(
  (f) => f.properties.nombre,
);

const SISTEMA = `Eres operador de una central de seguridad de la Región Metropolitana de Chile.
Recibes lo que dijo una persona por teléfono, transcrito por reconocimiento de voz: puede tener
errores de transcripción ("pórtico" o "portón" en un robo de auto suele ser "portonazo"). Extrae:

- tipo: qué pasó en 2 a 4 palabras simples ("portonazo", "robo con violencia", "robo de celular").
- categoria: una categoría EXACTA de la lista, o null si ninguna calza.
- lugar: dónde ocurrió, tal como se buscaría en un mapa: una esquina ("Tobalaba con Providencia"),
  una dirección con número, o un hito con su nombre ("Universidad del Desarrollo", "Metro Escuela
  Militar", "Mall Parque Arauco"). Sin la comuna. null si no lo dijo.
- comuna: una comuna EXACTA de la lista donde ocurrió. Puedes deducirla de un hito o calle muy
  conocidos. null si no se puede saber.
- huida: hacia dónde huyeron ("por Kennedy hacia el poniente"), o null.
- vehiculo: vehículo de los autores SIN patente ("sedán gris"), o null.
- personas: cuántos autores, o null.
- arma: "si", "no" o "no_se_sabe".

No inventes nada que la persona no haya dicho. No incluyas nombres, RUT, teléfonos ni patentes.
Responde solo JSON: {"tipo":..., "categoria":..., "lugar":..., "comuna":..., "huida":...,
"vehiculo":..., "personas":..., "arma":...}`;

function prompt(t: TextosLlamada): string {
  return [
    `Categorías: ${CATEGORIAS.join("; ")}`,
    `Comunas: ${COMUNAS.join("; ")}`,
    "",
    `¿Qué pasó?: ${t.que}`,
    t.donde ? `¿Dónde?: ${t.donde}` : null,
    t.detalles ? `¿Cómo huyeron, en qué vehículo y si había arma?: ${t.detalles}` : null,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

const texto = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s && s.toLowerCase() !== "null" ? s.slice(0, max) : null;
};

/** Valida lo que devolvió el modelo: lo que no está en las listas queda null. */
export function interpretar(contenido: string, modelo: string): Extraccion | null {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(contenido.replace(/^```(json)?|```$/g, "").trim());
  } catch {
    return null;
  }
  const tipo = texto(d.tipo, 80);
  if (!tipo) return null;
  const cat = texto(d.categoria, 80);
  const categoria = cat ? (CATEGORIAS.find((c) => normalizar(c) === normalizar(cat)) ?? null) : null;
  const com = texto(d.comuna, 60);
  const comuna = com ? (COMUNAS.find((c) => normalizar(c) === normalizar(com)) ?? null) : null;
  const personas = Number(d.personas);
  const arma = d.arma === "si" || d.arma === "no" ? d.arma : "no_se_sabe";
  return {
    tipo,
    categoria,
    lugar: texto(d.lugar, 200),
    comuna,
    huida: texto(d.huida, 200),
    vehiculo: texto(d.vehiculo, 120),
    personas: Number.isInteger(personas) && personas >= 1 && personas <= 20 ? personas : null,
    arma,
    modelo,
  };
}

/** null si no hay LLM_API_KEY o si el modelo falla: el que llama sigue con las reglas. */
export async function extraerLlamada(env: LlmEnv, t: TextosLlamada, f: typeof fetch = fetch): Promise<Extraccion | null> {
  if (!env.LLM_API_KEY) return null;
  const base = (env.LLM_BASE_URL ?? "https://api.mistral.ai/v1").replace(/\/$/, "");
  const modelo = env.LLM_MODEL ?? "mistral-small-latest";
  try {
    const r = await f(`${base}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.LLM_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: modelo,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SISTEMA },
          { role: "user", content: prompt(t) },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) {
      console.error("voz-llm: el LLM respondió", r.status);
      return null;
    }
    const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    return interpretar(j.choices?.[0]?.message?.content ?? "", modelo);
  } catch (err) {
    console.error("voz-llm: falló la extracción", String(err));
    return null;
  }
}
