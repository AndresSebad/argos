// Parámetros del orquestador. Los valores viven en CONFIG.orquestador (src/config.ts).
// Los umbrales con decisión abierta (D16, D18) se leen de CONFIG.union y CONFIG.autonomia.

import { CONFIG } from "../config";

export const PARAMETROS_ORQUESTADOR = {
  ...CONFIG.orquestador,
  apertura: {
    ...CONFIG.orquestador.apertura,
    /** Minutos que una señal en espera puede juntarse con otra para abrir un incidente. */
    ventana_espera_min: CONFIG.union.ventana_min,
  },
} as const;

export type ParametrosOrquestador = typeof PARAMETROS_ORQUESTADOR;
