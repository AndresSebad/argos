// Cliente de hack-api (Python, backend/orchestrator) por el service binding HACK_API.
// Las fuentes siguen en Python: los agentes las llaman como herramientas.
//
// Endpoints reales (backend/orchestrator/src/app/api, prefijo /api):
// - GET  /api/health                → HealthResponse
// - POST /api/social/search         → SocialSearchResponse (Bearer SEARCH_TOKEN)
// - POST /api/autoseguro/verifications (no lo usan los agentes)
// - POST /api/files                 (no lo usan los agentes)
//
// Fiscalía (RSS) y Transporte Informa existen como fuentes (app/sources) pero hack-api todavía
// no las expone por HTTP: buscarFuente() apunta al endpoint que falta y, mientras tanto, cae a
// la caché o al fallback.
//
// Privacidad: limpiarSalida() quita el autor y su usuario de cada ítem (campos de personas,
// usuario en la URL y en el título, nombre visible en metadata). Esto pasa antes de guardar en
// la caché de R2. RUT y teléfonos del texto se quitan al armar la Señal (limpiarExtracto).

import { CONFIG } from "../config";
import type { OrigenRespuesta } from "../contrato";
import type { Env } from "../env";
import { urlCanonica } from "../ingesta/claves";
import { conCache, type EnvCache } from "./cache";

export type EnvHackApi = EnvCache & Partial<Pick<Env, "HACK_API" | "HACK_API_TOKEN">>;

// ─── Tipos (espejo de los schemas de Pydantic) ───────────────────────────────

/**
 * app/schemas/social.py: SocialSourceName. hack-api acepta más redes, pero los agentes solo
 * usan X (D31, cerrada): buscarEnRedes() filtra con CONFIG.treg.redes.
 */
export type RedSocial = "x" | "instagram" | "instagram_places" | "tiktok" | "facebook";

/** app/schemas/social.py: SocialSearchRequest. No acepta RUT, nombre ni teléfono. */
export interface SolicitudBusquedaSocial {
  /** Palabras clave o lugar, máx. 200 caracteres. Admite OR si el proveedor lo acepta. */
  query?: string | null;
  /** Se agrega a la búsqueda. La ingesta NO lo usa: los posts casi nunca nombran la comuna. */
  commune?: string | null;
  /** Cuenta pública (municipio, seguridad municipal, Carabineros). */
  username?: string | null;
  plate?: string | null;
  since?: string | null;
  until?: string | null;
  /** 1 a 50 por red. */
  limit?: number;
  sources?: RedSocial[];
}

/** app/sources/base.py: SourceOutput (sin los campos de personas, que se quitan). */
export interface SalidaFuente {
  source: string;
  title: string;
  content: string;
  retrieved_at: string;
  external_id: string | null;
  url: string | null;
  category: string | null;
  /** Fecha del hecho, no la de publicación. */
  occurred_at: string | null;
  published_at: string | null;
  commune: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  plates: string[];
  media_urls: string[];
  metadata: Record<string, unknown>;
}

/** app/schemas/social.py: SourceStatus. */
export interface EstadoFuente {
  source: RedSocial;
  ok: boolean;
  count: number;
  error: string | null;
  error_code: string | null;
  elapsed_ms: number;
}

/** app/schemas/social.py: SocialSearchResponse. */
export interface RespuestaBusquedaSocial {
  results: SalidaFuente[];
  sources: EstadoFuente[];
}

/** app/schemas/health.py: HealthResponse. */
export interface RespuestaSalud {
  status: string;
  env: string;
  version: string;
}

/** Fuentes no sociales de app/sources. */
export type FuenteNoSocial = "fiscalia" | "transporte" | "prensa" | "cmf" | "csirt";

export interface ResultadoHackApi<T> {
  valor: T;
  origen: OrigenRespuesta;
}

export interface OpcionesTreg {
  /** Tope de precio por llamada (USD). Por defecto CONFIG.treg.tope_usd. */
  tope_usd?: number;
}

// ─── Llamadas ────────────────────────────────────────────────────────────────

/**
 * POST /api/social/search. Solo X: `sources` se filtra con CONFIG.treg.redes (D31).
 * Con `query` hack-api usa treg.x.search.posts; con `username`, treg.x.user.posts.
 * Envía las cabeceras de treg (sin cascada y con tope de precio). PENDIENTE en hack-api:
 * leerlas y pasarlas a treg (hoy usa un tope fijo de USD 0,05 y no manda Waterfall).
 */
export async function buscarEnRedes(
  env: EnvHackApi,
  solicitud: SolicitudBusquedaSocial,
  opciones: OpcionesTreg = {},
): Promise<ResultadoHackApi<RespuestaBusquedaSocial>> {
  const tope = opciones.tope_usd ?? CONFIG.treg.tope_usd;
  solicitud = { ...solicitud, sources: redesHabilitadas(solicitud.sources) };
  const r = await conCache<RespuestaBusquedaSocial>(env, {
    servicio: "hackapi",
    entrada: { ruta: "/api/social/search", solicitud, tope },
    llamar: async () => {
      const datos = await pedir<RespuestaBusquedaSocial>(env, "/api/social/search", solicitud, tope);
      return { results: datos.results.map(limpiarSalida), sources: datos.sources };
    },
    fallback: () => ({ results: [], sources: [] }),
  });
  return { valor: r.valor, origen: r.origen };
}

/**
 * Busca en una fuente no social (Fiscalía RSS, Transporte Informa...).
 * PENDIENTE en hack-api: POST /api/sources/{fuente}/search con SourceInput → SourceOutput[].
 */
export async function buscarFuente(
  env: EnvHackApi,
  fuente: FuenteNoSocial,
  entrada: { query?: string | null; since?: string | null; until?: string | null; limit?: number } = {},
): Promise<ResultadoHackApi<SalidaFuente[]>> {
  const ruta = `/api/sources/${fuente}/search`;
  let fallo: string | null = null;
  const r = await conCache<SalidaFuente[]>(env, {
    servicio: "hackapi",
    entrada: { ruta, entrada },
    llamar: async () => {
      try {
        return (await pedir<SalidaFuente[]>(env, ruta, entrada)).map(limpiarSalida);
      } catch (error) {
        fallo = error instanceof Error ? error.message : String(error);
        throw error;
      }
    },
    fallback: () => [],
  });
  // En vivo, una fuente que no responde (hoy hack-api no expone esta ruta) queda en el log,
  // con su nombre: no se mezcla con el origen de X.
  if (fallo) console.warn(`hack-api: la fuente ${fuente} no respondió (${fallo}); se usó ${r.origen === "cache" ? "la caché" : "una lista vacía"}`);
  return { valor: r.valor, origen: r.origen };
}

/** GET /api/health. Sin caché: dice si hack-api está arriba. */
export async function salud(env: EnvHackApi): Promise<RespuestaSalud | null> {
  if (env.MODO !== "vivo" || !env.HACK_API) return null;
  try {
    const r = await env.HACK_API.fetch("https://hack-api/api/health");
    return r.ok ? ((await r.json()) as RespuestaSalud) : null;
  } catch {
    return null;
  }
}

async function pedir<T>(env: EnvHackApi, ruta: string, cuerpo: unknown, tope_usd = CONFIG.treg.tope_usd): Promise<T> {
  if (!env.HACK_API) throw new Error("Falta el service binding HACK_API");
  const respuesta = await env.HACK_API.fetch(`https://hack-api${ruta}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(env.HACK_API_TOKEN ? { authorization: `Bearer ${env.HACK_API_TOKEN}` } : {}),
      ...CONFIG.treg.cabeceras,
      "X-Treg-Route-Max-Cost": String(tope_usd),
    },
    body: JSON.stringify(cuerpo),
  });
  if (!respuesta.ok) throw new Error(`hack-api ${ruta} respondió ${respuesta.status}`);
  return (await respuesta.json()) as T;
}

/** Deja solo las redes habilitadas (D31: solo X). Sin pedido o sin coincidencias: todas las habilitadas. */
export function redesHabilitadas(pedidas: RedSocial[] | undefined): RedSocial[] {
  const habilitadas: readonly RedSocial[] = CONFIG.treg.redes;
  const filtradas = (pedidas ?? []).filter((r) => habilitadas.includes(r));
  return filtradas.length ? filtradas : [...habilitadas];
}

/** Claves de metadata que se guardan. Cualquier otra (ej. author_name) se descarta. */
export const METADATA_PERMITIDA: readonly string[] = [
  "likes",
  "reposts",
  "replies",
  "views",
  "conversation_id",
  "served_by",
  "summary_only",
  "simulada",
];

/** Título por defecto de hack-api para un post de X: "Post de X de @usuario". */
const TITULO_CON_AUTOR = /^(Post de X) de @[A-Za-z0-9_]+$/;

/**
 * Quita los datos de personas de un ítem antes de guardarlo en la caché: los campos de autor
 * (se copian solo los campos públicos), el usuario de la URL (urlCanonica: x.com/i/status/<id>),
 * el usuario del título por defecto y toda clave de metadata fuera de METADATA_PERMITIDA.
 */
export function limpiarSalida(item: SalidaFuente): SalidaFuente {
  const metadata: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(item.metadata ?? {})) {
    if (METADATA_PERMITIDA.includes(clave)) metadata[clave] = valor;
  }
  return {
    source: item.source,
    title: (item.title ?? "").replace(TITULO_CON_AUTOR, "$1"),
    content: item.content,
    retrieved_at: item.retrieved_at,
    external_id: item.external_id ?? null,
    url: urlCanonica(item.url),
    category: item.category ?? null,
    occurred_at: item.occurred_at ?? null,
    published_at: item.published_at ?? null,
    commune: item.commune ?? null,
    address: item.address ?? null,
    latitude: item.latitude ?? null,
    longitude: item.longitude ?? null,
    plates: item.plates ?? [],
    media_urls: item.media_urls ?? [],
    metadata,
  };
}
