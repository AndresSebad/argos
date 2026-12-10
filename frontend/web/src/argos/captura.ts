// Tarjeta de captura del mapa: el final del caso en tres líneas, sobre el punto donde lo
// atraparon (reemplaza al rombo, que quedaba encima de la patrulla).

import { asignadasDelCaso, nombreCentral } from "./adaptadores.ts";
import { type FinalCaso, resumenCierre, textoReloj } from "./texto.ts";
import type { CamaraTablero, IntentoCaso, VistaCaso } from "./tipos.ts";
import { nombreUnidad, siglaUnidad } from "./unidades.ts";

export interface TarjetaCaptura {
  /** «Atrapado». */
  titulo: string;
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

/** La tarjeta del caso atrapado; null si sigue o escapó. */
export function tarjetaCaptura(caso: Caso): TarjetaCaptura | null {
  const c = resumenCierre(caso);
  if (!c || c.resultado !== "atrapado") return null;
  const accion = c.rol === "interceptar" ? "cortó la ruta" : c.rol === "seguir" ? "lo alcanzó" : "lo detuvo";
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
  const prob = final?.probabilidad != null ? ` Tenía ${Math.round(final.probabilidad * 100)} % de lograrlo.` : "";
  // El texto del mundo nombra la unidad por su id («cb-r2 …»): se quita, la tarjeta ya dice quién.
  const comoTexto = final?.texto ? final.texto.replace(/^[a-z]+-[a-z]*\d+\s+/i, "") : null;
  const como = comoTexto ? `${comoTexto.charAt(0).toUpperCase()}${comoTexto.slice(1)}${prob}` : null;
  return { titulo: "Atrapado", hora: c.hora ? c.hora.slice(11, 19) : null, quien, como, cifras };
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
