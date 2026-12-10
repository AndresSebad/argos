// Bindings del Worker argos-agents. Deben calzar con wrangler.jsonc.
// Solo tipos: así cualquier módulo puede importarlo sin crear ciclos en tiempo de ejecución.

import type { CentralAgent } from "./agentes/central";
import type { EspecialistaAgent } from "./agentes/especialista";
import type { IncidenteAgent } from "./agentes/incidente";
import type { MundoAgent } from "./agentes/mundo";
import type { OrquestadorAgent } from "./agentes/orquestador";
import type { ReplayRunner } from "./agentes/replay";
import type { VigiaAgent } from "./agentes/vigia";
import type { MensajeSenales } from "./contrato";
import type { ParamsPlaybook } from "./workflows/playbook";

/** "replay": sin red, todo sale de la caché por hash. "vivo": llama a los servicios y guarda. */
export type Modo = "replay" | "vivo";

export interface Env {
  // Durable Objects (binding = nombre de la clase)
  OrquestadorAgent: DurableObjectNamespace<OrquestadorAgent>;
  VigiaAgent: DurableObjectNamespace<VigiaAgent>;
  IncidenteAgent: DurableObjectNamespace<IncidenteAgent>;
  EspecialistaAgent: DurableObjectNamespace<EspecialistaAgent>;
  CentralAgent: DurableObjectNamespace<CentralAgent>;
  ReplayRunner: DurableObjectNamespace<ReplayRunner>;
  /** Mundo vivo (D28): el crimen y la verdad del criminal. Uno solo, "santiago". */
  MundoAgent: DurableObjectNamespace<MundoAgent>;

  // Workflows
  /** Se crea solo con IncidenteAgent.runWorkflow("PLAYBOOK", ...): el SDK agrega sus campos. */
  PLAYBOOK: Workflow<ParamsPlaybook>;

  // Queue "senales": entrega cada Señal al orquestador y al vigía de su comuna
  SENALES: Queue<MensajeSenales>;

  // Almacenamiento
  DB: D1Database;
  ARCHIVO: R2Bucket;

  // Jev (typesafe/jev) en Workers AI
  AI: Ai;

  // Vars
  MODO: Modo;
  LLM_BASE_URL: string;
  LLM_MODEL: string;
  /** Servicios que se llaman en vivo aunque MODO sea "replay", separados por coma ("llm,jev"). */
  SERVICIOS_EN_VIVO?: string;
  /**
   * Solo en local (.dev.vars): Valhalla para rutas por calle, por ejemplo http://localhost:8002
   * (`make rutas-local`). Sin ella, la ruta grabada o una inventada.
   */
  RUTAS_VALHALLA_URL?: string;

  // Secretos (opcionales: en replay no hacen falta)
  LLM_API_KEY?: string;
}

// El SDK de Agents tipa `Agent<Env>` y `AgentWorkflow` contra Cloudflare.Env.
// Lo extendemos para que `this.env` y `runWorkflow("PLAYBOOK", ...)` queden tipados.
type EnvHackAgents = Env;
declare global {
  namespace Cloudflare {
    interface Env extends EnvHackAgents {}
  }
}
