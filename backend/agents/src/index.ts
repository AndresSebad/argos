// Entrada del Worker argos-agents. Dueño: base e integrador.
// Exporta los handlers (fetch, queue) y todas las clases de Durable Objects y
// Workflows que declara wrangler.jsonc.

import { procesarLote } from "./cola";
import type { MensajeSenales } from "./contrato";
import type { Env } from "./env";
import { manejarFetch } from "./rutas";
import { configurarRutas } from "./tactico";

export { CentralAgent } from "./agentes/central";
export { EspecialistaAgent } from "./agentes/especialista";
export { IncidenteAgent } from "./agentes/incidente";
export { MundoAgent } from "./agentes/mundo";
export { OrquestadorAgent } from "./agentes/orquestador";
export { ReplayRunner } from "./agentes/replay";
export { VigiaAgent } from "./agentes/vigia";
export { PlaybookWorkflow } from "./workflows/playbook";

export default {
  fetch(req, env, ctx) {
    configurarRutas(env);
    return manejarFetch(req, env, ctx);
  },
  queue: procesarLote,
} satisfies ExportedHandler<Env, MensajeSenales>;
