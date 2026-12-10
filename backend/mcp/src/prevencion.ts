// Algoritmo de prevención: daño esperado por comuna y plan de despliegue.
// Gravedad: mapeo de las 21 categorías de Carabineros a 4 niveles (validado, D11).
// Recencia: media vida 2 semanas. Frecuencia: casos por semana.

import type { Comuna, Datos } from "./datos";

// Vive en backend/shared/gravedad.ts (la usa también argos-voz).
export { GRAVEDAD } from "../../shared/gravedad";
import { GRAVEDAD } from "../../shared/gravedad";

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

// ---- Plan de despliegue ----
// Modelo de cobertura (MVP, supuesto declarado): una zona con daño esperado D y p personas
// cubre D × (1 − e^(−p / escala)). Rendimientos decrecientes: la primera persona en una zona
// rinde más que la décima. `escala` = personas con las que una zona queda cubierta al 63 %.
// Default: personas / zonas (si todas recibieran lo mismo, cada una quedaría al 63 %).
// Qué optimiza el plan sigue abierto (D6, D12): este es un modelo, no la decisión final.

/** Una zona a cubrir: una comuna (Carabineros) o un sector que entrega el usuario. */
export interface Zona {
  id: string;
  nombre: string;
  casos: number;
  daño: number;
}

export interface ZonaPlan<Z extends Zona = Zona> {
  zona: Z;
  reparto_actual: number;
  nuestro_plan: number;
  /** Fracción del daño esperado de la zona que queda cubierta (0 a 1). */
  cobertura_actual: number;
  cobertura_nuestro: number;
}

export interface Plan<Z extends Zona = Zona> {
  personas: number;
  escala: number;
  zonas: ZonaPlan<Z>[];
  /** Fracción del daño esperado total cubierta por cada reparto (0 a 1). */
  cobertura_actual: number;
  cobertura_nuestro: number;
  /** Cobertura a tiempo (D6, D12). Solo si todas las zonas traen su centro (unidades vecinales). */
  a_tiempo?: CoberturaATiempo;
}

// ---- Cobertura a tiempo (D6, D12) ----
// La métrica de D6: daño esperado a `umbral_min` o menos de una unidad. Una zona queda cubierta si
// ella o una zona con al menos una unidad está a ese tiempo o menos. El tiempo entre zonas es una
// estimación (supuesto declarado): distancia en línea recta entre centros × tortuosidad de las
// calles ÷ velocidad de respuesta, más el tiempo de despacho. No mide tráfico.
//
// El plan reparte en dos pasos:
// 1. Piso: con una unidad a la vez, cubre las zonas que quedarían a más del umbral, eligiendo la
//    zona que deja a tiempo más daño todavía sin cubrir (también las de daño casi nulo: así ningún
//    sector queda pelado). Si las unidades no alcanzan, las que faltan quedan como sin cobertura.
// 2. El resto, como antes: cada unidad va donde más daño cubre (rendimientos decrecientes).

export const PARAMETROS_TIEMPO = {
  /** Minutos desde el aviso hasta que llega una unidad (D6). */
  umbral_min: 10,
  /** Minutos para despachar antes de salir. */
  despacho_min: 1,
  /** Velocidad media de una unidad que acude, km/h (calles y avenidas, en emergencia). */
  velocidad_kmh: 30,
  /** Las calles no van en línea recta: el camino real es esto × la distancia recta. */
  tortuosidad: 1.35,
} as const;

export type ParametrosTiempo = { [K in keyof typeof PARAMETROS_TIEMPO]: number };

export interface ZonaSinCobertura {
  id: string;
  nombre: string;
  /** Minutos estimados a la zona con unidad más cercana. Null si no hay ninguna. */
  minutos: number | null;
}

export interface CoberturaATiempo {
  parametros: ParametrosTiempo;
  /** Fracción del daño esperado a umbral_min o menos de una unidad, con cada reparto. */
  cobertura_actual: number;
  cobertura_nuestro: number;
  /** Zonas de nuestro plan a más de umbral_min de toda unidad (las unidades no alcanzaron). */
  sin_cobertura_nuestro: ZonaSinCobertura[];
  /** Cuántas zonas quedan fuera del umbral con el reparto actual. */
  sin_cobertura_actual: number;
}

function metrosEntre(a: readonly number[], b: readonly number[]): number {
  const coslat = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * 111_320 * coslat, (a[1] - b[1]) * 111_320);
}

/** Minutos estimados para que una unidad en el centro de `a` llegue al centro de `b`. */
export function minutosEntre(a: readonly number[], b: readonly number[], t: ParametrosTiempo = PARAMETROS_TIEMPO): number {
  if (a[0] === b[0] && a[1] === b[1]) return t.despacho_min;
  return t.despacho_min + ((metrosEntre(a, b) * t.tortuosidad) / 1000 / t.velocidad_kmh) * 60;
}

/** Matriz de minutos entre los centros de las zonas. */
export function matrizMinutos(centros: readonly (readonly number[])[], t: ParametrosTiempo = PARAMETROS_TIEMPO): number[][] {
  return centros.map((a) => centros.map((b) => minutosEntre(a, b, t)));
}

/** Para cada zona, los minutos a la zona con unidad más cercana (Infinity si no hay ninguna). */
export function minutosALaMasCercana(reparto: readonly number[], m: readonly (readonly number[])[]): number[] {
  return m.map((_, j) => Math.min(...reparto.map((p, i) => (p > 0 ? m[i][j] : Infinity))));
}

/** Paso 1 del plan: el piso. Devuelve el reparto con a lo más una unidad por zona elegida. */
export function pisoDeCobertura(daños: readonly number[], total: number, m: readonly (readonly number[])[], umbral: number): number[] {
  const p = daños.map(() => 0);
  const cubierta = daños.map(() => false);
  // Una zona sin daño igual cuenta un poco: el piso no deja sectores pelados.
  const maximo = Math.max(0, ...daños);
  const peso = daños.map((d) => Math.max(0, d) + Math.max(maximo, 1) * 1e-3);
  for (let k = 0; k < total && cubierta.some((c) => !c); k++) {
    let mejor = -1;
    let ganancia = 0;
    for (let i = 0; i < daños.length; i++) {
      if (p[i] > 0) continue;
      let g = 0;
      for (let j = 0; j < daños.length; j++) if (!cubierta[j] && m[i][j] <= umbral) g += peso[j];
      if (g > ganancia + 1e-12) {
        ganancia = g;
        mejor = i;
      }
    }
    if (mejor < 0) break;
    p[mejor] = 1;
    for (let j = 0; j < daños.length; j++) if (m[mejor][j] <= umbral) cubierta[j] = true;
  }
  return p;
}

/** Fracción cubierta de una zona con p personas. */
export function cobertura(p: number, escala: number): number {
  return escala > 0 ? 1 - Math.exp(-p / escala) : 0;
}

/** Reparte `total` en enteros proporcionales a `pesos` (resto mayor): la suma es exacta. */
export function repartoProporcional(pesos: number[], total: number): number[] {
  const suma = pesos.reduce((s, w) => s + w, 0);
  if (suma <= 0) return pesos.map(() => 0);
  const exactos = pesos.map((w) => (total * w) / suma);
  const enteros = exactos.map(Math.floor);
  let faltan = total - enteros.reduce((s, n) => s + n, 0);
  const porResto = exactos.map((x, i) => ({ i, resto: x - Math.floor(x) })).sort((a, b) => b.resto - a.resto);
  for (const { i } of porResto) {
    if (faltan-- <= 0) break;
    enteros[i] += 1;
  }
  return enteros;
}

/**
 * Asignación que maximiza el daño cubierto: cada persona va donde más cobertura agrega. `desde`:
 * un reparto de partida (el piso de cobertura a tiempo); se reparten las que faltan.
 */
export function optimizar(daños: number[], total: number, escala: number, desde?: readonly number[]): number[] {
  const p = desde ? [...desde] : daños.map(() => 0);
  if (escala <= 0 || daños.every((d) => d <= 0)) return p;
  // Con cobertura cóncava y separable, el reparto voraz de a uno es óptimo.
  for (let k = p.reduce((s, x) => s + x, 0); k < total; k++) {
    let mejor = 0;
    let ganancia = -1;
    for (let i = 0; i < daños.length; i++) {
      const g = daños[i] * (cobertura(p[i] + 1, escala) - cobertura(p[i], escala));
      if (g > ganancia) {
        ganancia = g;
        mejor = i;
      }
    }
    p[mejor] += 1;
  }
  return p;
}

/** El centro [lon, lat] de una zona, si lo trae (unidades vecinales). */
function centroDe(z: Zona): readonly number[] | null {
  const c = (z as { centro?: unknown }).centro;
  return Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === "number") ? (c as number[]) : null;
}

/**
 * Reparto actual (proporcional a los casos) vs. nuestro plan. Si todas las zonas traen su centro,
 * nuestro plan parte del piso de cobertura a tiempo (D6, D12) y reporta `a_tiempo`; si no (comunas
 * o sectores entregados sin ubicación), solo maximiza el daño cubierto.
 */
export function planDe<Z extends Zona>(zonas: Z[], personas: number, escala?: number, tiempo: ParametrosTiempo = PARAMETROS_TIEMPO): Plan<Z> {
  const e = escala ?? (zonas.length > 0 ? personas / zonas.length : 0);
  const actual = repartoProporcional(zonas.map((z) => z.casos), personas);
  const centros = zonas.map(centroDe);
  const m = zonas.length > 1 && centros.every((c) => c != null) ? matrizMinutos(centros as number[][], tiempo) : null;
  const piso = m ? pisoDeCobertura(zonas.map((z) => z.daño), personas, m, tiempo.umbral_min) : undefined;
  const nuestro = optimizar(zonas.map((z) => z.daño), personas, e, piso);
  const dañoTotal = zonas.reduce((s, z) => s + z.daño, 0);
  const cubierto = (reparto: number[]) =>
    dañoTotal > 0 ? zonas.reduce((s, z, i) => s + z.daño * cobertura(reparto[i], e), 0) / dañoTotal : 0;
  return {
    personas,
    escala: e,
    zonas: zonas.map((zona, i) => ({
      zona,
      reparto_actual: actual[i],
      nuestro_plan: nuestro[i],
      cobertura_actual: cobertura(actual[i], e),
      cobertura_nuestro: cobertura(nuestro[i], e),
    })),
    cobertura_actual: cubierto(actual),
    cobertura_nuestro: cubierto(nuestro),
    ...(m ? { a_tiempo: coberturaATiempo(zonas, actual, nuestro, m, tiempo) } : {}),
  };
}

function coberturaATiempo(zonas: Zona[], actual: number[], nuestro: number[], m: number[][], t: ParametrosTiempo): CoberturaATiempo {
  const dañoTotal = zonas.reduce((s, z) => s + z.daño, 0);
  const minA = minutosALaMasCercana(actual, m);
  const minN = minutosALaMasCercana(nuestro, m);
  const aTiempo = (min: number[]) =>
    dañoTotal > 0 ? zonas.reduce((s, z, j) => s + (min[j] <= t.umbral_min ? z.daño : 0), 0) / dañoTotal : 0;
  return {
    parametros: t,
    cobertura_actual: aTiempo(minA),
    cobertura_nuestro: aTiempo(minN),
    sin_cobertura_nuestro: zonas
      .map((z, j) => ({ id: z.id, nombre: z.nombre, minutos: Number.isFinite(minN[j]) ? Math.round(minN[j] * 10) / 10 : null }))
      .filter((_, j) => !(minN[j] <= t.umbral_min)),
    sin_cobertura_actual: minA.filter((x) => !(x <= t.umbral_min)).length,
  };
}

/** Comunas con su daño esperado (Carabineros), listas para planDe. */
export async function zonasDeComunas(
  datos: Datos,
  comunas: Comuna[],
  ultimas: number,
): Promise<(Zona & DañoComuna)[]> {
  const daños = await Promise.all(comunas.map((c) => dañoEsperado(datos, c, ultimas)));
  return daños.map((d) => ({ ...d, id: String(d.comuna_id), nombre: d.comuna }));
}

export interface SectorEntrada {
  nombre: string;
  delitos: { delito: string; casos: number }[];
}

/** Sectores que entrega el usuario (casos por delito): daño = casos × gravedad, sin recencia. */
export function zonasDeSectores(sectores: SectorEntrada[]): (Zona & { por_delito: FilaDaño[] })[] {
  return sectores.map((s, i) => {
    const por_delito = s.delitos.map((d) => {
      const gravedad = GRAVEDAD[d.delito] ?? 1;
      return { delito: d.delito, casos: d.casos, gravedad, puntos: d.casos * gravedad };
    });
    return {
      id: `sector-${i + 1}`,
      nombre: s.nombre,
      casos: por_delito.reduce((t, f) => t + f.casos, 0),
      daño: por_delito.reduce((t, f) => t + f.puntos, 0),
      por_delito: por_delito.sort((a, b) => b.puntos - a.puntos),
    };
  });
}
