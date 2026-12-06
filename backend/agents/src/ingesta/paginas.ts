// Páginas a pedido (POR DEFINIR D15: CONFIG.ingesta.paginas_inicial y paginas_max). Puro.
//
// Se pide 1 página. La siguiente solo si la página vino llena y todos sus posts son nuevos.
// hack-api no tiene cursor: la página siguiente se pide con `until` = el post más antiguo de
// la anterior. Si el proveedor de X no respeta `until`, la página siguiente llega sin posts
// nuevos y la búsqueda para ahí (una llamada de más, solo cuando la primera vino llena).

import { CONFIG } from "../config";
import type { SalidaFuente } from "../clientes/hackapi";

/** ¿Hay que pedir la página `pagina + 1`? */
export function pedirOtraPagina(pagina: number, recibidos: number, nuevos: number): boolean {
  const maximo = Math.max(CONFIG.ingesta.paginas_inicial, CONFIG.ingesta.paginas_max);
  return pagina < maximo && recibidos >= CONFIG.ingesta.por_pagina && nuevos === recibidos;
}

/** `until` de la página siguiente: un segundo antes del post más antiguo. Null si no hay fechas. */
export function hastaSiguiente(items: readonly Pick<SalidaFuente, "published_at">[]): string | null {
  let minimo = Infinity;
  for (const it of items) {
    const ms = it.published_at ? Date.parse(it.published_at) : Number.NaN;
    if (Number.isFinite(ms)) minimo = Math.min(minimo, ms);
  }
  return Number.isFinite(minimo) ? new Date(minimo - 1000).toISOString() : null;
}
