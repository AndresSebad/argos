// Dotación por turno del mundo vivo: cuántos móviles tiene cada fuerza en cada comuna y dónde
// patrullan los que no tienen plan por unidad vecinal. Datos públicos con su fuente; lo que solo
// sabría la municipalidad (los sectores de Lo Barnechea y Providencia) es verosímil.

import type { CodigoComuna, Coordenada } from "../contrato";

/** Comunas de la etapa, en el orden de la flota. */
export const COMUNAS_FLOTA: readonly CodigoComuna[] = ["13114", "13132", "13115", "13123"];

/**
 * Móviles de seguridad municipal en la calle por turno. Son los vehículos de seguridad municipal
 * de cada comuna según el OS-14 de Carabineros (enero 2026). En Las Condes calza con lo que nos
 * dijo el municipio: unas 120 personas por turno, dos por móvil.
 */
export const MOVILES_MUNICIPALES: Readonly<Record<CodigoComuna, number>> = {
  "13114": 60,
  "13132": 45,
  "13115": 37,
  "13123": 49,
};

/**
 * Radiopatrullas de Carabineros por turno: una por cuadrante (Plan Cuadrante). Las Condes: 13
 * cuadrantes (Plan RRD de Las Condes, 2024). Vitacura: 134, 135, 137, 139 y 141 (37ª Comisaría).
 * Lo Barnechea: 110 y 113 a 117 (53ª Comisaría y su subcomisaría). Providencia: 122 a 128
 * (19ª Comisaría). Las de 2019 pueden haber cambiado.
 */
export const RADIOPATRULLAS: Readonly<Record<CodigoComuna, number>> = {
  "13114": 13,
  "13132": 5,
  "13115": 6,
  "13123": 7,
};

export const FUENTE_DOTACION =
  "Vehículos de seguridad municipal: OS-14 de Carabineros, enero 2026 (La Tercera, 12-05-2026). " +
  "Radiopatrullas: una por cuadrante del Plan Cuadrante (Plan RRD de Las Condes 2024; Carabineros, " +
  "anexo de la glosa 4 de 2019). Posiciones y rondas, simuladas.";

/** Un sector de patrullaje fuera del plan por unidad vecinal. */
export interface SectorFijo {
  id: string;
  nombre: string;
  centro: Coordenada;
}

/**
 * Sectores de las comunas sin unidades vecinales en el plan de despliegue (Lo Barnechea y
 * Providencia). Barrios reales, con el punto en un cruce de la red troncal o ubicado con Mapbox.
 * Los móviles se reparten parejo entre ellos (sin daño esperado).
 */
export const SECTORES_SIN_PLAN: Readonly<Record<CodigoComuna, readonly SectorFijo[]>> = {
  "13115": [
    { id: "13115-s1", nombre: "La Dehesa con El Rodeo", centro: [-70.51849, -33.352821] },
    { id: "13115-s2", nombre: "La Dehesa, salida Costanera", centro: [-70.51435, -33.36615] },
    { id: "13115-s3", nombre: "Av. Raúl Labbé", centro: [-70.507776, -33.362341] },
    { id: "13115-s4", nombre: "El Huinganal", centro: [-70.508452, -33.336119] },
    { id: "13115-s5", nombre: "Los Trapenses", centro: [-70.545837, -33.339593] },
    { id: "13115-s6", nombre: "Camino Real", centro: [-70.553892, -33.33881] },
    { id: "13115-s7", nombre: "Av. José Alcalde Délano", centro: [-70.53327, -33.354987] },
  ],
  "13123": [
    { id: "13123-s1", nombre: "Pedro de Valdivia Norte", centro: [-70.61628, -33.417744] },
    { id: "13123-s2", nombre: "Av. Providencia con Pedro de Valdivia", centro: [-70.613853, -33.424807] },
    { id: "13123-s3", nombre: "Av. Providencia con Del Arzobispo", centro: [-70.625319, -33.432401] },
    { id: "13123-s4", nombre: "Plaza Baquedano", centro: [-70.63451, -33.437185] },
    { id: "13123-s5", nombre: "Los Leones con Eliodoro Yáñez", centro: [-70.60271, -33.42998] },
    { id: "13123-s6", nombre: "Av. Suecia con Diego de Almagro", centro: [-70.60139, -33.442789] },
    { id: "13123-s7", nombre: "Av. Ricardo Lyon", centro: [-70.604019, -33.437222] },
  ],
};
