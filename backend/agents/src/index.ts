// Entrada del Worker argos-agents. Dueño: base e integrador.
// Exporta los handlers (fetch, queue) y todas las clases de Durable Objects y
// Workflows que declara wrangler.jsonc.

import { procesarLote } from "./cola";
import type { MensajeSenales } from "./contrato";
import type { Env } from "./env";
import { manejarFetch } from "./rutas";

export { CentralAgent } from "./agentes/central";
export { EspecialistaAgent } from "./agentes/especialista";
export { IncidenteAgent } from "./agentes/incidente";
export { MundoAgent } from "./agentes/mundo";
export { OrquestadorAgent } from "./agentes/orquestador";
export { ReplayRunner } from "./agentes/replay";
export { VigiaAgent } from "./agentes/vigia";
export { PlaybookWorkflow } from "./workflows/playbook";

export default {
  fetch: manejarFetch,
  queue: procesarLote,
} satisfies ExportedHandler<Env, MensajeSenales>;
