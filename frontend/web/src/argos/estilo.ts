// Mapa base de Argos: los mismos valores que backend/mcp/ui/lib/estilo.ts (copiados, no
// importados). Mapbox Standard con tema monocromo y luz de noche: el color queda solo para
// nuestros datos. No usar otros estilos (light-v11, dark-v11, streets…).

export const ESTILO_MAPBOX = "mapbox://styles/mapbox/standard";

/** Config del import "basemap". De noche, cada capa propia lleva `*-emissive-strength: 1`. */
export function configBase(extra: Record<string, unknown> = {}) {
  return {
    basemap: {
      theme: "monochrome",
      lightPreset: "night",
      showPointOfInterestLabels: false,
      showTransitLabels: false,
      roadsBrightness: 0.15,
      colorLand: "hsl(220, 8%, 10%)",
      colorGreenspace: "hsl(220, 6%, 12%)",
      colorWater: "hsl(220, 10%, 6%)",
      ...extra,
    },
  };
}

/** Etiquetas del mapa en Helvetica Neue, un peso más liviano (sin negritas), como las tarjetas. */
export const FUENTE_MAPA = '"Etiquetas mapa", "Helvetica Neue", Helvetica, Arial, sans-serif';
const PESOS_MAPA: [peso: string, cara: string][] = [
  ["900", "Helvetica Neue Medium"],
  ["500", "Helvetica Neue"],
  ["400", "Helvetica Neue Light"],
  ["200", "Helvetica Neue Thin"],
];

let fuentesListas = false;
/** Registra la familia "Etiquetas mapa" (local). Llamar en el navegador antes de crear el mapa. */
export function registrarFuentesMapa() {
  if (fuentesListas || typeof document === "undefined" || typeof FontFace === "undefined") return;
  fuentesListas = true;
  for (const [weight, cara] of PESOS_MAPA) {
    const ps = cara.replace(" Neue", "Neue").replace(/ (\w+)$/, "-$1");
    const f = new FontFace("Etiquetas mapa", `local("${cara}"), local("${ps}")`, { weight });
    document.fonts.add(f);
    f.load().catch(() => {});
  }
}

/** Gravedad (4 niveles) y otros colores de la paleta de las tarjetas, para las capas del mapa. */
export const COLOR = {
  critica: "#e9362a",
  alta: "#e6e34f",
  media: "#469bd9",
  baja: "#c8ccd4",
  rojo: "#e76a6e",
  azul: "#4c90f0",
  naranjo: "#ec9a3c",
  /** Cierre del caso (atrapado): rombo y recorrido visto. */
  verde: "#32a467",
  /** Capa de calor de hechos recientes (#26): un solo tono, distinto de rutas y zona. */
  oro: "#f0b726",
  borde: "#3a414b",
  fondo: "#0f1216",
} as const;

/** Las cuatro comunas de la fase 1 (D23): su borde va siempre en el mapa. */
export const COMUNAS_D23 = [13114, 13132, 13115, 13123];

/** Vista inicial: el sector oriente de Santiago. */
export const VISTA_INICIAL = { center: [-70.575, -33.405] as [number, number], zoom: 11.8 };
