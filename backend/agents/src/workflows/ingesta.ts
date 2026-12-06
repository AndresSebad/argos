// IngestaWorkflow: la tubería de datos. Una ejecución por ronda o por búsqueda dirigida.
// Dueño: ingesta. Lógica en src/ingesta/** y src/perfiles/** (perfiles de zona).
//
// No es un agente: es un Workflow simple (WorkflowEntrypoint), porque lo crea el cron
// (src/cron.ts) o un especialista (env.INGESTA.create), no un Agent.
//
// Pasos de cada ronda (docs/architecture/orquestador.md, flujo 2), en src/ingesta/ronda.ts:
// 1. Llama a hack-api con las fuentes de la ronda (src/clientes/hackapi.ts). De treg solo X.
//    - ciudad: CONFIG.terminos_ciudad unidos con OR, sin lugar; más Fiscalía y Transporte.
//    - local: cuentas de X verificadas de cada comuna (perfil de zona). Comunas: COMUNAS_ETAPA.
//    - dirigida: ConsultaDirigida.texto con los hitos de la comuna unidos con OR, desde `desde`.
//    Páginas a pedido: 1, y la siguiente solo si viene llena (POR DEFINIR D15, máx. 3).
// 2. Descarta lo ya visto (urls_vistas en D1).
// 3. Jev filtra lo nuevo: noul "¿describe un hecho delictual reciente?" (CONFIG.autonomia).
// 4. Reconoce la comuna con los perfiles de zona. Si no decide: comuna null y comunas_posibles.
// 5. Guarda cada Señal en D1 y la pone en la Queue SENALES con puerta "monitoreo".
// Cada efecto va en step.do() para que un reintento no repita lo hecho.

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { CodigoComuna, ConsultaDirigida, ResultadoIngesta, RondaIngesta } from "../contrato";
import type { Env } from "../env";
import { puertosDeEnv } from "../ingesta/puertos";
import { correrRonda, type Paso } from "../ingesta/ronda";
import { PERFILES, reconocedorEmpaquetado } from "../perfiles/index";

/** Parámetros de una ejecución de IngestaWorkflow. */
export interface ParamsIngesta {
  ronda: RondaIngesta;
  /** Solo con ronda "dirigida". */
  dirigida?: ConsultaDirigida;
  /** Comunas de la ronda "local". Por defecto, COMUNAS_ETAPA (config de la etapa). */
  comunas?: CodigoComuna[];
  /** Hora de la ronda (ISO). Por defecto, la del evento. En replay, la simulada. */
  t?: string;
}

/** Reintentos de cada paso: hack-api y Jev pueden fallar un momento. */
const CONFIG_PASO = {
  retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
  timeout: "2 minutes",
} as const;

export class IngestaWorkflow extends WorkflowEntrypoint<Env, ParamsIngesta> {
  /** Corre una ronda completa y devuelve el resumen. */
  async run(event: WorkflowEvent<ParamsIngesta>, step: WorkflowStep): Promise<ResultadoIngesta> {
    const params = event.payload;
    const t = params.t ?? event.timestamp.toISOString();
    // step.do exige un tipo serializable; la ronda solo devuelve datos JSON.
    const hacer = step.do.bind(step) as unknown as (nombre: string, config: typeof CONFIG_PASO, fn: () => Promise<unknown>) => Promise<unknown>;
    const paso: Paso = <T>(nombre: string, fn: () => Promise<T>) => hacer(nombre, CONFIG_PASO, fn) as Promise<T>;
    return correrRonda(
      { ronda: params.ronda, dirigida: params.dirigida, comunas: params.comunas },
      { t, perfiles: PERFILES, reconocedor: reconocedorEmpaquetado() },
      puertosDeEnv(this.env, params.ronda),
      paso,
    );
  }
}
