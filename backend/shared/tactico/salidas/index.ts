// Salidas candidatas de la zona (issue #17): accesos a autopista y cruces de límite comunal.
// Datos en salidas.json, generados por generar.ts. Funciones puras, sin red.

import datos from "./salidas.json";

export type TipoSalida = "autopista" | "limite";

export interface Salida {
  /** Identificador estable en español, por ejemplo "acceso-costanera-norte-tobalaba". */
  id: string;
  /** Nombre legible: "Acceso Costanera Norte por Tobalaba". */
  nombre: string;
  tipo: TipoSalida;
  lat: number;
  lon: number;
  /** Comuna donde está el punto. Un acceso puede estar fuera de la etapa (hasta 3 km). */
  comuna: string;
  codigo_comuna: string;
  /** Comuna de la etapa que usa esta salida: la misma, o la más cercana si el punto está fuera. */
  comuna_etapa: string;
  /** Solo en tipo limite: la comuna del otro lado. */
  comuna_vecina?: string;
  /** Solo en tipo autopista. */
  autopista?: string;
  /** Calle o vía de la salida, como está en OSM. */
  via?: string;
  fuente: string;
}

export interface ArchivoSalidas {
  version: number;
  generado_en: string;
  /** "real": puntos de OSM y DPA, no simulados. */
  origen: "real";
  fuentes: string[];
  limites_de_datos: string[];
  comunas: { codigo: string; nombre: string }[];
  salidas: Salida[];
}

export const ARCHIVO_SALIDAS = datos as ArchivoSalidas;

/** Todas las salidas, o solo las de un tipo o de una comuna (código DPA o nombre). */
export function salidasCandidatas(filtro: { tipo?: TipoSalida; comuna?: string } = {}): Salida[] {
  const comuna = filtro.comuna ? normalizar(filtro.comuna) : null;
  return ARCHIVO_SALIDAS.salidas.filter(
    (s) =>
      (!filtro.tipo || s.tipo === filtro.tipo) &&
      (!comuna ||
        s.codigo_comuna === comuna ||
        normalizar(s.comuna) === comuna ||
        normalizar(s.comuna_etapa) === comuna ||
        normalizar(s.comuna_vecina ?? "") === comuna),
  );
}

/** Capa GeoJSON de puntos para el panel. Cada punto lleva su fuente. */
export function salidasGeoJSON(filtro: { tipo?: TipoSalida; comuna?: string } = {}): {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    id: string;
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: Omit<Salida, "lat" | "lon">;
  }[];
} {
  return {
    type: "FeatureCollection",
    features: salidasCandidatas(filtro).map(({ lat, lon, ...props }) => ({
      type: "Feature",
      id: props.id,
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: props,
    })),
  };
}

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}
