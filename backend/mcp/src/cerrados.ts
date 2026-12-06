// Casos cerrados como término aparte del plan de despliegue (#31, T17).
//
// Cuando una persona cierra un caso en hack-agents y dice que está corroborado, el caso queda en
// la tabla `hechos_cerrados` (D1 compartida, D28). Aquí se leen y se suman al daño esperado de la
// zona como un término APARTE: nunca se suman a las cifras de Carabineros (Ley STOP). El plan
// declara el término, su peso y qué cambió respecto del plan sin casos cerrados.

import { recencia, type Plan, type Zona } from "./prevencion";

/** Cómo se cita el término. Los casos de la demo son simulados. */
export const FUENTE_CASOS_CERRADOS = {
  nombre: "Caso cerrado en la sala común (simulado)",
  tabla: "hechos_cerrados (hack-agents)",
  nota:
    "Casos que una persona cerró en la sala común y marcó como corroborados. Se suman como un " +
    "término aparte del daño esperado: no cambian las cifras de Carabineros (Ley STOP). Los de la " +
    "demo son simulados.",
} as const;

/**
 * Gravedad del incidente (1 a 5, hack-agents) a la escala de puntos de D11 (10/6/3/1), para que
 * un caso cerrado pese como un caso de Carabineros de la misma gravedad.
 */
export const PUNTOS_POR_GRAVEDAD: Record<number, number> = { 5: 10, 4: 6, 3: 3, 2: 1, 1: 1 };
/** Sin gravedad: se toma como gravedad 3 (supuesto declarado). */
export const PUNTOS_SIN_GRAVEDAD = 3;

/**
 * Peso por defecto: un caso cerrado pesa lo mismo que un caso de Carabineros de la misma gravedad
 * esta semana. Configurable con `peso_casos_cerrados` (0 lo apaga).
 */
export const PESO_CASOS_CERRADOS = 1;

/** Fila de hechos_cerrados que usa el plan. */
export interface CasoCerrado {
  id: string;
  tipo: string;
  gravedad: number | null;
  comuna: string;
  lat: number | null;
  lon: number | null;
  ocurrio_en: string;
  simulada: boolean;
}

/** Un caso cerrado dentro de una zona, con lo que aportó. */
export interface CasoEnZona {
  id: string;
  tipo: string;
  gravedad: number | null;
  puntos: number;
  simulado: boolean;
}

/** Zona con el término de casos cerrados. `daño` es el total que usa el optimizador. */
export type ZonaConCerrados<Z extends Zona> = Z & {
  /** Daño esperado de Carabineros, sin tocar. */
  daño_carabineros: number;
  daño_casos_cerrados: number;
  casos_cerrados: CasoEnZona[];
};

/** Datos de una zona para ubicar un caso: comuna (código INE) y, si tiene, su centro [lng, lat]. */
export interface UbicacionZona {
  comuna: string;
  centro?: [number, number];
}

const SQL_LEER = `SELECT id, tipo, gravedad, comuna, lat, lon, ocurrio_en, simulada
  FROM hechos_cerrados WHERE comuna IN (SELECT value FROM json_each(?)) ORDER BY ocurrio_en`;

/**
 * Casos cerrados de esas comunas. Si la tabla no existe todavía (nadie cerró un caso), devuelve
 * una lista vacía: el plan sigue igual.
 */
export async function leerCasosCerrados(db: D1Database, comunas: string[]): Promise<CasoCerrado[]> {
  if (!comunas.length) return [];
  try {
    const { results } = await db
      .prepare(SQL_LEER)
      .bind(JSON.stringify(comunas))
      .all<Omit<CasoCerrado, "simulada"> & { simulada: number }>();
    return results.map((r) => ({ ...r, comuna: String(r.comuna), simulada: r.simulada === 1 }));
  } catch (error) {
    if (/no such table/i.test(String(error))) return [];
    throw error;
  }
}

/** Puntos de un caso: gravedad (D11) × recencia (media vida de 2 semanas) × peso. */
export function puntosCaso(caso: CasoCerrado, ahora: Date, peso: number): number {
  const base = caso.gravedad != null ? (PUNTOS_POR_GRAVEDAD[caso.gravedad] ?? PUNTOS_SIN_GRAVEDAD) : PUNTOS_SIN_GRAVEDAD;
  const ms = ahora.getTime() - Date.parse(caso.ocurrio_en);
  const semanas = Number.isFinite(ms) ? Math.max(0, ms / (7 * 24 * 3600 * 1000)) : 0;
  return base * recencia(semanas) * peso;
}

function distancia2(a: [number, number], lon: number, lat: number): number {
  const dx = (a[0] - lon) * Math.cos((lat * Math.PI) / 180);
  const dy = a[1] - lat;
  return dx * dx + dy * dy;
}

/**
 * Índice de la zona de un caso: la de su comuna; si hay varias zonas en la comuna (unidades
 * vecinales), la de centro más cercano al punto del caso. Null si no cae en ninguna.
 */
export function zonaDelCaso(caso: CasoCerrado, ubicaciones: UbicacionZona[]): number | null {
  const candidatas = ubicaciones.map((u, i) => ({ u, i })).filter(({ u }) => u.comuna === caso.comuna);
  if (!candidatas.length) return null;
  if (candidatas.length === 1) return candidatas[0].i;
  if (caso.lat == null || caso.lon == null) return null;
  const conCentro = candidatas.filter(({ u }) => u.centro);
  if (!conCentro.length) return null;
  let mejor = conCentro[0];
  for (const c of conCentro) {
    if (distancia2(c.u.centro!, caso.lon, caso.lat) < distancia2(mejor.u.centro!, caso.lon, caso.lat)) mejor = c;
  }
  return mejor.i;
}

/** Suma los casos cerrados a cada zona como término aparte. Los casos sin zona se informan. */
export function aplicarCasosCerrados<Z extends Zona>(
  zonas: Z[],
  ubicaciones: UbicacionZona[],
  casos: CasoCerrado[],
  opciones: { peso: number; ahora: Date },
): { zonas: ZonaConCerrados<Z>[]; sin_zona: string[] } {
  const extra = zonas.map(() => 0);
  const porZona = zonas.map((): CasoEnZona[] => []);
  const sin_zona: string[] = [];
  for (const caso of casos) {
    const i = zonaDelCaso(caso, ubicaciones);
    if (i == null) {
      sin_zona.push(caso.id);
      continue;
    }
    const puntos = puntosCaso(caso, opciones.ahora, opciones.peso);
    extra[i] += puntos;
    porZona[i].push({ id: caso.id, tipo: caso.tipo, gravedad: caso.gravedad, puntos, simulado: caso.simulada });
  }
  return {
    zonas: zonas.map((z, i) => ({
      ...z,
      daño: z.daño + extra[i],
      daño_carabineros: z.daño,
      daño_casos_cerrados: extra[i],
      casos_cerrados: porZona[i],
    })),
    sin_zona,
  };
}

/** Puesto de cada zona por daño esperado (1 = la de más daño). */
function puestos(daños: number[]): number[] {
  const orden = daños.map((d, i) => ({ d, i })).sort((a, b) => b.d - a.d || a.i - b.i);
  const p = daños.map(() => 0);
  orden.forEach(({ i }, k) => (p[i] = k + 1));
  return p;
}

export interface CambioZona {
  zona: string;
  id: string;
  puesto_antes: number;
  puesto_ahora: number;
  /** Personas (o unidades, en plan_recursos) de nuestro plan. */
  personas_antes: number;
  personas_ahora: number;
  motivo: string;
}

/**
 * Qué cambió por zona entre el plan sin casos cerrados (`antes`) y con ellos (`ahora`): puesto
 * por daño esperado y personas de nuestro plan. Solo las zonas que cambiaron, con el motivo.
 */
export function cambiosDelPlan<Z extends Zona>(
  antes: Plan<Z>,
  ahora: Plan<ZonaConCerrados<Z>>,
  medida = "personas",
): CambioZona[] {
  const pa = puestos(antes.zonas.map((z) => z.zona.daño));
  const pn = puestos(ahora.zonas.map((z) => z.zona.daño));
  const cambios: CambioZona[] = [];
  ahora.zonas.forEach((z, i) => {
    const a = antes.zonas[i];
    const casos = z.zona.casos_cerrados;
    if (pa[i] === pn[i] && a.nuestro_plan === z.nuestro_plan && !casos.length) return;
    const partes: string[] = [];
    if (pn[i] < pa[i]) partes.push(`sube del puesto ${pa[i]} al ${pn[i]}`);
    else if (pn[i] > pa[i]) partes.push(`baja del puesto ${pa[i]} al ${pn[i]}`);
    else partes.push(`sigue en el puesto ${pn[i]}`);
    if (z.nuestro_plan !== a.nuestro_plan) partes.push(`pasa de ${a.nuestro_plan} a ${z.nuestro_plan} ${medida}`);
    const porque = casos.length
      ? `por ${casos.length === 1 ? "un caso cerrado" : `${casos.length} casos cerrados`} (${casos
          .map((c) => `${c.tipo}${c.gravedad != null ? `, gravedad ${c.gravedad}` : ""}`)
          .join("; ")})`
      : "porque otras zonas subieron por casos cerrados";
    cambios.push({
      zona: z.zona.nombre,
      id: z.zona.id,
      puesto_antes: pa[i],
      puesto_ahora: pn[i],
      personas_antes: a.nuestro_plan,
      personas_ahora: z.nuestro_plan,
      motivo: `${z.zona.nombre}: ${partes.join(" y ")} ${porque}.`,
    });
  });
  return cambios.sort((x, y) => x.puesto_ahora - y.puesto_ahora);
}
