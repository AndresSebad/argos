// Cliente de /api/argos/* en el navegador. Rutas relativas: mismo dominio en local (rewrites de
// next.config.ts) y en Cloudflare (worker.ts). Los errores traen el texto de { error }.

import useSWR from "swr";

import { refrescoCaso, refrescoTablero } from "./refresco";
import { limpiarTexto, limpiarTextos } from "./texto";
import type { AlternativasPropuesta, CentralId, CuerpoDecision, EstadoCiudad, ReporteSosafe, Tablero, VistaCaso } from "./tipos";

/**
 * Quién opera y qué central (ARGOS_CENTRALES en argos-web). "demo": sin mapa, decide por cualquier
 * central. Con un argos-web anterior solo llega `operador`.
 */
export interface Yo {
  operador: string;
  /** Rol de la cuenta (tabla usuarios). Null sin sesión (next dev). */
  rol?: "operador" | "admin" | null;
  modo?: "asignada" | "sin_asignar" | "demo";
  central?: CentralId | null;
}

const SOSAFE_CADA_MS = 60_000;
const CIUDAD_CADA_MS = 30_000;

export class ErrorArgos extends Error {
  constructor(
    readonly estado: number,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = "ErrorArgos";
  }
}

/**
 * Corte del navegador, algo más largo que el de argos-web (8 s al leer, 15 s al decidir): sin él,
 * una petición colgada deja a SWR esperando sin error ni reintento y la pantalla parece al día.
 */
export const ESPERA_LEER_MS = 10_000;
export const ESPERA_DECIDIR_MS = 20_000;

async function pedir<T>(ruta: string, init?: RequestInit, espera = ESPERA_LEER_MS): Promise<T> {
  const signal = init?.signal ?? AbortSignal.timeout(espera);
  let res: Response;
  let datos: unknown = null;
  try {
    res = await fetch(`/api/argos${ruta}`, { cache: "no-store", ...init, signal });
    try {
      datos = await res.json();
    } catch (e) {
      if (signal.aborted) throw e;
      // Sin JSON: el mensaje sale del estado.
    }
  } catch {
    if (signal.aborted) throw new ErrorArgos(0, `argos-web no respondió en ${Math.round(espera / 1000)} s. Reintento solo.`);
    throw new ErrorArgos(0, "Sin conexión con argos-web.");
  }
  if (!res.ok) {
    const texto =
      datos && typeof datos === "object" && "error" in datos
        ? String((datos as { error: unknown }).error)
        : res.status >= 500
          ? "El orquestador de Argos (argos-agents) no responde."
          : `Error ${res.status}.`;
    throw new ErrorArgos(res.status, limpiarTexto(texto));
  }
  // D33: lo que se muestra no dice «simulado», aunque argos-agents lo escriba en algún texto.
  return limpiarTextos(datos) as T;
}

const leer = <T>(ruta: string) => pedir<T>(ruta);

/**
 * Tras un error, SWR deja de refrescar y reintenta con espera exponencial (hasta minutos): la
 * ciudad queda congelada tras una caída corta de argos-agents. Aquí se reintenta cada 2,5 s fijos.
 */
const REINTENTO_MS = 2_500;
const reintentoCorto = {
  errorRetryInterval: REINTENTO_MS,
  onErrorRetry: (_e: unknown, _k: string, _c: unknown, revalidar: (o: { retryCount: number }) => void, { retryCount }: { retryCount: number }) => {
    setTimeout(() => revalidar({ retryCount }), REINTENTO_MS);
  },
};

export function useTablero() {
  return useSWR<Tablero, ErrorArgos>("/tablero", leer, { refreshInterval: refrescoTablero, keepPreviousData: true, ...reintentoCorto });
}

export function useCaso(id: string | null, central: CentralId) {
  const clave = id ? `/incidentes/${encodeURIComponent(id)}/caso?central=${encodeURIComponent(central)}` : null;
  return useSWR<VistaCaso, ErrorArgos>(clave, leer, { refreshInterval: refrescoCaso, keepPreviousData: true, ...reintentoCorto });
}

/**
 * Otras unidades y otros puntos para una propuesta pendiente, con el margen que recalcula el motor
 * de argos-agents. Solo se pide al abrir «Cambiar» (`abierto`). Solo lectura: no decide nada.
 */
export function useAlternativas(incidente: string, central: CentralId, propuesta: string, abierto: boolean) {
  const q = new URLSearchParams({ central, propuesta });
  const clave = abierto ? `/incidentes/${encodeURIComponent(incidente)}/alternativas?${q.toString()}` : null;
  return useSWR<AlternativasPropuesta, ErrorArgos>(clave, leer, { revalidateOnFocus: false, shouldRetryOnError: false });
}

export function useCiudad() {
  return useSWR<EstadoCiudad, ErrorArgos>("/ciudad", leer, { refreshInterval: CIUDAD_CADA_MS });
}

export function useSosafe() {
  // Sin `desde`: el servidor usa las últimas 48 h.
  return useSWR<ReporteSosafe[], ErrorArgos>("/sosafe", leer, { refreshInterval: SOSAFE_CADA_MS });
}

/** Quién opera: el correo de la sesión de Argos (o el operador local en dev). 401 si no hay. */
export function useYo() {
  return useSWR<Yo, ErrorArgos>("/yo", leer, { revalidateOnFocus: false, shouldRetryOnError: false });
}

/** Solo se llama con el clic del operador en Confirmar, Cambiar o Rechazar. argos-web pone el operador. */
export function decidir(central: CentralId, propuesta: string, datos: CuerpoDecision) {
  return pedir<{ propuesta_id: string; resultado: string; hora: string; operador: string }>(
    `/centrales/${encodeURIComponent(central)}/propuestas/${encodeURIComponent(propuesta)}/decision`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(datos) },
    ESPERA_DECIDIR_MS,
  );
}

/** Solo con el clic del operador: la unidad que quedó en la escena vuelve a su ronda (#42). */
export function liberarUnidad(central: CentralId, unidad: string) {
  return pedir<{ id: string; estado: string }>(`/centrales/${encodeURIComponent(central)}/moviles/${encodeURIComponent(unidad)}/liberar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

/** Solo con el clic del operador (D32). argos-web pone el operador. */
export function cerrarCaso(incidente: string, datos: { central: CentralId; motivo: string; corroborado: boolean }) {
  return pedir<{ estado: string }>(
    `/incidentes/${encodeURIComponent(incidente)}/cerrar`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(datos) },
    ESPERA_DECIDIR_MS,
  );
}
