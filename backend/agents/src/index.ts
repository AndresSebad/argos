// Entrada del Worker hack-agents. Dueño: base e integrador.
// Exporta los handlers (fetch, queue, scheduled) y todas las clases de Durable Objects y
// Workflows que declara wrangler.jsonc.

import { procesarLote } from "./cola";
import type { MensajeSenales } from "./contrato";
import { alProgramar } from "./cron";
import type { Env } from "./env";
import { manejarFetch } from "./rutas";

export { CentralAgent } from "./agentes/central";
export { EspecialistaAgent } from "./agentes/especialista";
export { IncidenteAgent } from "./agentes/incidente";
export { MundoAgent } from "./agentes/mundo";
export { OrquestadorAgent } from "./agentes/orquestador";
export { ReplayRunner } from "./agentes/replay";
export { VigiaAgent } from "./agentes/vigia";
export { IngestaWorkflow } from "./workflows/ingesta";
export { PlaybookWorkflow } from "./workflows/playbook";

export default {
  fetch: manejarFetch,
  queue: procesarLote,
  scheduled: alProgramar,
} satisfies ExportedHandler<Env, MensajeSenales>;
