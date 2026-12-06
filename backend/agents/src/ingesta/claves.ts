// Clave de cada ítem para descartar lo ya visto (tabla D1 urls_vistas). Dueño: ingesta.

import type { SalidaFuente } from "../clientes/hackapi";
import { sha256 } from "../clientes/cache";

const POST_X = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^/]+\/status(?:es)?\/(\d+)/i;

/**
 * URL canónica: sin parámetros ni ancla. Un post de X queda como https://x.com/i/status/<id>:
 * así no guarda el usuario de quien publicó y dos enlaces al mismo post dan la misma clave.
 */
export function urlCanonica(url: string | null | undefined): string | null {
  if (!url) return null;
  const x = POST_X.exec(url.trim());
  if (x) return `https://x.com/i/status/${x[1]}`;
  try {
    const u = new URL(url.trim());
    u.hash = "";
    u.search = "";
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const ruta = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${host}${ruta}`;
  } catch {
    return null;
  }
}

/** Clave del ítem: su URL canónica, o fuente + ID externo, o fuente + hash del texto. */
export async function claveItem(item: Pick<SalidaFuente, "source" | "url" | "external_id" | "title" | "content">): Promise<string> {
  const url = urlCanonica(item.url);
  if (url) return url;
  if (item.external_id) return `${item.source}:${item.external_id}`;
  return `${item.source}:h:${(await sha256(`${item.title}\n${item.content}`)).slice(0, 32)}`;
}
