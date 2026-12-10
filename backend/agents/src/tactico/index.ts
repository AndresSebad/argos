// Adaptador fino al motor táctico compartido (backend/shared/tactico). El motor es el mismo que
// usa argos-mcp: aquí solo se pasan los tipos del contrato, los parámetros de CONFIG y el cliente
// de rutas.

import {
  cargarGrafo as cargarGrafoMotor,
  conParametros,
  crearClienteRutas,
  planTactico as planTacticoMotor,
  type CambiosParametros,
  type ClienteRutas,
  type Grafo,
  type OpcionesPlan,
  type ResultadoPlanTactico,
} from "../../../shared/tactico";
import { CONFIG } from "../config";
import type { Expediente, Incidente, PlanTactico, PlanTurno, Propuesta, Senal, Unidad } from "../contrato";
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
    factor_velocidad_huida: t.factor_velocidad_huida,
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
    // Sin la regla del arma, la seguridad municipal también intercepta (CONFIG.tactico.arma_restringe_municipal).
    roles_por_fuerza: t.arma_restringe_municipal
      ? t.roles_por_fuerza
      : (Object.fromEntries(
          Object.entries(t.roles_por_fuerza).map(([f, r]) => [f, f === "seguridad_municipal" && !r.includes("interceptar") ? ["interceptar", ...r] : r]),
        ) as typeof t.roles_por_fuerza),
    cobertura_sin_plan: t.cobertura_sin_plan,
    plazo_aprobacion_s: segundos(CONFIG.aprobacion.plazo, 180),
  };
}

/** Lo que devuelve el motor, con los tipos del contrato de argos-agents. */
export type ResultadoPlan = Omit<ResultadoPlanTactico, "plan" | "propuestas_base"> & {
  plan: PlanTactico;
  propuestas_base: Propuesta[];
};

/**
 * Plan táctico de un incidente (motor compartido): rutas probables actualizadas con cada señal,
 * zona con isócronas, D19 e intercepción. Acepta el Incidente o el Expediente del contrato. Los
 * parámetros de CONFIG.tactico se aplican solos. Sin cliente, fixtures (sin red).
 */
export async function planTactico(
  entrada: Incidente | Expediente,
  unidades: Unidad[],
  planTurno: PlanTurno | PlanTurno[] | null | undefined,
  ahora: string,
  opciones: OpcionesPlan = {},
): Promise<ResultadoPlan> {
  const conRaices = "ultimo_seq" in entrada ? { ...entrada, senales: raicesParaMotor(entrada.senales) } : entrada;
  return planTacticoMotor(conRaices, unidades, planTurno, ahora, {
    ...opciones,
    parametros: { ...parametrosDeConfig(), ...opciones.parametros },
  });
}

/**
 * Raíces de eco como las lee el motor (A3). En el motor, `fuente_raiz` distinta del propio id
 * marca un repost. Una llamada lleva como raíz el id del crimen (LLA-…), que no es una señal:
 * agrupa las versiones de esa llamada. Sin este ajuste, cualquier llamada después de la primera
 * contaba como eco y no movía las rutas. Aquí, la primera señal de cada raíz externa queda como
 * original (raíz = su id) y las demás apuntan a ella. Las raíces que ya son ids de señal no cambian.
 */
export function raicesParaMotor<T extends Pick<Senal, "id" | "fuente_raiz" | "ocurrio_en" | "recibida_en">>(senales: readonly T[]): T[] {
  const ids = new Set(senales.map((s) => s.id));
  const hora = (s: T) => Date.parse(s.ocurrio_en ?? s.recibida_en) || 0;
  const primera = new Map<string, T>();
  for (const s of [...senales].sort((a, b) => hora(a) - hora(b))) {
    if (!ids.has(s.fuente_raiz) && !primera.has(s.fuente_raiz)) primera.set(s.fuente_raiz, s);
  }
  return senales.map((s) => {
    const p = ids.has(s.fuente_raiz) ? null : primera.get(s.fuente_raiz);
    return p ? { ...s, fuente_raiz: p.id } : s;
  });
}

let clienteCache: ClienteRutas | null = null;
let grabadasCache: ClienteRutas | null = null;
/** Valhalla en local (RUTAS_VALHALLA_URL del .dev.vars). Null: sin red. */
let valhallaUrl: string | null = null;

/**
 * Lee la configuración de rutas del Worker. Se llama al crear cada agente y en cada fetch: con
 * RUTAS_VALHALLA_URL (solo en local), lo que no está grabado sale de Valhalla por calle.
 */
export function configurarRutas(env: Pick<Env, "RUTAS_VALHALLA_URL">): void {
  const url = env.RUTAS_VALHALLA_URL?.trim() || null;
  if (url === valhallaUrl) return;
  valhallaUrl = url;
  clienteCache = null;
  grabadasCache = null;
}

/**
 * Cliente de rutas de los agentes: la ruta grabada; si no hay, Valhalla (en local, si está
 * configurado) o una inventada. En producción, sin red.
 */
export function clienteRutas(): ClienteRutas {
  return (clienteCache ??= crearClienteRutas({ proveedor: "estimado", valhalla_url: valhallaUrl }));
}

/**
 * Solo rutas por calle, sin inventar: para dibujar el recorrido de una patrulla. La grabada o, en
 * local con Valhalla, la de Valhalla. Sin ninguna, la misión va por la red de avenidas en vez de
 * un trazado inventado que cruza las manzanas.
 */
export function clienteRutasGrabadas(): ClienteRutas {
  return (grabadasCache ??= crearClienteRutas({ proveedor: "fixtures", valhalla_url: valhallaUrl }));
}

let parametrosCache: ReturnType<typeof conParametros> | null = null;
/** Parámetros del motor con los de CONFIG.tactico (los mismos del plan). */
export const parametrosMotor = () => (parametrosCache ??= conParametros(parametrosDeConfig()));
const parametros = parametrosMotor;

/** Grafo de tiempos de la red troncal. */
export async function cargarGrafo(): Promise<Grafo> {
  return cargarGrafoMotor(clienteRutas(), { parametros: parametros() });
}

/** Compatibilidad: el nombre anterior de los parámetros del motor. */
export { PARAMETROS as PARAMETROS_TACTICO } from "../../../shared/tactico";
