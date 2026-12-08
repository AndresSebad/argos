// Escritura en la D1 `sosafe`: reportes (esquema compartido con el MCP y la web, sin cambiar
// columnas) y las tablas propias del Worker (`ingest_*`, que nadie más lee).
//
// D1 limita los binds por sentencia (y corta con SQLITE_TOOBIG si se pasa): una fila por
// sentencia y lotes de cinco.

import type { Reporte } from "./api";
import type { Celda } from "./grilla";

// D1 corta con "too many SQL variables" pasado cierto número de binds por lote: una fila por
// sentencia (15 columnas) y 5 sentencias por batch (75 variables), con margen.
export const FILAS_POR_SENTENCIA = 25;
export const SENTENCIAS_POR_BATCH = 5;

export const COLUMNAS = [
  "id",
  "uuid",
  "type_id",
  "type_name",
  "description",
  "lat",
  "lng",
  "lugar",
  "created_at",
  "share_url",
  "likes",
  "comments",
  "media",
  "filter_code",
  "scraped_at",
] as const;

export interface Fila {
  id: number;
  uuid: string | null;
  type_id: number | null;
  type_name: string | null;
  description: string | null;
  lat: number | null;
  lng: number | null;
  lugar: string | null;
  created_at: string | null;
  share_url: string | null;
  likes: number | null;
  comments: number | null;
  media: string;
  filter_code: string;
  scraped_at: string;
}

/** `createdAt` de la API ("2026-12-06 08:15:34") o ISO → "YYYY-MM-DD HH:MM:SS" UTC. */
export function fechaUtc(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const limpio = valor.trim();
  const ms = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(limpio) ? limpio : `${limpio.replace(" ", "T")}Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

export function filaDe(r: Reporte, tipos: Map<number, string>, ahora = new Date()): Fila {
  const loc = r.location ?? {};
  return {
    id: r.id,
    uuid: r.uuid ?? null,
    type_id: typeof r.typeId === "number" ? r.typeId : null,
    type_name: tipos.get(r.typeId ?? -1) ?? null,
    description: (r.description ?? "").slice(0, 2000) || null,
    lat: Number.isFinite(Number(loc.latitude)) ? Number(loc.latitude) : null,
    lng: Number.isFinite(Number(loc.longitude)) ? Number(loc.longitude) : null,
    lugar: loc.description ?? null,
    created_at: fechaUtc(r.createdAt),
    share_url: r.shareUrl ?? null,
    likes: typeof r.likesCount === "number" ? r.likesCount : null,
    comments: typeof r.commentsCount === "number" ? r.commentsCount : null,
    media: JSON.stringify(r.filesMedia ?? []),
    filter_code: "all-reports",
    scraped_at: ahora.toISOString(),
  };
}

const trozos = <T,>(lista: readonly T[], tam: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += tam) out.push(lista.slice(i, i + tam) as T[]);
  return out;
};

/** De los ids recibidos, cuáles ya están: solo se escriben los nuevos. */
export async function idsConocidos(db: D1Database, ids: readonly number[]): Promise<Set<number>> {
  const conocidos = new Set<number>();
  for (const grupo of trozos([...new Set(ids)], FILAS_POR_SENTENCIA)) {
    const marcas = grupo.map(() => "?").join(", ");
    const { results } = await db
      .prepare(`SELECT id FROM reports WHERE id IN (${marcas})`)
      .bind(...grupo)
      .all<{ id: number }>();
    for (const fila of results) conocidos.add(fila.id);
  }
  return conocidos;
}

export async function insertar(db: D1Database, filas: readonly Fila[]): Promise<{ intentos: number; entraron: number }> {
  let entraron = 0;
  const huecos = COLUMNAS.map(() => "?").join(", ");
  const sentencias: D1PreparedStatement[] = filas.map((f) =>
    db.prepare(`INSERT OR IGNORE INTO reports (${COLUMNAS.join(", ")}) VALUES (${huecos})`).bind(...COLUMNAS.map((c) => f[c])),
  );
  for (const lote of trozos(sentencias, SENTENCIAS_POR_BATCH)) {
    const resultados = await db.batch<{ meta?: { changes?: number } }>(lote);
    for (const r of resultados) entraron += r?.meta?.changes ?? 0;
  }
  return { intentos: filas.length, entraron };
}

/** Nombre de tipo tal como lo espera `argos-mcp` (en español, del catálogo). */
export async function guardarTipos(db: D1Database, tipos: Map<number, string>): Promise<void> {
  if (!tipos.size) return;
  const sentencias: D1PreparedStatement[] = [];
  for (const [id, nombre] of tipos) {
    sentencias.push(db.prepare("INSERT OR IGNORE INTO report_types (id, name) VALUES (?, ?)").bind(id, nombre));
    // Los reportes ya escritos sin nombre (el catálogo no llegó a tiempo) se completan acá:
    // son insert-only y el dedup no los vuelve a tocar.
    sentencias.push(db.prepare("UPDATE reports SET type_name = ? WHERE type_id = ? AND type_name IS NULL").bind(nombre, id));
  }
  for (const lote of trozos(sentencias, SENTENCIAS_POR_BATCH)) await db.batch(lote);
}

// --- Estado del Worker (clave/valor) y lease ---

export async function leerEstado(db: D1Database, clave: string): Promise<string | null> {
  const fila = await db.prepare("SELECT valor FROM ingest_estado WHERE clave = ?").bind(clave).first<{ valor: string }>();
  return fila?.valor ?? null;
}

export async function ponerEstado(db: D1Database, clave: string, valor: string): Promise<void> {
  await db.prepare("INSERT OR REPLACE INTO ingest_estado (clave, valor) VALUES (?, ?)").bind(clave, valor).run();
}

/**
 * Toma el lease si venció. El valor es `dueno|hasta`, así solo lo suelta quien lo tomó: una
 * corrida lenta no le borra el lease a la que empezó después.
 */
export async function tomarLease(db: D1Database, ahora: number, ms: number, dueno: string): Promise<boolean> {
  await db.prepare("INSERT OR IGNORE INTO ingest_estado (clave, valor) VALUES ('lease', '|0')").run();
  const r = await db
    .prepare(
      "UPDATE ingest_estado SET valor = ? WHERE clave = 'lease' " +
        "AND CAST(substr(valor, instr(valor, '|') + 1) AS INTEGER) < ?",
    )
    .bind(`${dueno}|${ahora + ms}`, String(ahora))
    .run();
  return (r.meta?.changes ?? 0) === 1;
}

/** Suelta el lease solo si sigue siendo de este dueño. */
export async function liberarLease(db: D1Database, dueno: string, ahora = Date.now()): Promise<void> {
  await db
    .prepare("UPDATE ingest_estado SET valor = ? WHERE clave = 'lease' AND valor LIKE ?")
    .bind(`${dueno}|${ahora}`, `${dueno}|%`)
    .run();
}

/** Consumo del día, para el tope. */
export async function consumoHoy(db: D1Database, fecha: string): Promise<number> {
  return Number((await leerEstado(db, `consumo:${fecha}`)) ?? 0);
}

export const sumarConsumo = (db: D1Database, fecha: string, n: number) =>
  db
    .prepare(
      "INSERT INTO ingest_estado (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = CAST(valor AS INTEGER) + ?",
    )
    .bind(`consumo:${fecha}`, String(n), n)
    .run();

// --- Celdas ---

interface FilaCelda {
  id: string;
  x: number;
  y: number;
  depth: number;
  lat: number;
  lng: number;
  r: number;
  due: number;
  ultima_ok: number;
  sat: number;
  en_suelo: number;
  hits: number;
}

const aCelda = (f: FilaCelda): Celda => ({
  id: f.id,
  x: f.x,
  y: f.y,
  depth: f.depth,
  lat: f.lat,
  lng: f.lng,
  r: f.r,
  due: f.due,
  ultimaOk: f.ultima_ok,
  sat: f.sat,
  enSuelo: f.en_suelo,
  hits: f.hits,
});

/** Celdas vencidas, las más atrasadas primero: nadie se queda sin turno. */
export async function debidas(db: D1Database, ahora: number, limite: number): Promise<Celda[]> {
  const { results } = await db
    .prepare("SELECT * FROM ingest_celdas WHERE due <= ? ORDER BY due ASC LIMIT ?")
    .bind(ahora, limite)
    .all<FilaCelda>();
  return results.map(aCelda);
}

/** Solo mueve el turno, sin reescribir la fila: no pisa lo que guardó otra corrida. */
export async function moverDue(db: D1Database, id: string, hasta: number): Promise<void> {
  await db.prepare("UPDATE ingest_celdas SET due = MAX(due, ?) WHERE id = ?").bind(hasta, id).run();
}

export async function guardarCelda(db: D1Database, c: Celda): Promise<void> {
  await db
    .prepare(
      "INSERT OR REPLACE INTO ingest_celdas (id, x, y, depth, lat, lng, r, due, ultima_ok, sat, en_suelo, hits) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(c.id, c.x, c.y, c.depth, c.lat, c.lng, c.r, c.due, c.ultimaOk, c.sat, c.enSuelo, c.hits)
    .run();
}

export async function guardarCeldas(db: D1Database, celdas: readonly Celda[]): Promise<number> {
  let entraron = 0;
  for (const lote of trozos(celdas, SENTENCIAS_POR_BATCH)) {
    await db.batch(
      lote.map((c) =>
        db
          .prepare(
            "INSERT OR IGNORE INTO ingest_celdas (id, x, y, depth, lat, lng, r, due, ultima_ok, sat, en_suelo, hits) " +
              "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .bind(c.id, c.x, c.y, c.depth, c.lat, c.lng, c.r, c.due, c.ultimaOk, c.sat, c.enSuelo, c.hits),
      ),
    ).then((resultados) => {
      for (const r of resultados) entraron += (r as { meta?: { changes?: number } })?.meta?.changes ?? 0;
    });
  }
  return entraron;
}

/** Cuántas de esas celdas ya existen (para saber si un padre quedó cubierto por sus hijas). */
export async function contarPorIds(db: D1Database, ids: readonly string[]): Promise<number> {
  let n = 0;
  for (const grupo of trozos(ids, FILAS_POR_SENTENCIA)) {
    const marcas = grupo.map(() => "?").join(", ");
    const fila = await db.prepare(`SELECT COUNT(*) AS n FROM ingest_celdas WHERE id IN (${marcas})`).bind(...grupo).first<{ n: number }>();
    n += fila?.n ?? 0;
  }
  return n;
}

export async function contarCeldas(db: D1Database): Promise<number> {
  const fila = await db.prepare("SELECT COUNT(*) AS n FROM ingest_celdas").first<{ n: number }>();
  return fila?.n ?? 0;
}

export async function todasLasCeldas(db: D1Database): Promise<Celda[]> {
  const { results } = await db.prepare("SELECT * FROM ingest_celdas").all<FilaCelda>();
  return results.map(aCelda);
}

export async function registrarCorrida(db: D1Database, celdas: number, nuevas: number, ms: number): Promise<void> {
  await db
    .prepare("INSERT INTO ingest_runs (celdas, nuevas, ms, at) VALUES (?, ?, ?, ?)")
    .bind(celdas, nuevas, ms, new Date().toISOString())
    .run();
}

/** Borra corridas y consumos viejos: si no, son 1.440 filas y una clave por día. */
export async function purgar(db: D1Database, dias: number): Promise<void> {
  const corte = new Date(Date.now() - dias * 24 * 3_600_000).toISOString();
  const clave = `consumo:${corte.slice(0, 10)}`;
  await db.batch([
    db.prepare("DELETE FROM ingest_runs WHERE at < ?").bind(corte),
    db.prepare("DELETE FROM ingest_estado WHERE clave LIKE 'consumo:%' AND clave < ?").bind(clave),
  ]);
}

export interface Frescura {
  ultimo_reporte: string | null;
  ultimo_scrapeo: string | null;
  ultimas_24h: number;
  ultimas_2h: number;
  por_tipo_24h: { tipo: string | null; n: number }[];
}

/** Letra chica de la operación: si el scrapeo está vivo y qué está entrando. */
/** Cuándo corrió el cron y cuándo respondió bien la API: las dos son O(1), sin escanear `reports`. */
export async function salud(db: D1Database): Promise<{ ultimo_cron: string | null; ultimo_ok: string | null }> {
  return { ultimo_cron: await leerEstado(db, "ultimo_cron"), ultimo_ok: await leerEstado(db, "ultimo_ok") };
}

/** Marca que la API respondió: la frescura no se mide por filas nuevas (una noche quieta no es una caída). */
export const marcarOk = (db: D1Database, ahora = Date.now()) => ponerEstado(db, "ultimo_ok", new Date(ahora).toISOString());

export async function frescura(db: D1Database): Promise<Frescura> {
  const desde = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const desde2 = new Date(Date.now() - 2 * 3_600_000).toISOString();
  // `datetime()` y no comparación de texto: hay filas viejas con `T` de otro scraper y "T" > " ".
  const uno = await db
    .prepare(
      "SELECT MAX(created_at) AS ultimo_reporte, MAX(datetime(scraped_at)) AS ultimo_scrapeo, " +
        "SUM(CASE WHEN datetime(scraped_at) >= datetime(?) THEN 1 ELSE 0 END) AS ultimas_24h, " +
        "SUM(CASE WHEN datetime(scraped_at) >= datetime(?) THEN 1 ELSE 0 END) AS ultimas_2h FROM reports",
    )
    .bind(desde, desde2)
    .first<{ ultimo_reporte: string | null; ultimo_scrapeo: string | null; ultimas_24h: number; ultimas_2h: number }>();
  const { results } = await db
    .prepare("SELECT type_name AS tipo, COUNT(*) AS n FROM reports WHERE datetime(scraped_at) >= datetime(?) GROUP BY type_name ORDER BY n DESC LIMIT 12")
    .bind(desde)
    .all<{ tipo: string | null; n: number }>();
  return {
    ultimo_reporte: uno?.ultimo_reporte ?? null,
    ultimo_scrapeo: uno?.ultimo_scrapeo ?? null,
    ultimas_24h: uno?.ultimas_24h ?? 0,
    ultimas_2h: uno?.ultimas_2h ?? 0,
    por_tipo_24h: results,
  };
}
