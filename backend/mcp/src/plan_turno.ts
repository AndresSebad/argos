// Plan del turno de la demo (#30): el período de Ley STOP con el que se grabó el plan.
// El plan es la salida de plan_despliegue grabada con período fijo en
// backend/agents/data/planes/las-condes-vitacura.json: la demo no cambia cuando llega la próxima
// semana de Ley STOP. Aquí solo se cita: el plan lo calcula plan_despliegue (o argos-agents).
// Todo simulado: las posiciones son de la flota simulada; los totales por comuna son reales.

/** Fuente y período del plan del turno (los mismos que el dashboard y el caso). */
export const FUENTE_PLAN_TURNO = "Carabineros de Chile (Ley STOP), semanas 47 a 48/2026" as const;

/** Período del plan del turno, para citar junto a la fuente. */
export const PERIODO_PLAN_TURNO = "semanas 47 a 48/2026" as const;

/** Texto legible: fuente y período, para citar ("Plan del turno: Carabineros de Chile (Ley STOP), semanas 47 a 48/2026"). */
export const TEXTO_PLAN_TURNO = `Plan del turno: ${FUENTE_PLAN_TURNO}` as const;
