// Contexto del lugar para el plan táctico y la vista del caso (#26). Dueño: historial.
// Clase delgada sobre los módulos puros: lee D1 (src/historial/hechos.ts) y el plan del turno
// (src/mundo/plan.ts) y arma lo que piden el playbook y GET /api/incidentes/:id/caso.

import type { Expediente, VistaIncidente } from "../contrato";
import { comunaDe } from "../../../shared/tactico/comunas";
import { origenCaso, type ContextoCaso } from "../incidente/caso";
import { PLAN_TURNO } from "../mundo/flota";
import { contextoDelPlan, type PlanDespliegue } from "../mundo/plan";
import { origenDe, type HechoHistorial } from "../tactico";
import { aHistorial, capaPuntosCalientes, leerHechosCerca, textoPeriodo, ventana, type BaseHechos } from "./hechos";

/** Hechos del historial para planTactico (D26), con una nota para citar. Sin datos: [] y nota de 0. */
export async function historialDelPlan(
  db: BaseHechos | null | undefined,
  expediente: Expediente,
): Promise<{ hechos: HechoHistorial[]; nota: string | null }> {
  const o = expediente.incidente ? origenDe(expediente) : null;
  if (!o) return { hechos: [], nota: null };
  const [lon, lat] = o.coord;
  const filas = await leerHechosCerca(db, { lat, lon, hasta: o.hora });
  const hechos = aHistorial(filas, expediente.incidente?.tipo);
  const v = ventana({ hasta: o.hora });
  const periodo = v ? textoPeriodo(v.desde, v.hasta) : "hechos recientes";
  return {
    hechos,
    nota: `Historial (D26): ${hechos.length} hecho${hechos.length === 1 ? "" : "s"} parecido${hechos.length === 1 ? "" : "s"} con punto propio cerca del origen (${periodo}; prensa y redes, sin verificar).`,
  };
}

/** Puntos calientes y plan del turno para la vista del caso. Nunca falla: sin datos, null o vacío. */
export async function contextoDelCaso(
  db: BaseHechos | null | undefined,
  v: VistaIncidente,
  plan: PlanDespliegue | null = PLAN_TURNO,
): Promise<ContextoCaso> {
  const o = origenCaso(v);
  if (!o) return { puntos_calientes: null, contexto_plan: contextoDelPlan(plan, null) };
  const filas = await leerHechosCerca(db, { lat: o.lat, lon: o.lon, hasta: o.hora });
  return {
    puntos_calientes: capaPuntosCalientes(filas, { lat: o.lat, lon: o.lon, hasta: o.hora, tipo: v.incidente?.tipo }),
    contexto_plan: contextoDelPlan(plan, { lat: o.lat, lon: o.lon, comuna: o.comuna ?? comunaDe([o.lon, o.lat]) }),
  };
}
