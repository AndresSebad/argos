// Plan del turno empaquetado en el Worker (#30): la salida de plan_despliegue (argos-mcp) con
// período fijo. Lo genera `bun scripts/grabar-plan.ts`. No editar el JSON a mano.
// Lo usa el mundo vivo para las posiciones iniciales de la flota (src/mundo/plan.ts).

import type { PlanDespliegue } from "../../src/mundo/plan";
import lasCondesVitacura from "./las-condes-vitacura.json";

export const PLAN_TURNO_EMPAQUETADO: PlanDespliegue = lasCondesVitacura as unknown as PlanDespliegue;
