// Mapa base de todos los paneles: Mapbox Standard con el tema monocromo y luz de noche. Reglas del
// equipo: los mapas siempre en monocromo, para que lo único con color sean nuestros datos
// (semáforo, incidentes, unidades), y los paneles solo en oscuro (paleta de la sala común).
// No usar otros estilos (light-v11, dark-v11, streets…).

export const ESTILO_MAPBOX = "mapbox://styles/mapbox/standard";

/**
 * Config del import "basemap" de Standard. De noche Standard oscurece también las capas propias
 * que van en sus slots: poner `*-emissive-strength: 1` en el paint de cada capa nuestra.
 */
export function configBase(extra: Record<string, unknown> = {}) {
  return {
    basemap: {
      theme: "monochrome",
      lightPreset: "night",
      showPointOfInterestLabels: false,
      showTransitLabels: false,
      // Más oscuro que el "night" de fábrica, para que resalten los datos. Sigue siendo monocromo:
      // el tema pasa estos colores a gris.
      roadsBrightness: 0.15,
      colorLand: "hsl(220, 8%, 10%)",
      colorGreenspace: "hsl(220, 6%, 12%)",
      colorWater: "hsl(220, 10%, 6%)",
      ...extra,
    },
  };
}

/**
 * Edificios 3D propios, en un gris apenas más claro que los de Standard. Con el tema monocromo de
 * noche Standard ignora `colorBuildings` y sus edificios quedan casi negros. Usar con
 * `show3dBuildings: false` en configBase. Mismos datos (Mapbox Streets); la luz de noche sigue
 * marcando las caras (emissive < 1), así que se leen en 3D.
 */
export const COLOR_EDIFICIOS = "#5b616b";
export function capaEdificios(mapa: import("mapbox-gl").Map) {
  if (mapa.getLayer("edificios")) return;
  mapa.addSource("edificios", { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" });
  mapa.addLayer({
    id: "edificios",
    type: "fill-extrusion",
    slot: "middle", // bajo los nombres de calles, que van en "top"
    source: "edificios",
    "source-layer": "building",
    minzoom: 14,
    filter: ["==", ["get", "extrude"], "true"],
    paint: {
      "fill-extrusion-color": COLOR_EDIFICIOS,
      "fill-extrusion-height": ["get", "height"],
      "fill-extrusion-base": ["get", "min_height"],
      "fill-extrusion-emissive-strength": 0.35,
    },
  });
}
