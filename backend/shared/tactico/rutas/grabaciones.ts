// Qué se graba con bun run rutas:grabar. Cada Grabacion recorre un escenario y llama al
// cliente de rutas igual que lo hará su módulo en la demo: el cliente "grabar" guarda cada
// respuesta como fixture.
//
// Para sumar lo que pide otro módulo (salidas, zona, intercepción...): escribe una Grabacion y
// agrégala a GRABACIONES (o llama a registrarGrabacion antes de grabar). Debe pedir lo mismo
// que pedirá el módulo, con las mismas coordenadas: la clave de la fixture sale de la petición.

import { PARAMETROS } from "../parametros";
import { etasUnidades, grafoSinRutas, medirRed, RED } from "../tiempos";
import { NODOS_TRONCAL } from "../troncal";
import type { UnidadMotor } from "../tipos";
import type { ClienteRutas } from "./cliente";
import { salidasEnRadio } from "./motor";

/** Lo que una grabación lee de un escenario de replay (un JSON por escenario, D22). */
export interface EscenarioGrabable {
  id: string;
  unidades?: UnidadMotor[];
  pasos?: {
    tipo?: string;
    unidad?: UnidadMotor;
    senal?: { id?: string; lat: number | null; lon: number | null };
    /** Transcripción de una llamada. */
    segmentos?: { texto?: string }[];
  }[];
}

export interface Grabacion {
  nombre: string;
  /** Pide al cliente todo lo que el módulo pedirá en este escenario. Devuelve los errores. */
  correr(cliente: ClienteRutas, escenario: EscenarioGrabable): Promise<string[]>;
}

/** Trazado y tiempo de cada tramo de la red troncal, en los dos sentidos (no depende del escenario). */
export async function grabarRedTroncal(cliente: ClienteRutas): Promise<string[]> {
  return (await medirRed(cliente)).errores;
}

/** Cada posición distinta de cada unidad en el escenario (inicial y GPS). */
export function posicionesUnidades(escenario: EscenarioGrabable): UnidadMotor[] {
  const vistas = new Map<string, UnidadMotor>();
  const sumar = (u: UnidadMotor | undefined) => {
    if (!u || !Number.isFinite(u.lat) || !Number.isFinite(u.lon)) return;
    vistas.set(`${u.id}|${u.lon}|${u.lat}`, u);
  };
  escenario.unidades?.forEach(sumar);
  escenario.pasos?.forEach((p) => sumar(p.unidad));
  return [...vistas.values()];
}

/** Lugares de las señales del escenario (avistamientos). */
export function lugaresSenales(escenario: EscenarioGrabable): [number, number][] {
  const salida = new Map<string, [number, number]>();
  for (const p of escenario.pasos ?? []) {
    const s = p.senal;
    if (s && s.lat !== null && s.lon !== null && Number.isFinite(s.lat) && Number.isFinite(s.lon)) salida.set(`${s.lon}|${s.lat}`, [s.lon, s.lat]);
  }
  return [...salida.values()];
}

const sinTildes = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Una vía de un nombre de punto clave, sin "Av." ni "Avenida" ("Av. Kennedy" → "kennedy"). */
const via = (t: string) =>
  sinTildes(t)
    .replace(/\b(av\.?|avenida|costanera norte,?)\s+/g, "")
    .replace(/\(.*\)/g, "")
    .trim();

/**
 * Puntos clave de la red que nombra una llamada ("Kennedy con Manquehue"), con su punto
 * aproximado y su punto sobre la calle (red.json). Son los orígenes que ubica la llamada.
 */
export function lugaresLlamada(escenario: EscenarioGrabable): [number, number][] {
  const textos = (escenario.pasos ?? [])
    .filter((p) => p.tipo === "llamada")
    .flatMap((p) => p.segmentos ?? [])
    .map((s) => sinTildes(s.texto ?? ""));
  const salida = new Map<string, [number, number]>();
  for (const n of NODOS_TRONCAL) {
    const partes = n.nombre.split(" con ").map(via);
    if (partes.length !== 2 || !partes.every((x) => x.length > 2)) continue;
    if (!textos.some((t) => partes.every((x) => t.includes(x)))) continue;
    const enCalle = RED.nodos.find((x) => x.id === n.id)?.coord;
    for (const c of [n.coord, enCalle]) if (c) salida.set(`${c[0]}|${c[1]}`, [c[0], c[1]]);
  }
  return [...salida.values()];
}

/** Orígenes de las rutas probables: la llamada y cada señal con lugar (sin repetir a < 30 m). */
export function origenesRutas(escenario: EscenarioGrabable): [number, number][] {
  const lista: [number, number][] = [];
  for (const c of [...lugaresLlamada(escenario), ...lugaresSenales(escenario)]) {
    if (!lista.some((x) => x[0] === c[0] && x[1] === c[1])) lista.push(c);
  }
  return lista;
}

/** Minutos de isócronas que se graban: los del motor y los de la zona de búsqueda (#20). */
export const MINUTOS_ISOCRONAS: number[][] = [[...PARAMETROS.isocronas_min], [1, 2, 3, 4]];

export const GRABACIONES: Grabacion[] = [
  { nombre: "red troncal (ruta de cada tramo)", correr: (c) => grabarRedTroncal(c) },
  {
    nombre: "ETA de cada posición de unidad a los puntos clave (matriz)",
    async correr(c, escenario) {
      // Las ETAs piden la matriz contra los puntos clave: no hace falta medir la red otra vez.
      const errores = new Set<string>();
      for (const u of posicionesUnidades(escenario)) {
        (await etasUnidades(c, [u], grafoSinRutas())).errores.forEach((e) => errores.add(e));
      }
      return [...errores];
    },
  },
  {
    nombre: "rutas probables: de cada origen a cada salida a ≤ radio, con alternativas (D26)",
    async correr(c, escenario) {
      const errores: string[] = [];
      for (const origen of origenesRutas(escenario)) {
        for (const s of salidasEnRadio(origen, PARAMETROS.radio_candidatas_m)) {
          const r = c.alternativas ? await c.alternativas(origen, [s.lon, s.lat]) : await c.ruta(origen, [s.lon, s.lat]);
          if (!r.ok) errores.push(r.mensaje);
        }
      }
      return errores;
    },
  },
  {
    nombre: "isócronas desde cada señal con lugar",
    async correr(c, escenario) {
      const errores: string[] = [];
      for (const punto of lugaresSenales(escenario)) {
        for (const minutos of MINUTOS_ISOCRONAS) {
          const r = await c.isocronas(punto, minutos);
          if (!r.ok) errores.push(r.mensaje);
        }
      }
      return errores;
    },
  },
];

/** Suma una grabación (otro módulo) a la lista. Llamar antes de correr el script. */
export function registrarGrabacion(g: Grabacion): void {
  if (!GRABACIONES.some((x) => x.nombre === g.nombre)) GRABACIONES.push(g);
}
