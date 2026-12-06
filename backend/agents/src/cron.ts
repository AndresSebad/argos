// Handler `scheduled` del Worker: crea un IngestaWorkflow por ronda. Dueño: ingesta.
//
// La ronda sale de CONFIG.ingesta.rondas_por_cron según la expresión del cron
// (wrangler.jsonc → triggers.crons): "*/5 * * * *" → ciudad, "0 * * * *" → local. A la hora
// en punto corren las dos. La búsqueda dirigida no tiene cron: la crea un especialista.
//
// En MODO "replay" no hace nada: la demo entra por el ReplayRunner, sin red.
// El ID de la instancia es determinista por ronda y minuto: un cron repetido no duplica la ronda.

import { CONFIG } from "./config";
import type { RondaProgramada } from "./contrato";
import type { Env } from "./env";

/** ID de la instancia de IngestaWorkflow de una ronda programada. Puro. */
export function idRonda(ronda: string, momento: number): string {
  const minuto = new Date(Math.floor(momento / 60_000) * 60_000).toISOString().slice(0, 16).replace(/[-:T]/g, "");
  return `ronda-${ronda}-${minuto}`;
}

/** Ronda de una expresión de cron, o null si no hay. Puro. */
export function rondaDeCron(cron: string): RondaProgramada | null {
  return CONFIG.ingesta.rondas_por_cron[cron] ?? null;
}

/** Qué hacer con un cron: crear la ronda o nada (y por qué). Puro. */
export function planCron(
  cron: string,
  momento: number,
  modo: Env["MODO"],
): { crear: true; id: string; params: { ronda: RondaProgramada; t: string } } | { crear: false; razon: string } {
  if (modo !== "vivo") return { crear: false, razon: `modo ${modo}: las rondas no corren` };
  const ronda = rondaDeCron(cron);
  if (!ronda) return { crear: false, razon: `cron sin ronda: ${cron}` };
  return { crear: true, id: idRonda(ronda, momento), params: { ronda, t: new Date(momento).toISOString() } };
}

export async function alProgramar(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
  const plan = planCron(controller.cron, controller.scheduledTime, env.MODO);
  if (!plan.crear) {
    console.log(`cron ${controller.cron}: ${plan.razon}`);
    return;
  }
  try {
    await env.INGESTA.create({ id: plan.id, params: plan.params });
  } catch (error) {
    // Si la instancia ya existe, el cron se repitió: no es un error.
    console.warn(`cron ${controller.cron}: no se creó la ronda ${plan.params.ronda}`, error);
  }
}
