// Puente entre el playbook y el plan táctico (motor compartido en backend/shared/tactico, por el
// adaptador src/tactico; dueño: tactico).
// Dueño: playbook. El plan es código, no LLM: rutas probables, zona, puntos de intercepción
// y asignación con el GPS de cada central (rutasProbables + actualizar, zonaBusquedaIsocronas,
// D19 e intercepcion). Aquí solo se adapta la salida de planTactico() a lo que necesita el playbook.

import type { CentralId, Expediente, PayloadsEvento, PlanTactico, PlanTurno, Propuesta, Unidad } from "../contrato";
import { planTactico, type ClienteRutas, type HechoHistorial, type OpcionesPlan, type Supuestos } from "../tactico";
import type { TipoPlan } from "./definiciones";

export interface EntradaPlan {
  expediente: Expediente;
  /** Unidades con GPS de las centrales sumadas y de Carabineros. */
  unidades: Unidad[];
  /** Hora del cálculo (en replay, la simulada). */
  ahora: string;
  /** "huida" (rutas e intercepción) o "zona" (zona de búsqueda y sectores). */
  tipo_plan: Exclude<TipoPlan, "ninguno">;
  /** Plan de patrullaje del turno, si hay (cobertura mínima). */
  plan_turno?: PlanTurno[] | null;
  /** Cliente de rutas (clienteRutas(env)). Por defecto, fixtures: sin red. */
  cliente?: ClienteRutas;
  /** Agente de rutas (T28): ajusta la distribución sin elegir una ruta. Por defecto, ninguno. */
  ajustarRutas?: OpcionesPlan["ajustarRutas"];
  /**
   * Hechos del historial (tabla `hechos` de D1, src/historial) para el término historial de D26.
   * Sin ellos, el término vale 0 en todas las rutas (el motor lo avisa).
   */
  hechos?: HechoHistorial[];
  /** Nota del historial para citar (fuente y período). */
  nota_historial?: string | null;
}

export interface SalidaPlan {
  plan: PlanTactico;
  /** Una propuesta por unidad asignada, cada una para la central dueña. */
  propuestas: Propuesta[];
  /** Centrales que la regla D19 pide sumar (motor táctico), con su motivo. */
  centrales_a_sumar: { central: CentralId; motivo: string }[];
  /** Payload de limite.cruzado si el último avistamiento está en otra comuna. */
  limite_cruzado: PayloadsEvento["limite.cruzado"] | null;
  /** Límites del cálculo, para citar. */
  notas: string[];
  /** Pesos, umbrales, velocidades y fuente de rutas usados (D19, D20, D26). */
  supuestos: Supuestos;
}

/** Arma el plan táctico. Null si no hay datos para un plan (sin incidente ni último punto). */
export async function armarPlan(entrada: EntradaPlan): Promise<SalidaPlan | null> {
  if (!entrada.expediente.incidente) return null;
  const r = await planTactico(entrada.expediente, entrada.unidades, entrada.plan_turno ?? null, entrada.ahora, {
    cliente: entrada.cliente,
    ajustarRutas: entrada.ajustarRutas,
    hechos: entrada.hechos ?? [],
  });
  if (!r.prediccion.rutas.length && !r.zona) return null;
  // Un plan de zona (persona o teléfono) no corta rutas: sus propuestas son de búsqueda.
  const propuestas =
    entrada.tipo_plan === "zona"
      ? r.propuestas_base.map((p) =>
          p.accion === "ruta.cortar" ? { ...p, accion: "unidad.despachar" as const, rol: "cubrir" as const } : p,
        )
      : r.propuestas_base;
  return {
    plan: r.plan,
    propuestas,
    centrales_a_sumar: r.centrales_a_sumar,
    limite_cruzado: r.limite_cruzado,
    notas: entrada.nota_historial ? [...r.notas, entrada.nota_historial] : r.notas,
    supuestos: r.supuestos,
  };
}
