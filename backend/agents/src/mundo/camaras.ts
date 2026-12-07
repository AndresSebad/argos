// Cámaras de televigilancia del mundo vivo. Son fijas, en cruces de vías principales: el
// sistema solo sabe del auto si pasa frente a una. Entre cámaras no hay rastro (D30: el sistema
// nunca ve la ruta sorteada, solo puntos).
//
// Es la red de cámaras que proponemos para el sector: la ideal para seguir una huida, no un
// catastro de las que existen hoy (no hay uno público; es dato municipal). Van en cruces de alto
// flujo y en los retornos por donde tiene que pasar quien huye: la mayoría con el punto ajustado
// a la calle de la red troncal (shared/tactico/datos/red.json, OpenStreetMap) y las demás con su
// punto sobre la calle (Mapbox). No hay cámara en Kennedy con Manquehue, el lugar de la demo: la
// llamada ya dice dónde partió.

import type { CodigoComuna, Coordenada, Polilinea } from "../contrato";
import { proyectar } from "../../../shared/tactico/geo";
import { RED } from "../../../shared/tactico/tiempos";

export interface Camara {
  id: string;
  /** «Av. Kennedy con Américo Vespucio». */
  nombre: string;
  /** Comuna dueña de la cámara. */
  comuna: CodigoComuna | null;
  coord: Coordenada;
}

/** Cruces de la red troncal con cámara. */
const CRUCES_CON_CAMARA = [
  "kennedy-parque-arauco",
  "kennedy-vespucio",
  "alonso-cordova-vitacura",
  "kennedy-las-condes",
  "manquehue-juan-xxiii",
  "apoquindo-vespucio",
  "apoquindo-manquehue",
  "la-dehesa-el-rodeo",
  "providencia-pedro-valdivia",
  "costanera-tobalaba",
] as const;

/**
 * Cámaras fuera de los cruces de la red troncal. El retorno de Kennedy en Gerónimo de Alderete:
 * quien huye al poniente desde Kennedy con Manquehue por la pista oriente da la vuelta ahí
 * (ruta de Mapbox), unos 950 m después del lugar del crimen.
 */
const OTRAS: readonly Camara[] = [
  { id: "cam-kennedy-geronimo-de-alderete", nombre: "Av. Kennedy con Gerónimo de Alderete (retorno)", comuna: "13132", coord: [-70.5616, -33.3947] },
];

export const CAMARAS: readonly Camara[] = [
  ...CRUCES_CON_CAMARA.map((id) => {
    const n = RED.nodos.find((x) => x.id === id);
    if (!n) throw new Error(`camaras: el cruce ${id} no está en la red troncal`);
    return { id: `cam-${id}`, nombre: n.nombre, comuna: n.comuna, coord: n.coord as Coordenada };
  }),
  ...OTRAS,
];

export interface PasoPorCamara {
  camara: Camara;
  /** Metros de la huida donde pasa frente a la cámara. */
  metros: number;
}

/**
 * Cámaras frente a las que pasa el auto entre `desde_m` (excluido) y `hasta_m` (incluido) de su
 * línea: la cámara queda a ≤ radio_m de la línea y su proyección cae en ese tramo. En orden de
 * recorrido. Las ya vistas no se repiten.
 */
export function camarasAlPaso(
  linea: Polilinea,
  desde_m: number,
  hasta_m: number,
  radio_m: number,
  vistas: ReadonlySet<string> = new Set(),
  camaras: readonly Camara[] = CAMARAS,
): PasoPorCamara[] {
  if (linea.length < 2 || hasta_m <= desde_m) return [];
  return camaras
    .filter((c) => !vistas.has(c.id))
    .map((c) => ({ c, p: proyectar(linea, c.coord) }))
    .filter(({ p }) => p.distancia <= radio_m && p.metros > desde_m && p.metros <= hasta_m)
    .sort((a, b) => a.p.metros - b.p.metros)
    .map(({ c, p }) => ({ camara: c, metros: p.metros }));
}
