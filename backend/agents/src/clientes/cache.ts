// Caché por hash de entrada. Todo cliente externo (Jev, LLM, hack-api, ElevenLabs) pasa por
// aquí para que la demo funcione sin red y dé siempre el mismo resultado.
//
// MODO "replay": lee la caché empaquetada (data/cache) y luego R2 (cache/<servicio>/<hash>.json).
//   Si falta, devuelve el fallback determinista. Nunca llama a la red.
// MODO "vivo": llama al servicio y guarda la respuesta en R2. Si la llamada falla, usa la
//   caché si existe y si no, el fallback.
// SERVICIOS_EN_VIVO ("llm,jev"): esos servicios se llaman en vivo aunque MODO sea "replay".
//   Sirve para el mundo vivo: el LLM y Jev responden de verdad y la ingesta (treg) sigue apagada.

import { CACHE_EMPAQUETADA } from "../../data/cache/index";
import { CONFIG } from "../config";
import type { OrigenRespuesta } from "../contrato";
import type { Env } from "../env";

export type Servicio = "jev" | "llm" | "hackapi" | "elevenlabs";

/** Lo que la caché necesita del Env. ARCHIVO es opcional para poder probar en Node. */
export type EnvCache = Pick<Env, "MODO"> & { ARCHIVO?: Pick<R2Bucket, "get" | "put">; SERVICIOS_EN_VIVO?: string };

/** El servicio se llama a la red: MODO "vivo" o está en SERVICIOS_EN_VIVO. */
export function servicioEnVivo(env: EnvCache, servicio: Servicio): boolean {
  if (env.MODO === "vivo") return true;
  return (env.SERVICIOS_EN_VIVO ?? "").split(",").map((s) => s.trim()).includes(servicio);
}

export interface ResultadoCache<T> {
  valor: T;
  /** "red": respuesta nueva; "cache": guardada; "fallback": determinista, sin servicio. */
  origen: OrigenRespuesta;
  /** "<servicio>/<hash>". Sirve para registrar fixtures. */
  clave: string;
}

export interface OpcionesCache<T> {
  servicio: Servicio;
  /** Entrada completa de la llamada. Se serializa en forma canónica para el hash. */
  entrada: unknown;
  /** Llama al servicio. Solo se usa en modo vivo. */
  llamar: () => Promise<T>;
  /** Respuesta determinista si no hay servicio ni caché. */
  fallback: () => T | Promise<T>;
  /** Valida lo leído de la caché. Si lanza, se usa el fallback. */
  validar?: (valor: unknown) => T;
}

/** JSON con las claves ordenadas: la misma entrada da siempre el mismo texto. */
export function jsonCanonico(valor: unknown): string {
  return JSON.stringify(ordenar(valor));
}

function ordenar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(ordenar);
  if (valor && typeof valor === "object" && !(valor instanceof Date)) {
    const salida: Record<string, unknown> = {};
    for (const clave of Object.keys(valor).sort()) {
      const v = (valor as Record<string, unknown>)[clave];
      if (v !== undefined) salida[clave] = ordenar(v);
    }
    return salida;
  }
  return valor;
}

/** SHA-256 en hex de un texto o de bytes. */
export async function sha256(datos: string | ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = typeof datos === "string" ? new TextEncoder().encode(datos) : datos;
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Clave de caché de una entrada: "<servicio>/<sha256>". */
export async function claveCache(servicio: Servicio, entrada: unknown): Promise<string> {
  return `${servicio}/${await sha256(jsonCanonico(entrada))}`;
}

function claveR2(clave: string): string {
  return `${CONFIG.cache.prefijo_r2}${clave}.json`;
}

async function leerGuardado(
  env: EnvCache,
  clave: string,
  empaquetada: Readonly<Record<string, unknown>>,
): Promise<{ hay: true; valor: unknown } | { hay: false }> {
  if (Object.hasOwn(empaquetada, clave)) return { hay: true, valor: empaquetada[clave] };
  if (!env.ARCHIVO) return { hay: false };
  try {
    const objeto = await env.ARCHIVO.get(claveR2(clave));
    if (!objeto) return { hay: false };
    return { hay: true, valor: await objeto.json() };
  } catch {
    return { hay: false };
  }
}

/** Guarda una respuesta en R2. Lo usan el modo vivo y los scripts que graban fixtures. */
export async function guardarEnCache(env: EnvCache, clave: string, valor: unknown): Promise<void> {
  if (!env.ARCHIVO) return;
  await env.ARCHIVO.put(claveR2(clave), JSON.stringify(valor), {
    httpMetadata: { contentType: "application/json" },
  });
}

/** Ejecuta una llamada externa con caché por hash. Ver el comentario del archivo. */
export async function conCache<T>(
  env: EnvCache,
  op: OpcionesCache<T>,
  empaquetada: Readonly<Record<string, unknown>> = CACHE_EMPAQUETADA,
): Promise<ResultadoCache<T>> {
  const clave = await claveCache(op.servicio, op.entrada);
  const validar = op.validar ?? ((v: unknown) => v as T);

  const desdeCache = async (): Promise<ResultadoCache<T> | null> => {
    const guardado = await leerGuardado(env, clave, empaquetada);
    if (!guardado.hay) return null;
    try {
      return { valor: validar(guardado.valor), origen: "cache", clave };
    } catch {
      return null;
    }
  };
  const desdeFallback = async (): Promise<ResultadoCache<T>> => ({
    valor: await op.fallback(),
    origen: "fallback",
    clave,
  });

  if (!servicioEnVivo(env, op.servicio)) {
    return (await desdeCache()) ?? (await desdeFallback());
  }

  try {
    const valor = await op.llamar();
    try {
      await guardarEnCache(env, clave, valor);
    } catch {
      // Guardar es un extra: si R2 falla, la respuesta igual sirve.
    }
    return { valor, origen: "red", clave };
  } catch {
    return (await desdeCache()) ?? (await desdeFallback());
  }
}
