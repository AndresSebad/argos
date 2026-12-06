// Reparto de una señal a los vigías. Puro (lo usa src/cola.ts).

import { COMUNAS_SANTIAGO } from "../config";
import type { CodigoComuna, Senal } from "../contrato";

const CODIGOS_VALIDOS: ReadonlySet<string> = new Set(COMUNAS_SANTIAGO.map((c) => c.codigo));

/**
 * Vigías que deben recibir la señal: el de su comuna o, si no se decidió, el de cada comuna
 * posible. Sin repetir y solo comunas conocidas (un código raro no crea un vigía).
 */
export function comunasDeVigia(
  senal: Pick<Senal, "comuna" | "comunas_posibles">,
  validas: ReadonlySet<string> = CODIGOS_VALIDOS,
): CodigoComuna[] {
  const comunas = senal.comuna ? [senal.comuna] : senal.comunas_posibles;
  return [...new Set(comunas)].filter((c) => validas.has(c));
}
