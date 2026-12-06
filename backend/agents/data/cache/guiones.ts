// Guiones de la caché del replay: lo que Jev y el LLM "responden" en cada escenario.
// Dueño: replay. scripts/grabar-cache.ts los convierte en data/cache/<escenario>.json con la
// clave exacta (hash de la entrada) que producen el copiloto y el orquestador.
//
// Son respuestas escritas a mano, fieles a la transcripción: no agregan datos que la llamada
// no dice. Todo es simulado.

import type { DatosExtraidos } from "../../src/contrato";
import type { RespuestaJevCruda } from "../../src/clientes/jev";

export interface GuionLlamada {
  /** Lo que el LLM extrae con los primeros k segmentos (índice k - 1). Uno por segmento. */
  copiloto: DatosExtraidos[];
  /** Lo que Jev responde al clasificar el incidente que abre la primera Señal de la llamada. */
  jev_apertura: RespuestaJevCruda | null;
}

/** Guion por escenario y por índice del paso "llamada" en `pasos`. */
export type GuionEscenario = Record<number, GuionLlamada>;

const SIN_DATOS: DatosExtraidos = {
  tipo: null,
  arma: null,
  vehiculo: null,
  ocupantes: null,
  huida: null,
  lugar: null,
  incertidumbre: ["tipo", "arma", "vehiculo", "ocupantes", "huida", "lugar"],
};

// ─── Las Condes → Vitacura ───────────────────────────────────────────────────

const LCV_1: DatosExtraidos = {
  ...SIN_DATOS,
  tipo: "robo_vehiculo",
  lugar: "Kennedy con Manquehue",
  incertidumbre: ["arma", "vehiculo", "ocupantes", "huida"],
};
const LCV_2: DatosExtraidos = {
  ...LCV_1,
  arma: true,
  ocupantes: 2,
  incertidumbre: ["vehiculo", "huida"],
};
const LCV_3: DatosExtraidos = {
  ...LCV_2,
  vehiculo: { marca_modelo: null, color: "gris", patente: null, descripcion: "sedán gris" },
  incertidumbre: ["huida", "vehiculo.patente", "vehiculo.marca_modelo"],
};
const LCV_4: DatosExtraidos = {
  ...LCV_3,
  huida: { direccion: "poniente", punto: "por Kennedy hacia el poniente", lat: null, lon: null, hora: null },
  incertidumbre: ["vehiculo.patente", "vehiculo.marca_modelo"],
};
const LCV_5: DatosExtraidos = { ...LCV_4 };

const JEV_APERTURA_LCV: RespuestaJevCruda = {
  model: "typesafe/jev",
  answers: {
    tipo: {
      choice: "robo_vehiculo",
      probabilities: { robo_vehiculo: 0.93, robo_sin_urgencia: 0.04, otro: 0.03 },
    },
    gravedad: {
      score: "3: delito con riesgo para personas o con intimidación",
      probabilities: { "3": 0.62, "4": 0.3, "2": 0.08 },
    },
    arma: { noul: 0.34 },
  },
};

// ─── Providencia ─────────────────────────────────────────────────────────────

const PRO_1: DatosExtraidos = {
  ...SIN_DATOS,
  tipo: "robo_vehiculo",
  lugar: "Providencia con Pedro de Valdivia",
  incertidumbre: ["arma", "vehiculo", "ocupantes", "huida"],
};
const PRO_2: DatosExtraidos = {
  ...PRO_1,
  arma: false,
  ocupantes: 3,
  vehiculo: { marca_modelo: null, color: "blanco", patente: null, descripcion: "auto blanco" },
  incertidumbre: ["huida", "vehiculo.patente", "vehiculo.marca_modelo"],
};
const PRO_3: DatosExtraidos = {
  ...PRO_2,
  huida: { direccion: "norte", punto: "por Pedro de Valdivia hacia el norte", lat: null, lon: null, hora: null },
  incertidumbre: ["vehiculo.patente", "vehiculo.marca_modelo"],
};

const JEV_APERTURA_PRO: RespuestaJevCruda = {
  model: "typesafe/jev",
  answers: {
    tipo: {
      choice: "robo_vehiculo",
      probabilities: { robo_vehiculo: 0.9, robo_sin_urgencia: 0.06, otro: 0.04 },
    },
    gravedad: {
      score: "3: delito con riesgo para personas o con intimidación",
      probabilities: { "3": 0.7, "2": 0.18, "4": 0.12 },
    },
    arma: { noul: 0.22 },
  },
};

export const GUIONES: Readonly<Record<string, GuionEscenario>> = {
  "las-condes-vitacura": {
    0: { copiloto: [LCV_1, LCV_2, LCV_3, LCV_4, LCV_5], jev_apertura: JEV_APERTURA_LCV },
  },
  "providencia-encerrona": {
    0: { copiloto: [PRO_1, PRO_2, PRO_3], jev_apertura: JEV_APERTURA_PRO },
  },
};
