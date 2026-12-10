// Posiciones iniciales del mundo vivo desde el plan de despliegue del turno (#30, D27).
//
// El plan es la salida de plan_despliegue (argos-mcp) grabada con período fijo en
// data/planes/ (scripts/grabar-plan.ts). Aquí no se recalcula: el MCP es dueño del algoritmo
// (src/prevencion.ts y src/sectores.ts de backend/mcp) y este módulo solo lee su salida. Así
// el plan que ve el director y el que mueve las patrullas son el mismo, con el mismo período.
//
// Regla (determinista):
// 1. Cada radiopatrulla de Carabineros queda en la comuna de su cuadrante (comuna_base, Plan
//    Cuadrante). Solo una sin cuadrante se reparte con el plan de nivel comuna.
// 2. En cada comuna, los cupos son las unidades vecinales con personas en el plan, una por
//    persona, de mayor a menor daño esperado. Las unidades municipales de la comuna y las
//    radiopatrullas de ella toman los cupos en el orden de la flota. Las comunas sin plan por
//    unidad vecinal (Lo Barnechea, Providencia) reparten parejo en sus sectores fijos
//    (dotacion.ts, SECTORES_SIN_PLAN).
// 3. El móvil recorre la ronda por calles de su sector (data/rondas.json); `puntos` son los
//    nodos de la red más cercanos al centro, el respaldo sin ronda grabada.
// Sin plan, el móvil conserva su sector fijo de flota.ts (fallback).
// Todo simulado: las posiciones son de la flota simulada, no de un GPS real.

import type { CodigoComuna, ContextoPlanCaso, Coordenada } from "../contrato";
import { distanciaM } from "../../../shared/tactico/geo";
import type { Grafo } from "../../../shared/tactico/red";
import { SECTORES_SIN_PLAN } from "./dotacion";
import type { SectorMovil } from "./flota";

/** Una zona de la salida de plan_despliegue (los campos que se usan). */
export interface ZonaSalida {
  /** Código de comuna (nivel comuna) o de unidad vecinal ("13114-001"). */
  id: string;
  zona: string;
  casos: number;
  daño: number;
  /** [lon, lat] del centro de la unidad vecinal. La zona de nivel comuna no lo trae. */
  centro?: Coordenada;
  reparto_actual: number;
  nuestro_plan: number;
}

/** Salida de una llamada a plan_despliegue, con sus argumentos. */
export interface SalidaPlan {
  argumentos: Record<string, unknown>;
  nivel: string;
  personas: number;
  zonas: ZonaSalida[];
  fuente: unknown;
}

/** El plan del turno grabado (data/planes/). */
export interface PlanDespliegue {
  id: string;
  nota: string;
  grabado_en: string;
  /** Semanas de Ley STOP con datos que usó plan_despliegue. Fijo. */
  periodo: { semana_id_desde: number; semana_id_hasta: number; texto: string };
  /** Fuente y período, para citar ("Carabineros de Chile (Ley STOP), semanas 47 a 48/2026"). */
  fuente: string;
  /** Carabineros entre comunas (nivel comuna). */
  carabineros: SalidaPlan;
  /** Cada comuna por unidad vecinal. */
  comunas: { comuna: CodigoComuna; plan: SalidaPlan }[];
  simulada: boolean;
}

/** El sector del plan de un móvil. */
export interface SectorDelPlan {
  /** ID de la unidad vecinal ("13114-001"). */
  id: string;
  nombre: string;
  comuna: CodigoComuna;
  centro: Coordenada;
  dano_esperado: number;
  /** Fuente y período del plan. */
  fuente: string;
}

/** Nodos de la red por los que pasa la ronda de un sector. */
const NODOS_POR_RONDA = 3;

/** Cupos de un plan: una entrada por persona asignada, de mayor a menor daño. */
function cupos(plan: SalidaPlan): ZonaSalida[] {
  return plan.zonas
    .filter((z) => z.nuestro_plan > 0)
    .sort((a, b) => b.daño - a.daño || (a.id < b.id ? -1 : 1))
    .flatMap((z) => Array.from({ length: z.nuestro_plan }, () => z));
}

/** Ronda del sector: los nodos de la comuna más cercanos al centro, del más cercano al más lejano. */
export function rondaDeSector(grafo: Grafo, centro: Coordenada, comuna: CodigoComuna): string[] | null {
  const nodos = [...grafo.nodos.values()];
  const propios = nodos.filter((n) => n.comuna === comuna);
  const candidatos = propios.length >= NODOS_POR_RONDA ? propios : nodos;
  if (candidatos.length < 2) return null;
  return candidatos
    .map((n) => ({ id: n.id, d: distanciaM(n.coord, centro) }))
    .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1))
    .slice(0, NODOS_POR_RONDA)
    .map((n) => n.id);
}

/**
 * Sectores de la flota según el plan del turno. Devuelve la flota con `puntos` (la ronda) y
 * `sector_plan` del plan; el móvil sin cupo queda con su sector fijo y sin `sector_plan`.
 * Puro y determinista: el mismo plan da las mismas posiciones.
 */
export function posicionesIniciales(flota: readonly SectorMovil[], plan: PlanDespliegue | null, grafo: Grafo): SectorMovil[] {
  if (!plan) return [...flota];

  // 1. Carabineros entre comunas: la de su cuadrante (Plan Cuadrante) o, sin ella, el plan.
  const comunaCarabineros = new Map<string, CodigoComuna>();
  const cuposCb = cupos(plan.carabineros);
  flota
    .filter((s) => s.fuerza === "carabineros")
    .forEach((s, i) => {
      if (s.comuna_base) comunaCarabineros.set(s.unidad_id, s.comuna_base);
      else if (cuposCb.length) comunaCarabineros.set(s.unidad_id, cuposCb[i % cuposCb.length].id);
    });

  // 2. Cupos de unidad vecinal en cada comuna; sin plan, los sectores fijos de la comuna.
  const asignado = new Map<string, { id: string; zona: string; centro: Coordenada; comuna: CodigoComuna; z: ZonaSalida | null }>();
  const comunas = new Set<CodigoComuna>([...plan.comunas.map((c) => c.comuna), ...(Object.keys(SECTORES_SIN_PLAN) as CodigoComuna[])]);
  for (const comuna of comunas) {
    const p = plan.comunas.find((c) => c.comuna === comuna)?.plan;
    const lista = p
      ? cupos(p).filter((z) => z.centro).map((z) => ({ id: z.id, zona: z.zona, centro: z.centro!, comuna, z }))
      : (SECTORES_SIN_PLAN[comuna] ?? []).map((x) => ({ id: x.id, zona: x.nombre, centro: x.centro, comuna, z: null }));
    if (!lista.length) continue;
    const municipales = flota.filter((s) => s.fuerza === "seguridad_municipal" && s.comuna === comuna);
    const carabineros = flota.filter((s) => comunaCarabineros.get(s.unidad_id) === comuna);
    for (const grupo of [municipales, carabineros]) {
      grupo.forEach((s, i) => asignado.set(s.unidad_id, lista[i % lista.length]));
    }
  }

  // 3. Ronda por el sector.
  return flota.map((s) => {
    const a = asignado.get(s.unidad_id);
    const puntos = a ? rondaDeSector(grafo, a.centro, a.comuna) : null;
    if (!a || !puntos) return { ...s };
    return {
      ...s,
      puntos,
      sector: { id: a.id, nombre: a.zona, comuna: a.comuna, centro: a.centro },
      ...(a.z ? { sector_plan: { id: a.id, nombre: a.zona, comuna: a.comuna, centro: a.centro, dano_esperado: a.z.daño, fuente: plan.fuente } } : {}),
    };
  });
}

const NOTA_REPARTO =
  "Daño esperado = casos × gravedad en el período del plan. Los totales por comuna son de Carabineros; " +
  "el reparto entre unidades vecinales es un modelo (casos estimados con hogares y comercio, INE), no un registro. " +
  "El sector es la unidad vecinal del plan con el centro más cercano al origen (aproximado, sin el límite exacto).";

/**
 * El plan del turno para la vista del caso (#26, #30): su período de Ley STOP y la unidad vecinal
 * del plan más cercana al origen, con su daño esperado. Puro. `comuna` es la del origen; sin ella,
 * se busca en todas las comunas del plan. Null sin plan.
 */
export function contextoDelPlan(
  plan: PlanDespliegue | null,
  origen: { lat: number; lon: number; comuna?: CodigoComuna | null } | null,
): ContextoPlanCaso | null {
  if (!plan) return null;
  const candidatas = plan.comunas
    .filter((c) => !origen?.comuna || c.comuna === origen.comuna)
    .flatMap((c) => c.plan.zonas.flatMap((z) => (z.centro ? [{ z, centro: z.centro, comuna: c.comuna }] : [])));
  const cercana = origen
    ? candidatas
        .map((x) => ({ ...x, d: distanciaM([origen.lon, origen.lat], x.centro) }))
        .sort((a, b) => a.d - b.d || (a.z.id < b.z.id ? -1 : 1))[0]
    : undefined;
  return {
    plan_id: plan.id,
    fuente: plan.fuente,
    periodo: plan.periodo.texto,
    sector: cercana
      ? {
          id: cercana.z.id,
          nombre: cercana.z.zona,
          comuna: cercana.comuna,
          dano_esperado: Math.round(cercana.z.daño * 10) / 10,
          casos: Math.round(cercana.z.casos * 10) / 10,
          moviles_plan: cercana.z.nuestro_plan,
          distancia_m: Math.round(cercana.d),
        }
      : null,
    nota: NOTA_REPARTO,
    simulado: plan.simulada,
  };
}
