// Jev (TypeSafe AI) en Workers AI: env.AI.run("typesafe/jev", { state, questions }).
// Mismo formato que backend/ingest/src/app/classifiers/jev.py.
//
// Jev decide, el LLM escribe. Jev no extrae texto libre: solo responde preguntas con tipo.
// - choice: una opción de una lista, con su probabilidad.
// - score: un nivel de una escala ordenada.
// - noul: la probabilidad de que una afirmación sea verdad.
//
// Si Jev falla (o falta en la caché del replay), responde la función de reglas que pasa quien
// llama. Sin reglas, un valor neutro. Cada respuesta dice su `origen`.

import { CONFIG } from "../config";
import type { OrigenRespuesta } from "../contrato";
import { conCache, type EnvCache } from "./cache";

export type EnvJev = EnvCache & { AI?: Pick<Ai, "run"> };

// ─── Formato de Jev ──────────────────────────────────────────────────────────

export interface PreguntaChoice {
  type: "choice";
  instructions: string;
  /** opción → descripción. */
  criteria: Record<string, string>;
}

export interface PreguntaScore {
  type: "score";
  instructions: string;
  /** Niveles en orden, del más bajo al más alto. Ej. "1: molestia menor". */
  criteria: string[];
}

export interface PreguntaNoul {
  type: "noul";
  instructions: string;
  criteria: { true: string; false: string };
}

export type PreguntaJev = PreguntaChoice | PreguntaScore | PreguntaNoul;

export interface SolicitudJev {
  /** El caso: texto de la señal, fuente, fecha, comuna... Sin datos de personas. */
  state: Record<string, unknown>;
  questions: Record<string, PreguntaJev>;
}

/** Respuesta cruda de una pregunta. Jev usa la clave según el tipo. */
export interface RespuestaCrudaPregunta {
  choice?: string;
  score?: string | number;
  noul?: number;
  probabilities?: Record<string, number>;
  confidence?: number;
}

export interface RespuestaJevCruda {
  model?: string;
  answers: Record<string, RespuestaCrudaPregunta>;
}

// ─── Respuestas interpretadas ────────────────────────────────────────────────

export interface RespuestaChoice {
  valor: string;
  p: number;
  probabilidades: Record<string, number>;
  origen: OrigenRespuesta;
}

export interface RespuestaScore {
  /** Índice 1..n del nivel elegido. */
  nivel: number;
  p: number;
  probabilidades: Record<number, number>;
  origen: OrigenRespuesta;
}

export interface RespuestaNoul {
  /** P(la afirmación es verdad). */
  p: number;
  origen: OrigenRespuesta;
}

// ─── Llamada ─────────────────────────────────────────────────────────────────

/**
 * Llama a Jev con varias preguntas a la vez (más barato que una por una).
 * `reglas` arma una respuesta cruda de respaldo con el mismo formato.
 */
export async function preguntarJev(
  env: EnvJev,
  solicitud: SolicitudJev,
  reglas?: () => RespuestaJevCruda,
): Promise<{ respuesta: RespuestaJevCruda; origen: OrigenRespuesta }> {
  const entrada = recortarEstado(solicitud);
  const resultado = await conCache<RespuestaJevCruda>(env, {
    servicio: "jev",
    entrada: { modelo: CONFIG.jev.modelo, ...entrada },
    llamar: async () => {
      if (!env.AI) throw new Error("Falta el binding AI");
      const crudo = await env.AI.run(CONFIG.jev.modelo, entrada as unknown as Record<string, unknown>);
      return validarRespuestaJev(crudo);
    },
    fallback: () => (reglas ? reglas() : respuestaNeutra(solicitud)),
    validar: validarRespuestaJev,
  });
  return { respuesta: resultado.valor, origen: resultado.origen };
}

/** Choice: elige una opción. `reglas` devuelve la opción de respaldo y su probabilidad. */
export async function choice(
  env: EnvJev,
  state: Record<string, unknown>,
  pregunta: Omit<PreguntaChoice, "type">,
  reglas?: () => { valor: string; p: number },
): Promise<RespuestaChoice> {
  const { respuesta, origen } = await preguntarJev(
    env,
    { state, questions: { q: { type: "choice", ...pregunta } } },
    reglas
      ? () => {
          const r = reglas();
          return { answers: { q: { choice: r.valor, probabilities: { [r.valor]: r.p } } } };
        }
      : undefined,
  );
  return { ...interpretarChoice(respuesta.answers.q, Object.keys(pregunta.criteria)), origen };
}

/** Score: elige un nivel de la escala. */
export async function score(
  env: EnvJev,
  state: Record<string, unknown>,
  pregunta: Omit<PreguntaScore, "type">,
  reglas?: () => { nivel: number; p: number },
): Promise<RespuestaScore> {
  const { respuesta, origen } = await preguntarJev(
    env,
    { state, questions: { q: { type: "score", ...pregunta } } },
    reglas
      ? () => {
          const r = reglas();
          return { answers: { q: { score: r.nivel, probabilities: { [r.nivel]: r.p } } } };
        }
      : undefined,
  );
  return { ...interpretarScore(respuesta.answers.q, pregunta.criteria), origen };
}

/** Noul: probabilidad de que la afirmación sea verdad. */
export async function noul(
  env: EnvJev,
  state: Record<string, unknown>,
  pregunta: Omit<PreguntaNoul, "type">,
  reglas?: () => number,
): Promise<RespuestaNoul> {
  const { respuesta, origen } = await preguntarJev(
    env,
    { state, questions: { q: { type: "noul", ...pregunta } } },
    reglas ? () => ({ answers: { q: { noul: reglas() } } }) : undefined,
  );
  return { p: interpretarNoul(respuesta.answers.q), origen };
}

// ─── Interpretación (puro) ───────────────────────────────────────────────────

/** Valida la forma mínima de la respuesta. Lanza si no tiene `answers`. */
export function validarRespuestaJev(valor: unknown): RespuestaJevCruda {
  if (!valor || typeof valor !== "object") throw new Error("Respuesta de Jev vacía");
  const answers = (valor as { answers?: unknown }).answers;
  if (!answers || typeof answers !== "object") throw new Error("Respuesta de Jev sin answers");
  const model = (valor as { model?: unknown }).model;
  return { model: typeof model === "string" ? model : undefined, answers: answers as RespuestaJevCruda["answers"] };
}

/** Opción elegida y su probabilidad. Si la opción no es válida, la más probable; si no, la primera. */
export function interpretarChoice(
  r: RespuestaCrudaPregunta | undefined,
  opciones: string[],
): Omit<RespuestaChoice, "origen"> {
  const probabilidades = filtrarNumeros(r?.probabilities);
  let valor = r?.choice && opciones.includes(r.choice) ? r.choice : undefined;
  if (!valor) {
    const validas = Object.entries(probabilidades).filter(([k]) => opciones.includes(k));
    valor = validas.sort((a, b) => b[1] - a[1])[0]?.[0] ?? opciones[0];
  }
  const p = probabilidades[valor] ?? r?.confidence ?? 1 / Math.max(1, opciones.length);
  return { valor, p, probabilidades };
}

/** Nivel 1..n desde el texto del criterio ("3: ..."), un número o las probabilidades. */
export function interpretarScore(
  r: RespuestaCrudaPregunta | undefined,
  niveles: string[],
): Omit<RespuestaScore, "origen"> {
  const n = niveles.length;
  const aNivel = (v: unknown): number | null => {
    if (typeof v === "number" && Number.isFinite(v)) return Math.max(1, Math.min(n, Math.round(v)));
    if (typeof v !== "string") return null;
    const texto = v.trim();
    const i = niveles.findIndex((nivel, k) => texto === nivel || texto.startsWith(`${k + 1}:`) || texto === String(k + 1));
    return i >= 0 ? i + 1 : null;
  };
  const probabilidades: Record<number, number> = {};
  for (const [k, p] of Object.entries(filtrarNumeros(r?.probabilities))) {
    const nivel = aNivel(k) ?? aNivel(Number(k));
    if (nivel) probabilidades[nivel] = p;
  }
  let nivel = aNivel(r?.score);
  if (nivel === null) {
    const mejor = Object.entries(probabilidades).sort((a, b) => b[1] - a[1])[0];
    nivel = mejor ? Number(mejor[0]) : Math.ceil(n / 2);
  }
  const p = probabilidades[nivel] ?? r?.confidence ?? 1 / Math.max(1, n);
  return { nivel, p, probabilidades };
}

/** P(verdad). Acepta `noul` o probabilities.true. Sin dato: 0,5. */
export function interpretarNoul(r: RespuestaCrudaPregunta | undefined): number {
  if (typeof r?.noul === "number") return acotar(r.noul);
  const p = r?.probabilities?.true;
  return typeof p === "number" ? acotar(p) : 0.5;
}

/** Respuesta neutra sin modelo ni reglas. */
export function respuestaNeutra(solicitud: SolicitudJev): RespuestaJevCruda {
  const answers: Record<string, RespuestaCrudaPregunta> = {};
  for (const [clave, q] of Object.entries(solicitud.questions)) {
    if (q.type === "choice") answers[clave] = { choice: Object.keys(q.criteria)[0] };
    else if (q.type === "score") answers[clave] = { score: Math.ceil(q.criteria.length / 2) };
    else answers[clave] = { noul: 0.5 };
  }
  return { model: "neutro", answers };
}

function recortarEstado(solicitud: SolicitudJev): SolicitudJev {
  const state: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(solicitud.state)) {
    state[k] = typeof v === "string" ? v.slice(0, CONFIG.jev.max_caracteres) : v;
  }
  return { state, questions: solicitud.questions };
}

function filtrarNumeros(valor: unknown): Record<string, number> {
  const salida: Record<string, number> = {};
  if (!valor || typeof valor !== "object") return salida;
  for (const [k, v] of Object.entries(valor)) if (typeof v === "number") salida[k] = v;
  return salida;
}

function acotar(p: number): number {
  return Math.max(0, Math.min(1, p));
}
