// Parámetros de los vigías. Los valores viven en CONFIG.vigia (src/config.ts).

import { CONFIG, COMUNAS_ETAPA } from "../config";

export const PARAMETROS_VIGIA = {
  ...CONFIG.vigia,
  /** Comunas con vigía en el mapa desde el inicio: las de la etapa (config, no lógica). */
  comunas_iniciales: COMUNAS_ETAPA,
} as const;

export type ParametrosVigia = typeof PARAMETROS_VIGIA;
