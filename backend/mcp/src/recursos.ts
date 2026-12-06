// Modelo de recursos: tipos de unidad, crew y asignación.
// Supuestos de MVP (no hay datos públicos exactos):
// - Camioneta: 2 personas (conductor + copiloto)
// - Motocicleta / bicicleta / trimoto: 1 persona
// - Patrulla (Carabineros): 2 personas
// - Seguridad Ciudadana: cobertura solo su comuna
// - Carabineros: cobertura toda la región

import type { PlanComuna } from "./prevencion";

export type TipoRecurso = "camioneta" | "motocicleta" | "bicicleta" | "trimoto" | "patrulla";
export type Fuerza = "seguridad-ciudadana" | "carabineros";

export interface TipoRecursoInfo {
  crew: number;
  label: string;
  cobertura: "comuna" | "region";
}

export const TIPOS_RECURSO: Record<TipoRecurso, TipoRecursoInfo> = {
  camioneta: { crew: 2, label: "Camioneta", cobertura: "comuna" },
  motocicleta: { crew: 1, label: "Motocicleta", cobertura: "comuna" },
  bicicleta: { crew: 1, label: "Bicicleta", cobertura: "comuna" },
  trimoto: { crew: 1, label: "Trimoto", cobertura: "comuna" },
  patrulla: { crew: 2, label: "Patrulla", cobertura: "region" },
};

/** Personas → unidades (redondeo hacia arriba). */
export function unidadesPorTurno(personas: number, tipo: TipoRecurso): number {
  return Math.ceil(personas / TIPOS_RECURSO[tipo].crew);
}

export interface Asignacion {
  comuna: string;
  comuna_id: number;
  tipo: TipoRecurso;
  fuerza: Fuerza;
  personas: number;
  unidades: number;
  crew: number;
  cobertura: "comuna" | "region";
}

/** Asigna unidades por comuna según el plan (personas → unidades). */
export function asignarRecursos(
  plan: PlanComuna[],
  tipo: TipoRecurso,
  fuerza: Fuerza,
): Asignacion[] {
  return plan.map((c) => ({
    comuna: c.comuna,
    comuna_id: c.comuna_id,
    tipo,
    fuerza,
    personas: c.nuestro_plan,
    unidades: unidadesPorTurno(c.nuestro_plan, tipo),
    crew: TIPOS_RECURSO[tipo].crew,
    cobertura: TIPOS_RECURSO[tipo].cobertura,
  }));
}

// ---- Sectores dentro de la comuna ----
// MVP: no hay datos de sector en Ley STOP. Los sectores son simulados con pesos
// relativos (mismo enfoque que la demo). Cuando haya datos reales, se reemplazan.

export interface SectorSimulado {
  id: string;
  nombre: string;
  peso: number;
}

export function sectoresSimulados(): SectorSimulado[] {
  return [
    { id: "norte", nombre: "Norte", peso: 0.35 },
    { id: "sur", nombre: "Sur", peso: 0.25 },
    { id: "este", nombre: "Este", peso: 0.2 },
    { id: "oeste", nombre: "Oeste", peso: 0.2 },
  ];
}

export interface AsignacionSector {
  sector: string;
  personas: number;
  unidades: number;
}

/** Reparte las personas de una comuna entre los sectores simulados. */
export function asignarSector(
  personas: number,
  tipo: TipoRecurso,
  sectores: SectorSimulado[] = sectoresSimulados(),
): AsignacionSector[] {
  const crew = TIPOS_RECURSO[tipo].crew;
  const pesoTotal = sectores.reduce((s, sec) => s + sec.peso, 0);
  const asignaciones = sectores.map((sec) => {
    const personasSector = Math.round(personas * (sec.peso / pesoTotal));
    return {
      sector: sec.nombre,
      personas: personasSector,
      unidades: Math.ceil(personasSector / crew),
    };
  });
  // Ajuste: si el redondeo no suma, corrige el sector de mayor peso
  const suma = asignaciones.reduce((s, a) => s + a.personas, 0);
  if (suma !== personas && asignaciones.length > 0) {
    const diferencia = personas - suma;
    const mayor = asignaciones.reduce((a, b) => (a.personas >= b.personas ? a : b));
    mayor.personas += diferencia;
    mayor.unidades = Math.ceil(mayor.personas / crew);
  }
  return asignaciones;
}
