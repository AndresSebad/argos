// Gravedad D11: las 21 categorías de Carabineros en 4 niveles (10/6/3/1). La usan el MCP (prevención,
// durante) y argos-voz (gravedad del crimen que entra por llamada).

/** Mapeo validado (D11) de las 21 categorías de Carabineros a 4 niveles (10/6/3/1). */
export const GRAVEDAD: Record<string, number> = {
  "HOMICIDIOS Y FEMICIDIOS": 10,
  "VIOLACIONES Y DELITOS SEXUALES": 10,
  "LESIONES GRAVES": 6,
  "LEY DE CONTROL DE ARMAS": 6,
  "AMENAZAS CON ARMAS": 6,
  "ROBOS CON VIOLENCIA E INTIMIDACIÓN": 6,
  "ROBOS POR SORPRESA": 6,
  "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR": 6,
  HURTOS: 3,
  "LESIONES MENOS GRAVES": 3,
  "LESIONES LEVES": 3,
  "ROBOS DE VEHÍCULOS Y SUS ACCESORIOS": 3,
  "ROBOS EN LUGARES HABITADOS Y NO HABITADOS": 3,
  "OTROS ROBOS CON FUERZA EN LAS COSAS": 3,
  RECEPTACIÓN: 3,
  "LEY DE DROGAS": 3,
  "AMENAZAS Y RIÑAS": 3,
  DAÑOS: 1,
  INCIVILIDADES: 1,
  "CONSUMO DE ALCOHOL Y DE DROGAS EN LA VÍA PÚBLICA": 1,
  "OTROS DESÓRDENES PÚBLICOS": 1,
};
