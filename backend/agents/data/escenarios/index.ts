// Escenarios de replay empaquetados en el Worker: la demo corre sin red ni R2.
// Dueño: replay. Formato `Escenario` de src/contrato.ts (D22): cada paso lleva su `segundo` y,
// opcional, su `hora` "HH:MM:SS"; la llamada, su transcripción por trozos con hora; `verdad`
// (opcional) es la ruta real del auto, solo para tests y para mover el auto.
//
// El escenario principal (las-condes-vitacura) es el mismo del MCP (#50): se lee de
// backend/mcp/src/escenarios/las-condes-vitacura.json y se traduce con src/replay/mcp.ts. Para
// cambiarlo, edita ese JSON (sección `replay` para GPS, señales, decisiones y verdad).
// Los demás son JSON propios del orquestador: guarda data/escenarios/<id>.json, impórtalo aquí
// y agrégalo al mapa. Se validan con zod al cargar (src/replay/cargar.ts) y en test/replay.test.ts.

import escenarioMcp from "../../../mcp/src/escenarios/las-condes-vitacura.json";
import { escenarioDesdeMcp } from "../../src/replay/mcp";
import providenciaEncerrona from "./providencia-encerrona.json";

/** ID del escenario principal de la demo. */
export const ESCENARIO_PRINCIPAL = "las-condes-vitacura";

/** Escenarios sin validar, por ID. */
export const ESCENARIOS_EMPAQUETADOS: Readonly<Record<string, unknown>> = {
  "las-condes-vitacura": escenarioDesdeMcp(escenarioMcp),
  "providencia-encerrona": providenciaEncerrona,
};
