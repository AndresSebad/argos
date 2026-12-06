// Colores y nombres cortos de las centrales del mundo vivo (sala común). Los usan la tarjeta de
// patrullas y la de incidentes, que dibuja las patrullas y sus rutas.

export const COLOR_CENTRAL: Record<string, string> = {
  "municipal-13114": "#3fc7bc", // Las Condes
  "municipal-13132": "#a08cf6", // Vitacura
  "municipal-13115": "#4c90f0", // Lo Barnechea
  "municipal-13123": "#ec9a3c", // Providencia
  carabineros: "#32a467",
};

export const NOMBRE_CENTRAL: Record<string, string> = {
  "municipal-13114": "Las Condes",
  "municipal-13132": "Vitacura",
  "municipal-13115": "Lo Barnechea",
  "municipal-13123": "Providencia",
  carabineros: "Carabineros",
};

/** Color de una central (gris si no es del mundo vivo). */
export const colorCentral = (id: string) => COLOR_CENTRAL[id] ?? "#738091";
