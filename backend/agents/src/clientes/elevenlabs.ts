// ElevenLabs Scribe: transcripción de la llamada. Ver docs/research/10-voz-intake.md.
//
// - Realtime: el navegador abre el WebSocket directo a ElevenLabs con un token de un solo uso
//   (POST /v1/single-use-token/realtime_scribe). La clave nunca sale del Worker.
//   Eventos: partial_transcript (interino) y committed_transcript (final del segmento).
//   El front manda cada committed a CentralAgent.agregarTranscripcion().
// - Archivo: POST /v1/speech-to-text con el audio completo (plan B y replay).
//
// En replay no hay red: el token es simulado y la transcripción sale de la caché (por hash del
// audio) o de la transcripción guardada en el escenario.

import { CONFIG } from "../config";
import type { OrigenRespuesta } from "../contrato";
import type { Env } from "../env";
import { conCache, sha256, type EnvCache } from "./cache";

export type EnvElevenLabs = EnvCache & Partial<Pick<Env, "ELEVENLABS_API_KEY">>;

const API = "https://api.elevenlabs.io";
const WSS = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";

export interface TokenRealtime {
  /** Token de un solo uso para el parámetro `token` del WebSocket. */
  token: string;
  /** URL del WebSocket con modelo, idioma y keyterms. Incluye el token. */
  url: string;
  modelo: string;
  /** true en replay: no hay WebSocket real; el front usa la transcripción del escenario. */
  simulada: boolean;
}

export interface PalabraTranscrita {
  text: string;
  start: number;
  end: number;
  type?: string;
  speaker_id?: string;
}

export interface Transcripcion {
  texto: string;
  idioma: string | null;
  palabras: PalabraTranscrita[];
  origen: OrigenRespuesta;
}

export interface OpcionesRealtime {
  modelo?: string;
  idioma?: string;
  keyterms?: readonly string[];
  /** "manual" (por defecto) o "vad". */
  commit_strategy?: "manual" | "vad";
  /** Para pruebas: reemplaza fetch. */
  fetch?: typeof fetch;
}

/** Arma la URL del WebSocket realtime. Puro. */
export function urlRealtime(token: string, opciones: OpcionesRealtime = {}): string {
  const url = new URL(WSS);
  url.searchParams.set("model_id", opciones.modelo ?? CONFIG.elevenlabs.modelo_realtime);
  url.searchParams.set("token", token);
  url.searchParams.set("language_code", opciones.idioma ?? CONFIG.elevenlabs.idioma);
  if (opciones.commit_strategy) url.searchParams.set("commit_strategy", opciones.commit_strategy);
  for (const termino of opciones.keyterms ?? CONFIG.elevenlabs.keyterms) url.searchParams.append("keyterms", termino);
  return url.toString();
}

/**
 * Pide un token de un solo uso para Scribe realtime. Sin caché: cada token sirve una vez.
 * En replay devuelve un token simulado.
 */
export async function tokenRealtime(env: EnvElevenLabs, opciones: OpcionesRealtime = {}): Promise<TokenRealtime> {
  const modelo = opciones.modelo ?? CONFIG.elevenlabs.modelo_realtime;
  if (env.MODO !== "vivo") {
    return { token: "replay", url: urlRealtime("replay", opciones), modelo, simulada: true };
  }
  if (!env.ELEVENLABS_API_KEY) throw new Error("Falta el secreto ELEVENLABS_API_KEY");
  const hacerFetch = opciones.fetch ?? fetch;
  const r = await hacerFetch(`${API}/v1/single-use-token/realtime_scribe`, {
    method: "POST",
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
  });
  if (!r.ok) throw new Error(`ElevenLabs token respondió ${r.status}`);
  const { token } = (await r.json()) as { token: string };
  return { token, url: urlRealtime(token, opciones), modelo, simulada: false };
}

/**
 * Transcribe un audio completo (Scribe batch). Caché por hash del audio.
 * `fallback` es la transcripción guardada (ej. la del escenario de replay).
 */
export async function transcribirArchivo(
  env: EnvElevenLabs,
  audio: ArrayBuffer,
  opciones: { tipo?: string; idioma?: string; fallback?: string; fetch?: typeof fetch } = {},
): Promise<Transcripcion> {
  const idioma = opciones.idioma ?? CONFIG.elevenlabs.idioma;
  const hashAudio = await sha256(audio);
  const r = await conCache<Omit<Transcripcion, "origen">>(env, {
    servicio: "elevenlabs",
    entrada: { audio: hashAudio, modelo: CONFIG.elevenlabs.modelo_archivo, idioma },
    llamar: async () => {
      if (!env.ELEVENLABS_API_KEY) throw new Error("Falta el secreto ELEVENLABS_API_KEY");
      const form = new FormData();
      form.append("model_id", CONFIG.elevenlabs.modelo_archivo);
      form.append("language_code", idioma);
      form.append("file", new Blob([audio], { type: opciones.tipo ?? "audio/webm" }), "llamada");
      const hacerFetch = opciones.fetch ?? fetch;
      const resp = await hacerFetch(`${API}/v1/speech-to-text`, {
        method: "POST",
        headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
        body: form,
      });
      if (!resp.ok) throw new Error(`ElevenLabs STT respondió ${resp.status}`);
      const datos = (await resp.json()) as { text?: string; language_code?: string; words?: PalabraTranscrita[] };
      return { texto: datos.text ?? "", idioma: datos.language_code ?? null, palabras: datos.words ?? [] };
    },
    fallback: () => ({ texto: opciones.fallback ?? "", idioma, palabras: [] }),
  });
  return { ...r.valor, origen: r.origen };
}
