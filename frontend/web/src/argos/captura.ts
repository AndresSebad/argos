// Tarjeta de captura del mapa: el final del caso en tres líneas, sobre el punto donde lo
// atraparon (reemplaza al rombo, que quedaba encima de la patrulla).

import { asignadasDelCaso, hora, nombreCentral } from "./adaptadores.ts";
import { accionCierre, type FinalCaso, resumenCierre, textoReloj } from "./texto.ts";
import type { CamaraTablero, IntentoCaso, VistaCaso } from "./tipos.ts";
import { nombreUnidad, siglaUnidad } from "./unidades.ts";

export interface TarjetaCaptura {
  /** «Atrapado» o «Escapó». */
  titulo: string;
  resultado: "atrapado" | "escapado";
  /** El evento que lo terminó, corto: «Choque», «A pie», «Panne». Null si no fue un evento. */
  evento: string | null;
  /** «13:33:10» o null sin `final`. */
  hora: string | null;
  /** «CAR 2 · Carabineros cortó la ruta en Kennedy con Vespucio». Null si no se sabe quién. */
  quien: string | null;
  /** Cómo lo detuvo y con qué probabilidad: «Le cerró el paso y lo detuvo (calle residencial). Tenía 50 %.» */
  como: string | null;
  /** «1:03 desde la llamada», «3 cámaras lo vieron», «4 unidades», «2 centrales». */
  cifras: string[];
}

type Caso = VistaCaso & { final?: FinalCaso | null; intentos?: IntentoCaso[] };

const EVENTO: Readonly<Record<string, string>> = { choque: "Choque", a_pie: "A pie", panne: "Panne" };

/**
 * La tarjeta del final, sobre el punto donde terminó. Atrapado: siempre. Escapó: solo si terminó
 * en un evento visible (chocó o se bajaron), con el punto donde pasó; si no, null (no se sabe dónde).
 */
export function tarjetaCaptura(caso: Caso): TarjetaCaptura | null {
  const c = resumenCierre(caso);
  if (!c) return null;
  const evento = c.como ? (EVENTO[c.como] ?? null) : null;
  if (c.resultado === "escapado") {
    const final = caso.final ?? null;
    if (!final || !evento) return null;
    const camaras = caso.senales.filter((s) => s.fuente === "camara").length;
    const cifras = [
      c.duracion_s != null ? `${textoReloj(c.duracion_s).slice(2)} desde la llamada` : null,
      camaras ? `${camaras} ${camaras === 1 ? "cámara lo vio" : "cámaras lo vieron"}` : null,
      `${c.centrales} ${c.centrales === 1 ? "central" : "centrales"}`,
    ].filter((x): x is string => x !== null);
    return { titulo: "Escapó", resultado: "escapado", evento, hora: c.hora ? hora(c.hora) : null, quien: null, como: textoComo(final), cifras };
  }
  const accion = accionCierre(c);
  const fuerza = c.central ? nombreCentral(c.central) : c.unidad ? nombreUnidad(c.unidad) : null;
  const quien = c.unidad ? `${siglaUnidad(c.unidad)}${fuerza ? ` · ${fuerza}` : ""} ${accion}${c.punto ? ` en ${c.punto}` : ""}` : null;
  const camaras = caso.senales.filter((s) => s.fuente === "camara").length;
  const unidades = new Set([...asignadasDelCaso(caso).map((u) => u.id), ...(c.unidad ? [c.unidad] : [])]).size;
  const fallidos = (caso.intentos ?? []).length;
  const cifras = [
    c.duracion_s != null ? `${textoReloj(c.duracion_s).slice(2)} desde la llamada` : null,
    fallidos ? `tras ${fallidos} ${fallidos === 1 ? "intento fallido" : "intentos fallidos"}` : null,
    camaras ? `${camaras} ${camaras === 1 ? "cámara lo vio" : "cámaras lo vieron"}` : null,
    unidades ? `${unidades} ${unidades === 1 ? "unidad" : "unidades"}` : null,
    `${c.centrales} ${c.centrales === 1 ? "central" : "centrales"}`,
  ].filter((x): x is string => x !== null);
  const final = caso.final ?? null;
  const como = final ? textoComo(final) : null;
  return { titulo: "Atrapado", resultado: "atrapado", evento, hora: c.hora ? hora(c.hora) : null, quien, como, cifras };
}

/**
 * Cómo terminó, en una o dos frases y sin ids internos: «El auto chocó (autopista con tráfico
 * rápido). Probabilidad de detenerlos tras el choque: 93 %.» La tarjeta ya dice quién.
 */
export function textoComo(final: Pick<FinalCaso, "texto" | "probabilidad" | "como" | "resultado">): string | null {
  if (!final.texto) return null;
  if (final.resultado === "escapado") {
    // «El auto chocó (…). No había unidades cerca: los ocupantes escaparon a pie. Escapó.»
    return final.texto.replace(/\s*Escapó\.$/, "").replace(/\b[a-z]{2,3}-[a-z]+\d+\b/g, (id) => siglaUnidad(id));
  }
  const pct = final.probabilidad != null ? `${Math.round(final.probabilidad * 100)} %` : null;
  const evento = final.como === "choque" || final.como === "a_pie" || final.como === "panne";
  if (evento) {
    // El texto del mundo: «El auto chocó (…). VIT 12, con otra unidad, llegó…». Basta la primera frase.
    const primera = final.texto.split(/(?<=\.)\s/)[0];
    const tras = final.como === "choque" ? "tras el choque" : final.como === "a_pie" ? "a pie" : "con el auto en panne";
    return `${primera}${pct ? ` Probabilidad de detenerlos ${tras}: ${pct}.` : ""}`;
  }
  // El texto del mundo nombra la unidad por su id («cb-r2 …»): se quita, la tarjeta ya dice quién.
  const resto = final.texto.replace(/^[a-z]+-[a-z]*\d+\s+/i, "");
  return `${resto.charAt(0).toUpperCase()}${resto.slice(1)}${pct ? ` Tenía ${pct} de lograrlo.` : ""}`;
}

/**
 * Una cámara en el mapa. `vio`: hora (ISO) en que vio el auto de este caso, o null. `detalle`: lo
 * que reportó («pasa un sedán gris que calza con el aviso»). `ultima`: la que lo vio más tarde.
 */
export type CamaraMapa = CamaraTablero & { vio: string | null; detalle: string | null; ultima: boolean };

/**
 * Las cámaras con la hora en que vieron el auto del caso: una señal de cámara lleva el punto de la
 * cámara (a pocos metros). Sin caso, todas sin hora.
 */
export function camarasDelCaso(camaras: readonly CamaraTablero[], caso: Pick<VistaCaso, "senales"> | null): CamaraMapa[] {
  const vistas = (caso?.senales ?? []).filter((s) => s.fuente === "camara" && s.lat != null && s.lon != null);
  const lista = camaras.map((c) => {
    const s = vistas.find((x) => Math.abs(x.lat! - c.lat) < 0.0002 && Math.abs(x.lon! - c.lon) < 0.0002);
    const detalle = s ? (s.texto.split(": ").slice(1).join(": ") || null) : null;
    return { ...c, vio: s ? s.hora : null, detalle, ultima: false };
  });
  const ultima = lista.reduce<CamaraMapa | null>((m, c) => (c.vio && (!m || Date.parse(c.vio) > Date.parse(m.vio!)) ? c : m), null);
  return lista.map((c) => (c === ultima ? { ...c, ultima: true } : c));
}

/** Intentos fallidos del caso para el mapa (vacío con un hack-agents anterior). */
export function intentosDelCaso(caso: (VistaCaso & { intentos?: IntentoCaso[] }) | null): IntentoCaso[] {
  return (caso?.intentos ?? []).filter((i) => i.resultado !== "atrapado" && Array.isArray(i.punto));
}

/** «No intervino» o «Lo esquivó». */
export function tituloIntento(i: Pick<IntentoCaso, "resultado">): string {
  return i.resultado === "no_intervino" ? "No intervino" : i.resultado === "esquivo" ? "Pasó sin detenerse" : "Atrapado";
}
