// Cliente del endpoint del mapa. Sin paginación: se pide un punto y un radio, y la respuesta se
// corta en 300. Un 429 o un 5xx se reintenta con backoff; un 401/403 significa que murió el token
// y se corta la pasada hasta que alguien lo renueve.

export class TokenCaido extends Error {
  constructor(public readonly estado: number) {
    super(`token rechazado (${estado})`);
    this.name = "TokenCaido";
  }
}

export interface Reporte {
  id: number;
  uuid?: string;
  typeId?: number;
  description?: string;
  location?: { latitude?: number; longitude?: number; description?: string };
  createdAt?: string;
  shareUrl?: string;
  likesCount?: number;
  commentsCount?: number;
  filesMedia?: unknown;
}

export interface Respuesta {
  reportes: Reporte[];
  /** id de tipo → nombre, del catálogo que viene en la misma respuesta. */
  tipos: Map<number, string>;
  ms: number;
}

export interface OpcionesApi {
  token: string;
  deviceId: string;
  fetchImpl?: typeof fetch;
  /** Reintentos ante 429/5xx/red. */
  reintentos?: number;
  dormir?: (ms: number) => Promise<void>;
  /** Se llama antes de cada intento: sirve para contar llamadas de verdad. */
  onIntento?: () => void;
}

export const URL_API = "https://api-v3.sosafeapp.com/app-content/map/reports";
const UA = "okhttp/4.12.0";

export const dormir = (ms: number) => new Promise<void>((listo) => setTimeout(listo, ms));

/** Jitter entero en [min, max), para que las ráfagas no salgan todas a la vez. */
export function jitter(min: number, max: number, rnd: () => number = Math.random): number {
  if (max <= min) return min;
  return min + Math.floor(rnd() * (max - min));
}

/** Pide una celda. Devuelve los reportes crudos y el catálogo de tipos de la respuesta. */
export async function pedir(
  lat: number,
  lng: number,
  radio: number,
  opciones: OpcionesApi,
): Promise<Respuesta> {
  const f = opciones.fetchImpl ?? fetch;
  const reintentos = opciones.reintentos ?? 3;
  const esperar = opciones.dormir ?? dormir;
  let ultimo: unknown;

  for (let intento = 0; intento <= reintentos; intento++) {
    opciones.onIntento?.();
    const t0 = Date.now();
    try {
      const respuesta = await f(URL_API, {
        method: "POST",
        headers: {
          "x-sosafe-accesstoken": opciones.token,
          "x-sosafe-deviceid": opciones.deviceId,
          "x-sosafe-locale": "es",
          "x-sosafe-proto": "x128",
          "content-type": "application/json",
          "user-agent": UA,
        },
        body: JSON.stringify({ latitude: lat, longitude: lng, filterCode: "all-reports", radius: radio }),
        signal: AbortSignal.timeout(20_000),
      });

      if (respuesta.status === 401 || respuesta.status === 403) throw new TokenCaido(respuesta.status);
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);

      const cuerpo = (await respuesta.json()) as {
        data?: { reports?: Reporte[]; reportTypes?: unknown };
      };
      const datos = cuerpo?.data ?? {};
      const tipos = new Map<number, string>();
      const crudo = datos.reportTypes;
      if (Array.isArray(crudo)) {
        for (const t of crudo as { id?: number; name?: string }[]) {
          if (typeof t?.id === "number") tipos.set(t.id, t.name ?? "");
        }
      } else if (crudo && typeof crudo === "object") {
        // La API lo manda como objeto indexado por id, no como lista.
        for (const [clave, valor] of Object.entries(crudo as Record<string, { id?: number; name?: string }>)) {
          const id = typeof valor?.id === "number" ? valor.id : Number(clave);
          if (Number.isFinite(id)) tipos.set(id, valor?.name ?? "");
        }
      }
      return {
        reportes: (datos.reports ?? []).filter((r) => typeof r?.id === "number"),
        tipos,
        ms: Date.now() - t0,
      };
    } catch (error) {
      if (error instanceof TokenCaido) throw error;
      ultimo = error;
      if (intento < reintentos) await esperar(500 * 2 ** intento + jitter(0, 250));
    }
  }
  throw new Error(`no se pudo pedir ${lat.toFixed(5)},${lng.toFixed(5)}: ${(ultimo as Error)?.message ?? ultimo}`);
}
