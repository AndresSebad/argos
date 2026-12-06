// Escenarios de replay empaquetados en el Worker: la demo corre sin red ni R2.
// Dueño: replay. Para sumar uno: guarda data/escenarios/<id>.json (formato `Escenario` de
// src/contrato.ts, D22), impórtalo aquí y agrégalo al mapa. Cada paso lleva su `segundo` y,
// opcional, su `hora` "HH:MM:SS"; la llamada, su transcripción por trozos con hora; `verdad`
// (opcional) es la ruta real del auto, solo para tests y para mover el auto.
// Se validan con zod al cargar (src/replay/cargar.ts) y en test/replay.test.ts.

import lasCondesVitacura from "./las-condes-vitacura.json";
import providenciaEncerrona from "./providencia-encerrona.json";

/** ID del escenario principal de la demo. */
export const ESCENARIO_PRINCIPAL = "las-condes-vitacura";

/** Escenarios sin validar (JSON crudo), por ID. */
export const ESCENARIOS_EMPAQUETADOS: Readonly<Record<string, unknown>> = {
  "las-condes-vitacura": lasCondesVitacura,
  "providencia-encerrona": providenciaEncerrona,
};
