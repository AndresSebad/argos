// Algoritmo de prevención: daño esperado por comuna y plan de despliegue.
// Gravedad: mapeo de las 21 categorías Ley STOP a 4 niveles (MVP, provisional).
// Recencia: media vida 2 semanas. Frecuencia: casos por semana.

import type { Comuna, Datos } from "./datos";

/** Mapeo provisional de las 21 categorías Ley STOP a 4 niveles (10/6/3/1). */
export const GRAVEDAD: Record<string, number> = {
  "HOMICIDIOS Y FEMICIDIOS": 10,
  "VIOLACIONES Y DELITOS SEXUALES": 10,
  "LESIONES GRAVES": 6,
  "LEY DE CONTROL DE ARMAS": 6,
  "AMENAZAS CON ARMAS": 6,
  "ROBOS CON VIOLENCIA E INTIMIDACIÓN": 6,
  "ROBOS POR SORPRESA": 6,
  "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR": 6,
  HURTOS: 3,
  "LESIONES MENOS GRAVES": 3,
  "LESIONES LEVES": 3,
  "ROBOS DE VEHÍCULOS Y SUS ACCESORIOS": 3,
  "ROBOS EN LUGARES HABITADOS Y NO HABITADOS": 3,
  "OTROS ROBOS CON FUERZA EN LAS COSAS": 3,
  RECEPTACIÓN: 3,
  "LEY DE DROGAS": 3,
  "AMENAZAS Y RIÑAS": 3,
  DAÑOS: 1,
  INCIVILIDADES: 1,
  "CONSUMO DE ALCOHOL Y DE DROGAS EN LA VÍA PÚBLICA": 1,
  "OTROS DESÓRDENES PÚBLICOS": 1,
};

// λ = ln(2) / 2 → media vida de 2 semanas
const LAMBDA = Math.LN2 / 2;

/** Peso de recencia: la semana más reciente pesa 1, la de hace 2 semanas pesa 0.5. */
export function recencia(semanasAtras: number): number {
  return Math.exp(-LAMBDA * semanasAtras);
}

export interface FilaSemanaDelito {
  semana_id: number;
  delito: string;
  casos: number;
}

export interface FilaDaño {
  delito: string;
  casos: number;
  gravedad: number;
  puntos: number;
}

export interface DañoComuna {
  comuna_id: number;
  comuna: string;
  region: string;
  semanas: number;
  casos: number;
  daño: number;
  por_delito: FilaDaño[];
}

/** Daño esperado de una comuna a partir de sus filas (casos por semana y delito). */
export function calcularDaño(
  filas: FilaSemanaDelito[],
  ultimaSemanaId: number,
): { casos: number; daño: number; por_delito: FilaDaño[] } {
  const porDelito = new Map<string, FilaDaño>();
  let casos = 0;
  let daño = 0;
  for (const f of filas) {
    const gravedad = GRAVEDAD[f.delito] ?? 1;
    const semanasAtras = ultimaSemanaId - f.semana_id;
    const puntos = f.casos * gravedad * recencia(semanasAtras);
    casos += f.casos;
    daño += puntos;
    const fila = porDelito.get(f.delito) ?? { delito: f.delito, casos: 0, gravedad, puntos: 0 };
    fila.casos += f.casos;
    fila.puntos += puntos;
    porDelito.set(f.delito, fila);
  }
  return {
    casos,
    daño,
    por_delito: [...porDelito.values()].sort((a, b) => b.puntos - a.puntos),
  };
}

/** Daño esperado de una comuna sobre las últimas N semanas. */
export async function dañoEsperado(
  datos: Datos,
  comuna: Comuna,
  ultimas: number,
): Promise<DañoComuna> {
  const ultima = await datos.ultimaSemana();
  const semanas = await datos.semanas();
  const desde = semanas[Math.max(0, semanas.length - ultimas)]?.id;
  const filas = await datos.desglosePorSemana(comuna.id, desde, ultima.id);
  const { casos, daño, por_delito } = calcularDaño(filas, ultima.id);
  return {
    comuna_id: comuna.id,
    comuna: comuna.nombre,
    region: comuna.region,
    semanas: new Set(filas.map((f) => f.semana_id)).size,
    casos,
    daño,
    por_delito,
  };
}

export interface PlanComuna extends DañoComuna {
  reparto_actual: number;
  nuestro_plan: number;
  cobertura_actual: number;
  cobertura_nuestro: number;
}

/** Reparto actual (por cantidad) vs. nuestro plan (por daño esperado). */
export function planDe(
  daños: DañoComuna[],
  personas: number,
): PlanComuna[] {
  const casosTotal = daños.reduce((s, d) => s + d.casos, 0);
  const dañoTotal = daños.reduce((s, d) => s + d.daño, 0);
  return daños.map((d) => {
    const ideal = dañoTotal > 0 ? (personas * d.daño) / dañoTotal : 0;
    const reparto = casosTotal > 0 ? Math.round((personas * d.casos) / casosTotal) : 0;
    const nuestro = dañoTotal > 0 ? Math.round((personas * d.daño) / dañoTotal) : 0;
    return {
      ...d,
      reparto_actual: reparto,
      nuestro_plan: nuestro,
      cobertura_actual: ideal > 0 ? Math.min(1, reparto / ideal) : 0,
      cobertura_nuestro: ideal > 0 ? Math.min(1, nuestro / ideal) : 0,
    };
  });
}

/** Plan de despliegue: N personas entre las comunas, comparado con el reparto actual. */
export async function planDespliegue(
  datos: Datos,
  comunas: Comuna[],
  personas: number,
  ultimas: number,
): Promise<PlanComuna[]> {
  const daños = await Promise.all(comunas.map((c) => dañoEsperado(datos, c, ultimas)));
  return planDe(daños, personas);
}
