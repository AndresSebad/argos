// Puertos reales de la ronda: hack-api, D1, Jev y la Queue SENALES. Dueño: ingesta.
// Todo cliente externo pasa por src/clientes/** (caché por hash: replay sin red).

import { buscarEnRedes, buscarFuente } from "../clientes/hackapi";
import type { MensajeSenales, RondaIngesta, Senal } from "../contrato";
import type { Env } from "../env";
import { clasificarItem } from "./clasificar";
import { clavesVistas, guardar, trozos } from "./d1";
import type { Puertos } from "./ronda";

/** Mensajes por sendBatch (límite de Queues: 100 mensajes y 256 KB). */
const MENSAJES_POR_ENVIO = 25;

export type EnvIngesta = Pick<Env, "MODO" | "DB" | "SENALES" | "AI" | "ARCHIVO" | "HACK_API" | "HACK_API_TOKEN">;

export function puertosDeEnv(env: EnvIngesta, ronda: RondaIngesta): Puertos {
  return {
    buscarX: (solicitud) => buscarEnRedes(env, solicitud),
    buscarFuente: (fuente, entrada) => buscarFuente(env, fuente, entrada),
    vistas: (claves) => clavesVistas(env.DB, claves),
    clasificar: (item, t) => clasificarItem(env, item, t),
    guardar: (senales, vistas, t) => guardar(env.DB, senales, vistas, ronda, t),
    encolar: (senales) => encolar(env.SENALES, senales),
  };
}

export async function encolar(cola: Pick<Queue<MensajeSenales>, "sendBatch">, senales: readonly Senal[]): Promise<void> {
  for (const parte of trozos(senales, MENSAJES_POR_ENVIO)) {
    await cola.sendBatch(parte.map((senal) => ({ body: { senal, origen: "ingesta" as const } })));
  }
}
