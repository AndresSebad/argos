// Adaptador fino al motor táctico compartido (backend/shared/tactico). El motor es el mismo que
// usa hack-mcp: aquí solo se pasan los tipos del contrato, los parámetros de CONFIG y el cliente
// de rutas según el entorno (D20: RUTAS_PROVEEDOR, por defecto fixtures; en replay, siempre).

import {
  cargarGrafo as cargarGrafoMotor,
  conParametros,
  crearClienteRutas,
  etasUnidades,
  planTactico as planTacticoMotor,
  type CambiosParametros,
  type ClienteRutas,
  type EtasUnidades,
  type Grafo,
  type OpcionesPlan,
  type ResultadoPlanTactico,
} from "../../../shared/tactico";
import { CONFIG } from "../config";
import type { Expediente, Incidente, PlanTactico, PlanTurno, Propuesta, Unidad } from "../contrato";
import type { Env } from "../env";

export * from "../../../shared/tactico";

/** Segundos de un plazo de CONFIG ("3 minutes"). */
function segundos(texto: string, defecto: number): number {
  const m = /^(\d+(?:\.\d+)?)\s*(second|minute|hour)s?$/.exec(texto.trim());
  if (!m) return defecto;
  return Number(m[1]) * (m[2] === "second" ? 1 : m[2] === "minute" ? 60 : 3600);
}

/**
 * Parámetros del motor que el equipo cambia en CONFIG.tactico. El resto, los del motor.
 * factor_unidad_emergencia no se toma de CONFIG: el de CONFIG estaba calibrado para OSRM y el
 * motor ahora usa tiempos de Mapbox (D20).
 */
export function parametrosDeConfig(): CambiosParametros {
  const t = CONFIG.tactico;
  return {
    velocidad_auto_kmh: t.velocidad_auto_kmh,
    isocronas_min: t.isocronas_min,
    max_rutas: t.max_rutas,
    factor_via_auto: t.factor_via_auto,
    velocidad_via_kmh: t.velocidad_via_kmh,
    tortuosidad: t.tortuosidad,
    max_tortuosidad: t.max_tortuosidad,
    horizonte_rutas_min: t.horizonte_rutas_min,
    margen_min_s: t.margen_min_s,
    horizonte_intercepcion_s: t.horizonte_intercepcion_s,
    prob_min_tramo: t.prob_min_tramo,
    roles_por_fuerza: t.roles_por_fuerza,
    cobertura_sin_plan: t.cobertura_sin_plan,
    plazo_aprobacion_s: segundos(CONFIG.aprobacion.plazo, 180),
  };
}

/** Lo que devuelve el motor, con los tipos del contrato de hack-agents. */
export type ResultadoPlan = Omit<ResultadoPlanTactico, "plan" | "propuestas_base"> & {
  plan: PlanTactico;
  propuestas_base: Propuesta[];
};

/**
 * Plan táctico de un incidente (motor compartido). Misma firma que antes de moverlo: acepta el
 * Incidente o el Expediente del contrato. Los parámetros de CONFIG.tactico se aplican solos.
 */
export function planTactico(
  entrada: Incidente | Expediente,
  unidades: Unidad[],
  planTurno: PlanTurno | PlanTurno[] | null | undefined,
  ahora: string,
  opciones: OpcionesPlan = {},
): ResultadoPlan {
  return planTacticoMotor(entrada, unidades, planTurno, ahora, {
    ...opciones,
    parametros: { ...parametrosDeConfig(), ...opciones.parametros },
  });
}

type EnvRutas = Pick<Env, "MODO"> & Partial<Pick<Env, "RUTAS_PROVEEDOR" | "MAPBOX_TOKEN">>;

let clienteCache: { clave: string; cliente: ClienteRutas } | null = null;

/** Cliente de rutas del entorno. En replay, siempre fixtures: la demo no usa la red. */
export function clienteRutas(env: EnvRutas): ClienteRutas {
  const proveedor = env.MODO === "replay" ? "fixtures" : (env.RUTAS_PROVEEDOR ?? "fixtures");
  const clave = `${proveedor}|${env.MAPBOX_TOKEN ?? ""}`;
  if (clienteCache?.clave !== clave) clienteCache = { clave, cliente: crearClienteRutas({ proveedor, token: env.MAPBOX_TOKEN }) };
  return clienteCache.cliente;
}

let parametrosCache: ReturnType<typeof conParametros> | null = null;
const parametros = () => (parametrosCache ??= conParametros(parametrosDeConfig()));

/** Grafo de tiempos para el entorno (rutas de Mapbox o fixtures). */
export async function cargarGrafo(env: EnvRutas): Promise<Grafo> {
  return cargarGrafoMotor(clienteRutas(env), { parametros: parametros() });
}

/** Grafo y ETAs de las unidades (matriz de rutas) para un plan. */
export async function contextoRutas(env: EnvRutas, unidades: Unidad[]): Promise<{ grafo: Grafo; etas: EtasUnidades | null }> {
  const cliente = clienteRutas(env);
  const grafo = await cargarGrafoMotor(cliente, { parametros: parametros() });
  const etas = unidades.length ? await etasUnidades(cliente, unidades, grafo) : null;
  return { grafo, etas };
}

/** Compatibilidad: el nombre anterior de los parámetros del motor. */
export { PARAMETROS as PARAMETROS_TACTICO } from "../../../shared/tactico";
