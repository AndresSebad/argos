// Sectores de una comuna = sus unidades vecinales (UV) oficiales, con casos ESTIMADOS.
// Los datos de Carabineros no bajan de la comuna. Mientras no tengamos los datos por sector del municipio, los casos
// reales de la comuna (por semana y delito) se reparten entre sus UV según dónde suele ocurrir cada
// delito: en la casa (hogares del Censo 2017) o en la calle comercial (establecimientos de comercio
// y de comida del Directorio Nacional de Empresas 2017). Los totales por delito y semana son
// exactamente los de Carabineros; lo único modelado es el reparto dentro de la comuna.
// Datos públicos del INE generados con scripts/unidades-vecinales.ts.

import type { Comuna, Datos } from "./datos";
import { calcularDaño, type FilaDaño, type FilaSemanaDelito, type Zona } from "./prevencion";
import UVS from "./unidades-vecinales.json";

export interface UnidadVecinal {
  id: string;
  comuna_id: number;
  comuna: string;
  codigo: string;
  nombre: string;
  personas: number;
  hogares: number;
  establecimientos: number;
  /** Establecimientos de comercio (CIIU G) y de alojamiento y comida (CIIU I). */
  comercio: number;
  /** [lng, lat] del centro de la UV. */
  centro: [number, number];
}

export const UNIDADES_VECINALES = UVS as UnidadVecinal[];

/** Dónde ocurre típicamente cada delito: define con qué se reparte entre las UV. */
export type Base = "hogares" | "comercio" | "mixta";

export const BASE_POR_DELITO: Record<string, Base> = {
  "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR": "hogares",
  "VIOLACIONES Y DELITOS SEXUALES": "hogares",
  HURTOS: "comercio",
  "ROBOS POR SORPRESA": "comercio",
  "CONSUMO DE ALCOHOL Y DE DROGAS EN LA VÍA PÚBLICA": "comercio",
  INCIVILIDADES: "comercio",
  "OTROS DESÓRDENES PÚBLICOS": "comercio",
  "AMENAZAS Y RIÑAS": "comercio",
  RECEPTACIÓN: "comercio",
  "LEY DE DROGAS": "comercio",
  // El resto (robos con violencia, de vehículos, en lugares habitados, daños, lesiones, armas,
  // homicidios) ocurre tanto en barrios residenciales como en zonas de comercio.
};

export const REPARTO_NOTA =
  "Casos ESTIMADOS por unidad vecinal: los totales por delito y semana son los de Carabineros para la " +
  "comuna; el reparto entre unidades vecinales es un modelo, no un registro. Violencia " +
  "intrafamiliar y delitos sexuales se reparten según hogares (Censo 2017); hurtos, robos por " +
  "sorpresa, riñas, consumo en la vía pública y similares, según establecimientos de comercio y " +
  "comida (Directorio Nacional de Empresas 2017, INE); el resto, mitad y mitad. Por eso hay " +
  "decimales. Reemplazar por los datos por sector del municipio cuando estén.";

export const FUENTE_UV = {
  nombre: "Unidades vecinales: INE (Censo 2017 y Directorio Nacional de Empresas 2017)",
  url: "https://www.ine.gob.cl/herramientas/portal-de-mapas/geodatos-abiertos",
  nota: "Límites oficiales de cada unidad vecinal (los fija el municipio por decreto), con población, hogares y establecimientos.",
} as const;

export function unidadesDe(comunaId: number): UnidadVecinal[] {
  return UNIDADES_VECINALES.filter((u) => u.comuna_id === comunaId);
}

/** Comunas con unidades vecinales cargadas (nombres). */
export function comunasConUnidades(): string[] {
  return [...new Set(UNIDADES_VECINALES.map((u) => u.comuna))];
}

/** Peso de cada UV (suma 1) para un delito, según su base. */
export function pesos(uvs: UnidadVecinal[], delito: string): number[] {
  const hogares = uvs.reduce((s, u) => s + u.hogares, 0);
  const comercio = uvs.reduce((s, u) => s + u.comercio, 0);
  const h = uvs.map((u) => (hogares > 0 ? u.hogares / hogares : 1 / uvs.length));
  const c = uvs.map((u) => (comercio > 0 ? u.comercio / comercio : 1 / uvs.length));
  const base = BASE_POR_DELITO[delito] ?? "mixta";
  if (base === "hogares") return h;
  if (base === "comercio") return c;
  return h.map((x, i) => (x + c[i]) / 2);
}

/** Reparte las filas de la comuna (semana × delito) entre sus UV, en valores esperados. */
export function repartir(filas: FilaSemanaDelito[], uvs: UnidadVecinal[]): FilaSemanaDelito[][] {
  const porUV: FilaSemanaDelito[][] = uvs.map(() => []);
  const cache = new Map<string, number[]>();
  for (const f of filas) {
    if (!f.casos) continue;
    let w = cache.get(f.delito);
    if (!w) cache.set(f.delito, (w = pesos(uvs, f.delito)));
    w.forEach((p, i) => {
      if (p > 0) porUV[i].push({ semana_id: f.semana_id, delito: f.delito, casos: f.casos * p });
    });
  }
  return porUV;
}

export type ZonaUV = Zona & {
  codigo: string;
  centro: [number, number];
  personas_censo: number;
  comercio: number;
  por_delito: FilaDaño[];
};

/** Zonas (UV) de una comuna con su daño esperado estimado, listas para planDe. */
export async function zonasDeUnidadesVecinales(
  datos: Datos,
  comuna: Comuna,
  ultimas: number,
): Promise<{ zonas: ZonaUV[]; casos_comuna: number; semanas: number }> {
  const uvs = unidadesDe(comuna.id);
  if (!uvs.length) return { zonas: [], casos_comuna: 0, semanas: 0 };
  const ultima = await datos.ultimaSemana();
  const semanas = await datos.semanas();
  const desde = semanas[Math.max(0, semanas.length - ultimas)]?.id;
  const filas = await datos.desglosePorSemana(comuna.id, desde, ultima.id);
  const repartidas = repartir(filas, uvs);
  const zonas = uvs.map((u, i) => {
    const { casos, daño, por_delito } = calcularDaño(repartidas[i], ultima.id);
    return {
      id: u.id,
      nombre: `${u.nombre} (${u.comuna})`,
      codigo: u.codigo,
      centro: u.centro,
      personas_censo: u.personas,
      comercio: u.comercio,
      casos,
      daño,
      por_delito,
    };
  });
  return {
    zonas,
    casos_comuna: filas.reduce((s, f) => s + (f.casos ?? 0), 0),
    semanas: new Set(filas.map((f) => f.semana_id)).size,
  };
}
