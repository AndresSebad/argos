// Mapa base de todos los paneles: Mapbox Standard con el tema monocromo. Regla del equipo: los
// mapas siempre en monocromo, para que lo único con color sean nuestros datos (semáforo,
// incidentes, unidades). No usar otros estilos (light-v11, dark-v11, streets…).

export const ESTILO_MAPBOX = "mapbox://styles/mapbox/standard";

/** Config del import "basemap" de Standard. `tema` del host: claro de día, oscuro de noche. */
export function configBase(tema: "light" | "dark", extra: Record<string, unknown> = {}) {
  return {
    basemap: {
      theme: "monochrome",
      lightPreset: presetDeLuz(tema),
      showPointOfInterestLabels: false,
      showTransitLabels: false,
      ...extra,
    },
  };
}

/**
 * De noche Standard oscurece también las capas propias que van en sus slots. Poner
 * `*-emissive-strength: 1` en el paint de cada capa nuestra para que mantenga su color.
 */
export function presetDeLuz(tema: "light" | "dark"): "day" | "night" {
  return tema === "dark" ? "night" : "day";
}
