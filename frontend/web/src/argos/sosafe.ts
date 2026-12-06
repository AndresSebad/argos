// Reportes ciudadanos de SoSafe para la capa "Reportes SoSafe" de Argos. Módulo puro: lo usan
// worker.ts (lee la D1 `sosafe` del recolector) y los tests. Solo pasan tipos de seguridad, con el
// texto limpio y sin nada que identifique a quien reporta (uuid, share_url, media, likes).

import type { Nivel, ReporteSosafe } from "./tipos.ts";

export const FUENTE_SOSAFE = "SoSafe (reportes ciudadanos, no verificados)";

/** Tipos de seguridad que entran a la capa, con su nivel en la escala de Argos. */
export const TIPOS_SOSAFE: Readonly<Record<string, Nivel>> = {
  "Emergencia de Seguridad": "alta",
  "Robo a persona": "alta",
  "Robo de vehículo": "alta",
  "Robo frustrado": "media",
  Disturbios: "media",
  Accidente: "media",
  "Actividad sospechosa": "baja",
};

/** Ventana por defecto: las últimas 48 h. Nunca más de 7 días. */
export const VENTANA_SOSAFE_MS = 48 * 3_600_000;
const VENTANA_MAXIMA_MS = 7 * 24 * 3_600_000;
export const MAXIMO_REPORTES = 500;
export const MAXIMO_TEXTO = 140;

/** Fila de la tabla `reports` del recolector (backend/collectors/sosafe). */
export interface FilaSosafe {
  id: number | string;
  type_name: string | null;
  description: string | null;
  lat: number | null;
  lng: number | null;
  created_at: string | null;
}

// Orden: primero lo que contiene dígitos largos (correo, URL, RUT), después teléfonos y patentes.
const CORREO = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const URL_WEB = /\b(?:https?:\/\/|www\.)\S+/gi;
const RUT = /\b\d{1,2}(?:\.?\d{3}){2}\s?-\s?[\dkK]\b/g;
// +56 9 1234 5678, 56912345678, 9 1234 5678, 2 2345 6789, (2) 2345-6789...
const TELEFONO = /(?:\+?\s?56[\s.-]?)?(?:\(?\d\)?[\s.-]?)?\d{4}[\s.-]?\d{4}\b/g;
// Fijo de Santiago 22 345 6789 y celular dictado 9 876 543 21: con separadores obligatorios (un
// año o un número de calle no se tocan).
const TELEFONO_GRUPOS = /(?<![\w.])(?:\+?56[\s.-]?)?(?:2\d?[\s.-]\d{3}[\s.-]\d{4}|9[\s.-]\d{3}[\s.-]\d{3}[\s.-]\d{2})\b/g;
// Con rótulo (patente, PPU, placa), en mayúsculas o minúsculas y con espacio entre letras y números:
// "patente hjkl 23", "PPU: JKL12" (moto). Queda el rótulo.
const PATENTE_ROTULO = /\b(patente|ppu|placa)(\s*:?\s*)(?:[a-z]{2}[\s·.-]?[a-z]{2}[\s·.-]?\d{2}|[a-z]{3}[\s·.-]?\d{2})\b/gi;
// Sola en mayúsculas con espacio antes de los números: HJKL 23, HJ KL 23; y la de moto JKL12.
const PATENTE_SOLA = /\b(?:[A-Z]{2}[\s·.-]?[A-Z]{2}\s\d{2}|[A-Z]{3}[·.-]?\d{2})\b/g;
// Patentes chilenas: BBBB·10 (nueva) y AB·1234 (antigua), pegadas o con · - . como separador.
const PATENTE_PEGADA = /\b[a-z]{2}[·.-]?(?:[a-z]{2}[·.-]?\d{2}|\d{2}[·.-]?\d{2})\b/gi;
// Con espacios solo en mayúsculas, para no tapar frases como "de 2024".
const PATENTE_ESPACIOS = /\b[A-Z]{2}\s(?:[A-Z]{2}\s?\d{2}|\d{2}\s?\d{2})\b/g;

/**
 * Texto de un reporte apto para mostrar: sin correos, URLs, RUT, teléfonos ni patentes, en una
 * línea y con `max` caracteres como máximo. No puede detectar nombres propios: por eso la capa
 * dice que los reportes no están verificados y el texto va recortado.
 */
export function limpiarTexto(texto: string | null | undefined, max = MAXIMO_TEXTO): string {
  if (!texto) return "";
  const limpio = texto
    .replace(CORREO, "[correo]")
    .replace(URL_WEB, "[enlace]")
    .replace(RUT, "[RUT]")
    .replace(TELEFONO_GRUPOS, "[teléfono]")
    .replace(TELEFONO, "[teléfono]")
    .replace(PATENTE_ROTULO, "$1$2[patente]")
    .replace(PATENTE_SOLA, "[patente]")
    .replace(PATENTE_PEGADA, "[patente]")
    .replace(PATENTE_ESPACIOS, "[patente]")
    .replace(/\s+/g, " ")
    .trim();
  if (limpio.length <= max) return limpio;
  return `${limpio.slice(0, max - 1).trimEnd()}…`;
}

/** `created_at` del recolector ("2026-12-06 08:15:34", en UTC) o ISO → ISO. Inválida: null. */
export function fechaSosafe(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const v = valor.trim();
  const conZona = /[zZ]|[+-]\d{2}:?\d{2}$/.test(v) ? v : `${v.replace(" ", "T")}Z`;
  const ms = Date.parse(conZona);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** Formato de `created_at` en la D1, para comparar como texto. */
export function textoFechaSosafe(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/** `desde` de la URL (ms desde 1970). Sin valor o inválido: las últimas 48 h. Tope: 7 días. */
export function desdeSosafe(param: string | null, ahora: number): number {
  const n = param ? Number(param) : Number.NaN;
  const desde = Number.isFinite(n) && n > 0 ? n : ahora - VENTANA_SOSAFE_MS;
  return Math.max(desde, ahora - VENTANA_MAXIMA_MS);
}

const redondear4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Una fila de la D1 → reporte de la capa. Sin tipo de seguridad, fecha o coordenadas: null. */
export function filaAReporte(fila: FilaSosafe): ReporteSosafe | null {
  const tipo = fila.type_name?.trim() ?? "";
  const gravedad = TIPOS_SOSAFE[tipo];
  const reportado_en = fechaSosafe(fila.created_at);
  const lat = Number(fila.lat);
  const lng = Number(fila.lng);
  if (!gravedad || !reportado_en || fila.lat == null || fila.lng == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    id: `sosafe-${fila.id}`,
    tipo,
    gravedad,
    lng: redondear4(lng),
    lat: redondear4(lat),
    reportado_en,
    texto: limpiarTexto(fila.description),
    fuente: FUENTE_SOSAFE,
  };
}

/** La consulta solo pide las columnas que se publican: nunca uuid, share_url, media ni likes. */
export function consultaSosafe(): string {
  const tipos = Object.keys(TIPOS_SOSAFE).map(() => "?").join(", ");
  return (
    "SELECT id, type_name, description, lat, lng, created_at FROM reports " +
    `WHERE type_name IN (${tipos}) AND created_at >= ? AND lat IS NOT NULL AND lng IS NOT NULL ` +
    `ORDER BY created_at DESC LIMIT ${MAXIMO_REPORTES}`
  );
}

/** Lo mínimo de una D1 de Cloudflare que usa esta capa (así no depende de @cloudflare/workers-types). */
export interface BaseD1 {
  prepare(sql: string): { bind(...valores: unknown[]): { all<T>(): Promise<{ results?: T[] }> } };
}

/** Reportes desde `desde` (ms). Lanza si la D1 falla (sin tabla, caída). */
export async function consultarSosafe(db: BaseD1, desde: number): Promise<ReporteSosafe[]> {
  const { results = [] } = await db
    .prepare(consultaSosafe())
    .bind(...Object.keys(TIPOS_SOSAFE), textoFechaSosafe(desde))
    .all<FilaSosafe>();
  return results.slice(0, MAXIMO_REPORTES).map(filaAReporte).filter((r): r is ReporteSosafe => r !== null);
}

/**
 * Reportes desde `desde` (ms). Sin binding, sin tabla o con un error de la D1: lista vacía (la capa
 * es un complemento; nunca rompe el tablero).
 */
export async function leerSosafe(db: BaseD1 | undefined, desde: number): Promise<ReporteSosafe[]> {
  if (!db) return [];
  try {
    return await consultarSosafe(db, desde);
  } catch (error) {
    console.warn("sosafe: no se pudo leer la D1:", error instanceof Error ? error.message : String(error));
    return [];
  }
}
