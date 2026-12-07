// Eco de fuente: una copia del mismo relato cuenta como la misma fuente. Puro.
//
// Una señal es eco de otra ya recibida si:
// - trae la misma `fuente_raiz` (la ingesta ya detectó la copia), o
// - trae la misma URL, o
// - su texto es casi igual (similitud de palabras >= umbral) dentro de la ventana.
// Una llamada nunca es eco: es un testigo directo. Un avistamiento en terreno o por cámara tampoco.

import type { Senal } from "../contrato";
import { PARAMETROS_ORQUESTADOR } from "./parametros";

/** Lo que hizo el orquestador con una señal. */
export type AccionRecepcion = "unida" | "abierto" | "en_espera" | "eco" | "descartada";

/** Una señal que el orquestador ya vio. Se guarda en su SQLite. */
export interface RegistroSenal {
  senal: Senal;
  /** Hora del hecho en ms (ocurrio_en o recibida_en). */
  t_ms: number;
  estado: AccionRecepcion;
  incidente_id: string | null;
}

export interface Eco {
  original: RegistroSenal;
  motivo: "fuente_raiz" | "url" | "texto";
  similitud: number | null;
}

const PALABRAS_VACIAS = new Set([
  "el", "la", "los", "las", "un", "una", "de", "del", "en", "y", "a", "al", "que", "se", "por",
  "con", "para", "es", "lo", "su", "rt", "via",
]);

/** Minúsculas, sin tildes, sin URLs, menciones ni signos. */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[@#]\w+/g, " ")
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Palabras con contenido de un texto. */
export function palabras(texto: string): Set<string> {
  return new Set(
    normalizarTexto(texto)
      .split(" ")
      .filter((p) => p.length > 1 && !PALABRAS_VACIAS.has(p)),
  );
}

/** Similitud de Jaccard entre las palabras de dos textos (0 a 1). */
export function similitud(a: string, b: string): number {
  const pa = palabras(a);
  const pb = palabras(b);
  if (pa.size === 0 || pb.size === 0) return 0;
  let comunes = 0;
  for (const p of pa) if (pb.has(p)) comunes += 1;
  return comunes / (pa.size + pb.size - comunes);
}

/** Hora del hecho de una señal (ocurrio_en o, si no hay, recibida_en). */
export function horaSenal(s: Pick<Senal, "ocurrio_en" | "recibida_en">): string {
  return s.ocurrio_en ?? s.recibida_en;
}

export function msSenal(s: Pick<Senal, "ocurrio_en" | "recibida_en">): number {
  const t = Date.parse(horaSenal(s));
  return Number.isFinite(t) ? t : Date.parse(s.recibida_en);
}

/** Busca si la señal copia un relato ya recibido. Null si es original. */
export function buscarEco(
  senal: Senal,
  registros: readonly RegistroSenal[],
  parametros = PARAMETROS_ORQUESTADOR.eco,
): Eco | null {
  // Un avistamiento en terreno o por cámara tampoco: es otra observación del mismo crimen, no
  // una copia, aunque lleve la misma raíz que la llamada.
  if (senal.puerta === "llamada" || senal.fuente === "terreno" || senal.fuente === "camara") return null;
  const otros = registros.filter((r) => r.senal.id !== senal.id && r.senal.puerta !== "llamada");
  // El original es el registro más antiguo del relato.
  const masAntiguo = (lista: RegistroSenal[]) => lista.sort((a, b) => a.t_ms - b.t_ms)[0];

  const mismaRaiz = otros.filter((r) => r.senal.fuente_raiz === senal.fuente_raiz || r.senal.id === senal.fuente_raiz);
  if (mismaRaiz.length > 0) return { original: masAntiguo(mismaRaiz), motivo: "fuente_raiz", similitud: null };

  if (senal.url) {
    const mismaUrl = otros.filter((r) => r.senal.url === senal.url);
    if (mismaUrl.length > 0) return { original: masAntiguo(mismaUrl), motivo: "url", similitud: null };
  }

  const t = msSenal(senal);
  const ventanaMs = parametros.ventana_min * 60_000;
  let mejor: { r: RegistroSenal; s: number } | null = null;
  for (const r of otros) {
    if (Math.abs(r.t_ms - t) > ventanaMs) continue;
    const s = similitud(senal.extracto, r.senal.extracto);
    if (s >= parametros.similitud_min && (!mejor || s > mejor.s || (s === mejor.s && r.t_ms < mejor.r.t_ms))) {
      mejor = { r, s };
    }
  }
  return mejor ? { original: mejor.r, motivo: "texto", similitud: mejor.s } : null;
}
