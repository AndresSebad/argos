// Capa de salidas candidatas (issue #17): accesos a autopista y cruces de límite comunal de la
// etapa, como puntos sobre el mapa del panel. Los datos son reales (OSM y DPA) y van empaquetados
// en el HTML desde backend/shared/tactico/salidas: no dependen de la tool. La capa queda apagada
// por defecto; el operador la prende con el interruptor "Salidas" (ver lib/interruptor-salidas.ts).
// Este módulo no toca el DOM ni carga Mapbox, para poder probarlo en Node (test/salidas_capa.test.ts).
import type mapboxgl from "mapbox-gl";
import { ARCHIVO_SALIDAS, salidasGeoJSON, type Salida, type TipoSalida } from "../../../shared/tactico/salidas";

export const FUENTE_SALIDAS = "salidas";
export const CAPA_SALIDAS = "salidas-punto";
/** Apagada por defecto: el mapa del caso ya tiene ruta, avistamientos y unidades. */
export const SALIDAS_VISIBLES_POR_DEFECTO = false;

/** Ámbar para los accesos a autopista, gris claro para los cruces de límite (paleta de tema.css). */
export const COLOR_SALIDA: Record<TipoSalida, string> = { autopista: "#f0b726", limite: "#abb3bf" };

/** Las 40 salidas de la etapa, cada punto con su fuente en `properties.fuente`. */
export const DATOS_SALIDAS = salidasGeoJSON();

/** Texto para el atributo title del interruptor: de dónde salen los puntos y qué no incluyen. */
export const NOTA_SALIDAS = [...ARCHIVO_SALIDAS.fuentes, ...ARCHIVO_SALIDAS.limites_de_datos].join("\n");

type MapaConCapas = Pick<mapboxgl.Map, "getSource" | "addSource" | "addLayer" | "getLayer" | "setLayoutProperty">;

const visibilidad = (visible: boolean) => (visible ? "visible" : "none");

/** La capa de puntos. Sin `visible` queda apagada. */
export function capaSalidas(visible = SALIDAS_VISIBLES_POR_DEFECTO): mapboxgl.CircleLayerSpecification {
  return {
    id: CAPA_SALIDAS,
    type: "circle",
    source: FUENTE_SALIDAS,
    layout: { visibility: visibilidad(visible) },
    paint: {
      "circle-emissive-strength": 1,
      "circle-radius": 4.5,
      "circle-color": ["match", ["get", "tipo"], "autopista", COLOR_SALIDA.autopista, COLOR_SALIDA.limite],
      "circle-stroke-color": "#0f1216",
      "circle-stroke-width": 1.5,
    },
  };
}

/** Agrega la fuente y la capa si faltan (después de cada style.load); si ya están, solo fija la visibilidad. */
export function agregarCapaSalidas(mapa: MapaConCapas, visible = SALIDAS_VISIBLES_POR_DEFECTO): void {
  if (!mapa.getSource(FUENTE_SALIDAS)) {
    mapa.addSource(FUENTE_SALIDAS, { type: "geojson", data: DATOS_SALIDAS as GeoJSON.FeatureCollection });
    mapa.addLayer(capaSalidas(visible));
    return;
  }
  mostrarCapaSalidas(mapa, visible);
}

export function mostrarCapaSalidas(mapa: MapaConCapas, visible: boolean): void {
  if (mapa.getLayer(CAPA_SALIDAS)) mapa.setLayoutProperty(CAPA_SALIDAS, "visibility", visibilidad(visible));
}

/** Título y detalle del popup de una salida. El detalle termina con la fuente del punto. */
export function textoSalida(s: Omit<Salida, "lat" | "lon">): { titulo: string; detalle: string } {
  const que =
    s.tipo === "autopista"
      ? `Acceso a ${s.autopista ?? "autopista"} · ${s.comuna}`
      : `Cruce de límite ${s.comuna} → ${s.comuna_vecina ?? "comuna vecina"}`;
  return { titulo: s.nombre, detalle: `${que}. Fuente: ${s.fuente}` };
}
