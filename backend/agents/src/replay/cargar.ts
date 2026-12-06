// Carga de un escenario de replay. Dueño: replay.
//
// - MODO "replay": primero el empaquetado (data/escenarios), luego R2. Sin red.
// - MODO "vivo": primero R2 (CONFIG.replay.prefijo_escenarios + "<id>.json"), luego el
//   empaquetado. Así se puede subir un escenario nuevo sin desplegar.
// Siempre se valida con zod antes de usarlo.

import { ESCENARIOS_EMPAQUETADOS } from "../../data/escenarios/index";
import { CONFIG } from "../config";
import type { Escenario } from "../contrato";
import type { Env } from "../env";
import { validarEscenario } from "./esquema";

export type EnvEscenarios = Pick<Env, "MODO"> & { ARCHIVO?: Pick<R2Bucket, "get"> };

/** Clave en R2 de un escenario. */
export function claveEscenario(id: string): string {
  return `${CONFIG.replay.prefijo_escenarios}${id}.json`;
}

/** ID seguro: solo minúsculas, números y guiones. Evita leer otra clave de R2. */
export function idEscenarioValido(id: unknown): id is string {
  return typeof id === "string" && /^[a-z0-9-]{1,80}$/.test(id);
}

/** IDs de los escenarios empaquetados. */
export function escenariosEmpaquetados(empaquetados: Readonly<Record<string, unknown>> = ESCENARIOS_EMPAQUETADOS): string[] {
  return Object.keys(empaquetados).sort();
}

async function desdeR2(env: EnvEscenarios, id: string): Promise<unknown | null> {
  if (!env.ARCHIVO) return null;
  try {
    const objeto = await env.ARCHIVO.get(claveEscenario(id));
    return objeto ? await objeto.json() : null;
  } catch {
    return null;
  }
}

/** Lee y valida un escenario. Lanza si no existe o no es válido. */
export async function cargarEscenario(
  env: EnvEscenarios,
  id: string,
  empaquetados: Readonly<Record<string, unknown>> = ESCENARIOS_EMPAQUETADOS,
): Promise<Escenario> {
  if (!idEscenarioValido(id)) throw new Error(`ID de escenario no válido: ${String(id)}`);
  const local = Object.hasOwn(empaquetados, id) ? empaquetados[id] : null;
  const crudo = env.MODO === "vivo" ? ((await desdeR2(env, id)) ?? local) : (local ?? (await desdeR2(env, id)));
  if (!crudo) {
    throw new Error(`No existe el escenario "${id}". Empaquetados: ${escenariosEmpaquetados(empaquetados).join(", ")}`);
  }
  const escenario = validarEscenario(crudo);
  if (escenario.id !== id) throw new Error(`El escenario "${id}" dice tener el ID "${escenario.id}"`);
  return escenario;
}
