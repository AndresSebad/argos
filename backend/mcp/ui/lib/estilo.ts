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
      ...extra,
    },
  };
}
