// D1 de la ingesta: URLs ya vistas y Señales. Dueño: ingesta.
// Esquema: migrations/ingesta_0001_senales.sql.

import type { RondaIngesta, Senal } from "../contrato";

export type BaseD1 = Pick<D1Database, "prepare" | "batch">;

/** D1 acepta hasta 100 parámetros por sentencia. */
const MAX_PARAMETROS = 90;
/** Sentencias por batch. */
const MAX_BATCH = 50;

export interface FilaVista {
  clave: string;
  fuente: string;
  senal_id: string | null;
}

/** Claves que ya están en urls_vistas. */
export async function clavesVistas(db: BaseD1, claves: readonly string[]): Promise<string[]> {
  const unicas = [...new Set(claves)];
  const vistas: string[] = [];
  for (const parte of trozos(unicas, MAX_PARAMETROS)) {
    const marcas = parte.map(() => "?").join(", ");
    const r = await db
      .prepare(`SELECT clave FROM urls_vistas WHERE clave IN (${marcas})`)
      .bind(...parte)
      .all<{ clave: string }>();
    for (const fila of r.results ?? []) vistas.push(fila.clave);
  }
  return vistas;
}

/** Sentencias para guardar las Señales y marcar como vistos todos los ítems nuevos. */
export function sentenciasGuardar(
  db: BaseD1,
  senales: readonly Senal[],
  vistas: readonly FilaVista[],
  ronda: RondaIngesta,
  t: string,
): D1PreparedStatement[] {
  const insertarSenal = db.prepare(
    `INSERT OR IGNORE INTO senales (id, puerta, fuente, url, comuna, comunas_posibles, lat, lon, ocurrio_en,
       recibida_en, confianza, fuente_raiz, tipo, es_delito, gravedad, ronda, simulada, senal, creada_en)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertarVista = db.prepare(
    `INSERT OR IGNORE INTO urls_vistas (clave, fuente, ronda, senal_id, vista_en) VALUES (?, ?, ?, ?, ?)`,
  );
  return [
    ...senales.map((s) => insertarSenal.bind(...filaSenal(s, ronda, t))),
    ...vistas.map((v) => insertarVista.bind(v.clave, v.fuente, ronda, v.senal_id, t)),
  ];
}

/** Valores de una fila de `senales`, en el orden de la sentencia. Puro. */
export function filaSenal(s: Senal, ronda: RondaIngesta | null, t: string): (string | number | null)[] {
  return [
    s.id,
    s.puerta,
    s.fuente,
    s.url,
    s.comuna,
    JSON.stringify(s.comunas_posibles),
    s.lat,
    s.lon,
    s.ocurrio_en,
    s.recibida_en,
    s.confianza,
    s.fuente_raiz,
    s.clasificacion?.tipo ?? null,
    s.clasificacion?.es_delito ?? null,
    s.clasificacion?.gravedad ?? null,
    ronda,
    s.simulada ? 1 : 0,
    JSON.stringify(s),
    t,
  ];
}

/** Guarda en batches. INSERT OR IGNORE: un reintento no duplica. */
export async function guardar(
  db: BaseD1,
  senales: readonly Senal[],
  vistas: readonly FilaVista[],
  ronda: RondaIngesta,
  t: string,
): Promise<void> {
  const sentencias = sentenciasGuardar(db, senales, vistas, ronda, t);
  for (const parte of trozos(sentencias, MAX_BATCH)) await db.batch(parte);
}

export function trozos<T>(lista: readonly T[], tamano: number): T[][] {
  const salida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamano) salida.push(lista.slice(i, i + tamano));
  return salida;
}
