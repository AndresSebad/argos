// Catálogo de tipos de reporte. La respuesta del mapa trae los tipos en inglés ("Suspicious
// activity"), pero `argos-mcp` filtra por los nombres en español ("Actividad sospechosa"), así que
// se baja el catálogo, que sí viene traducido (`nameLocalized.es`), y se usa ese nombre.
//
// Se refresca una vez al día y queda en D1, no en memoria: sobrevive al reinicio.

import { TokenCaido } from "./api";

export const URL_CATALOGO = "https://api-v3.sosafeapp.com/app-reports/report-types";
export const TIPOS_VIGENCIA_MS = 24 * 3_600_000;

interface Localizado {
  id?: number;
  nameLocalized?: Record<string, string>;
  types?: Localizado[];
}

/**
 * Se queda solo con los **tipos**, no con las categorías: comparten espacio de ids y una
 * categoría (id 6, "MERCADO") pisaría al tipo 6 ("Actividad sospechosa").
 */
function recorrer(categorias: Localizado[] | undefined, mapa: Map<number, string>): void {
  for (const categoria of categorias ?? []) {
    for (const tipo of categoria.types ?? []) {
      if (typeof tipo.id !== "number") continue;
      const nombre = tipo.nameLocalized?.es ?? tipo.nameLocalized?.en;
      if (nombre) mapa.set(tipo.id, nombre);
    }
  }
}

/** Baja el catálogo con los nombres en español. */
export async function traerCatalogo(
  token: string,
  deviceId: string,
  f: typeof fetch = fetch,
  onIntento?: () => void,
): Promise<Map<number, string>> {
  onIntento?.();
  const respuesta = await f(URL_CATALOGO, {
    headers: {
      "x-sosafe-accesstoken": token,
      "x-sosafe-deviceid": deviceId,
      "x-sosafe-locale": "es",
      "x-sosafe-proto": "x128",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (respuesta.status === 401 || respuesta.status === 403) throw new TokenCaido(respuesta.status);
  if (!respuesta.ok) throw new Error(`catálogo HTTP ${respuesta.status}`);
  const cuerpo = (await respuesta.json()) as { result?: { categories?: unknown } };
  const mapa = new Map<number, string>();
  recorrer(cuerpo.result?.categories as Localizado[] | undefined, mapa);
  if (!mapa.size) throw new Error("el catálogo de tipos vino vacío");
  return mapa;
}

export const mapaAObjeto = (mapa: Map<number, string>): Record<string, string> =>
  Object.fromEntries([...mapa].map(([id, nombre]) => [String(id), nombre]));

export const objetoAMapa = (objeto: Record<string, string> | undefined): Map<number, string> =>
  new Map(Object.entries(objeto ?? {}).map(([id, nombre]) => [Number(id), nombre]));
