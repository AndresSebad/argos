// Reportes ciudadanos de SoSafe (D1 `sosafe` del recolector, tabla `reports`) en el mapa en vivo.
// Mismo criterio que la capa de la web (frontend/web/src/argos/sosafe.ts): solo tipos de
// seguridad, texto limpio y recortado, nada que identifique a quien reporta (uuid, share_url y
// likes no se piden). Si cambia la limpieza allá, cambiarla acá también.
//
// Fotos: solo las que subió quien reporta y que SoSafe publica en su feed
// (report-files.sosafeapp.com). Los mapas que SoSafe genera solo (report-maps) no entran: el
// mapa es el nuestro.
//
// Diferencias con la web: acá no entran accidentes (el mapa es de delitos) y sí "Encerrona" y
// "Robo a casa", que aparecen en los datos. Solo se dibuja lo que cae en una comuna de la RM.

import { DatoNoEncontrado, normalizar } from "./datos";
import { comunaEn } from "./lugares";
import { distanciaM } from "./geo";
import type { Gravedad } from "./incidentes";

export const FUENTE_SOSAFE = {
  nombre: "SoSafe (reportes de vecinos en tiempo real)",
  detalle:
    "Reportes que publica la gente en la app SoSafe, con el punto que marca quien reporta. Suelen llegar " +
    "antes que una llamada o una denuncia; todavía no los confirma ninguna central.",
};

/** Cómo leer SoSafe: es una señal relevante, no un dato de relleno. Va en cada respuesta que lo trae. */
export const LECTURA_SOSAFE =
  "SoSafe es una fuente relevante: es lo que los vecinos ven en la calle en este momento y muchas veces " +
  "es la primera señal de un delito (lo que no llega a denuncia, la cifra negra). Úsalo para decidir dónde " +
  "mirar y a quién mandar: un reporte reciente de gravedad alta (encerrona, robo, emergencia de " +
  "seguridad) amerita proponer que Seguridad Ciudadana de esa comuna vaya a verificar. Di una vez que " +
  "falta confirmarlo, sin restarle importancia, y no lo sumes a las llamadas ni a Carabineros.";

/** "Ahora mismo" para SoSafe: los reportes de las últimas horas que todavía piden respuesta. */
export const HORAS_SOSAFE_AHORA = 3;

/** Reportes recientes agrupados por comuna, de más a menos urgente (graves, cantidad, el más nuevo). */
export function sosafePorComuna(reportes: ReporteEnMapa[]) {
  const grupos = new Map<string, ReporteEnMapa[]>();
  for (const r of reportes) {
    const lista = grupos.get(r.comuna) ?? [];
    lista.push(r);
    grupos.set(r.comuna, lista);
  }
  const graves = (l: ReporteEnMapa[]) => l.filter((r) => r.gravedad === "critica" || r.gravedad === "alta").length;
  return [...grupos.entries()]
    .map(([comuna, l]) => ({ comuna, l, graves: graves(l) }))
    .sort((a, b) => b.graves - a.graves || b.l.length - a.l.length || b.l[0].reportado_en.localeCompare(a.l[0].reportado_en))
    .map(({ comuna, l, graves }) => ({ comuna, reportes: l.length, graves, ultimo: l[0] }));
}

/** Tipos de seguridad que entran, con su nivel en la escala de Argos. */
export const TIPOS_SOSAFE: Readonly<Record<string, Gravedad>> = {
  Encerrona: "alta",
  "Emergencia de Seguridad": "alta",
  "Robo a persona": "alta",
  "Robo de vehículo": "alta",
  "Robo a casa": "media",
  "Robo frustrado": "media",
  Disturbios: "media",
  "Actividad sospechosa": "baja",
};

export const HORAS_SOSAFE = 48;
/** Lo más atrás que se puede pedir (una semana). */
export const HORAS_SOSAFE_MAX = 168;
const MAXIMO_REPORTES = 500;
const MAXIMO_TEXTO = 140;

/** Fila de `reports`: solo las columnas que se publican. */
export interface FilaSosafe {
  id: number | string;
  type_name: string | null;
  description: string | null;
  lat: number | null;
  lng: number | null;
  created_at: string | null;
  /** JSON de SoSafe: [{ url, mimeType }]. */
  media?: string | null;
}

// Orden: primero lo que contiene dígitos largos (correo, URL, RUT), después teléfonos y patentes.
const CORREO = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const URL_WEB = /\b(?:https?:\/\/|www\.)\S+/gi;
const RUT = /\b\d{1,2}(?:\.?\d{3}){2}\s?-\s?[\dkK]\b/g;
const TELEFONO = /(?:\+?\s?56[\s.-]?)?(?:\(?\d\)?[\s.-]?)?\d{4}[\s.-]?\d{4}\b/g;
const PATENTE_PEGADA = /\b[a-z]{2}[·.-]?(?:[a-z]{2}[·.-]?\d{2}|\d{2}[·.-]?\d{2})\b/gi;
const PATENTE_ESPACIOS = /\b[A-Z]{2}\s(?:[A-Z]{2}\s?\d{2}|\d{2}\s?\d{2})\b/g;

/** Sin correos, URLs, RUT, teléfonos ni patentes, en una línea y recortado. No detecta nombres. */
export function limpiarTexto(texto: string | null | undefined, max = MAXIMO_TEXTO): string {
  if (!texto) return "";
  const limpio = texto
    .replace(CORREO, "[correo]")
    .replace(URL_WEB, "[enlace]")
    .replace(RUT, "[RUT]")
    .replace(TELEFONO, "[teléfono]")
    .replace(PATENTE_PEGADA, "[patente]")
    .replace(PATENTE_ESPACIOS, "[patente]")
    .replace(/\s+/g, " ")
    .trim();
  return limpio.length <= max ? limpio : `${limpio.slice(0, max - 1).trimEnd()}…`;
}

/** `created_at` del recolector ("2026-12-06 08:15:34", UTC) o ISO → ISO. Inválida: null. */
export function fechaSosafe(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const v = valor.trim();
  const ms = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(v) ? v : `${v.replace(" ", "T")}Z`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

const redondear4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Dominio de las fotos que suben los vecinos (el panel lo permite en su CSP). */
export const DOMINIO_FOTOS_SOSAFE = "https://report-files.sosafeapp.com";
const MAXIMO_FOTOS = 3;

/** Las fotos que subió quien reporta (no los mapas que genera SoSafe), hasta 3. */
export function fotosSosafe(media: string | null | undefined): string[] {
  if (!media) return [];
  let lista: unknown;
  try {
    lista = JSON.parse(media);
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  const fotos: string[] = [];
  for (const m of lista) {
    const url = typeof m?.url === "string" ? m.url.trim() : "";
    const tipo = typeof m?.mimeType === "string" ? m.mimeType : "";
    if (!url.startsWith(`${DOMINIO_FOTOS_SOSAFE}/`) || (tipo && !tipo.startsWith("image/"))) continue;
    // Sin parámetros: solo el archivo.
    const limpia = url.split(/[?#]/)[0];
    if (/\.(jpe?g|png|webp|gif)$/i.test(limpia) && !fotos.includes(limpia)) fotos.push(limpia);
    if (fotos.length >= MAXIMO_FOTOS) break;
  }
  return fotos;
}

/** Fila → marcador (mismo formato que un incidente, `origen: "sosafe"`). Fuera de la RM o sin datos: null. */
export function reporteEnMapa(fila: FilaSosafe, cerca?: { lng: number; lat: number }) {
  const tipo = fila.type_name?.trim() ?? "";
  const gravedad = TIPOS_SOSAFE[tipo];
  const reportado_en = fechaSosafe(fila.created_at);
  const lat = Number(fila.lat);
  const lng = Number(fila.lng);
  if (!gravedad || !reportado_en || fila.lat == null || fila.lng == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const punto = { lng: redondear4(lng), lat: redondear4(lat) };
  const comuna = comunaEn(punto);
  if (!comuna) return null;
  return {
    id: `sosafe-${fila.id}`,
    origen: "sosafe" as const,
    tipo,
    gravedad,
    comuna: comuna.nombre,
    ...punto,
    reportado_en,
    reportado_por: "SoSafe (reporte de un vecino)",
    // "cerrado" cuando llegó la patrulla que se le mandó (lo marca el servidor, con `resuelto`).
    estado: "en_atencion" as "en_atencion" | "cerrado",
    resuelto: undefined as { unidad: string; central: string; en: string } | undefined,
    titulo: limpiarTexto(fila.description) || null,
    fotos: fotosSosafe(fila.media),
    ...(cerca ? { distancia_m: Math.round(distanciaM(punto, cerca)) } : {}),
  };
}
export type ReporteEnMapa = NonNullable<ReturnType<typeof reporteEnMapa>>;

/**
 * Reportes de seguridad de las últimas `horas`, del más reciente al más antiguo. Sin binding, sin
 * tabla o con error: [] (es un complemento, nunca rompe la tool).
 */
export async function leerSosafe(
  db: D1Database | undefined,
  horas: number,
  cerca?: { lng: number; lat: number },
  tipos: string[] = Object.keys(TIPOS_SOSAFE),
): Promise<ReporteEnMapa[]> {
  if (!db || !tipos.length) return [];
  const desde = new Date(Date.now() - horas * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
  try {
    const { results } = await db
      .prepare(
        "SELECT id, type_name, description, lat, lng, created_at, media FROM reports " +
          `WHERE type_name IN (${tipos.map(() => "?").join(", ")}) AND created_at >= ? ` +
          `AND lat IS NOT NULL AND lng IS NOT NULL ORDER BY created_at DESC LIMIT ${MAXIMO_REPORTES}`,
      )
      .bind(...tipos, desde)
      .all<FilaSosafe>();
    return results.map((f) => reporteEnMapa(f, cerca)).filter((r): r is ReporteEnMapa => r !== null);
  } catch (error) {
    console.warn("sosafe: no se pudo leer la D1", error);
    return [];
  }
}

/** Un reporte por id ("sosafe-123" o "123"). Si no existe o no es de seguridad: null. */
export async function leerReporteSosafe(db: D1Database | undefined, id: string, cerca?: { lng: number; lat: number }) {
  if (!db) return null;
  const n = id.trim().replace(/^sosafe-/i, "");
  if (!/^\d+$/.test(n)) return null;
  try {
    const fila = await db
      .prepare("SELECT id, type_name, description, lat, lng, created_at, media FROM reports WHERE id = ?")
      .bind(Number(n))
      .first<FilaSosafe>();
    return fila ? reporteEnMapa(fila, cerca) : null;
  } catch (error) {
    console.warn("sosafe: no se pudo leer el reporte", error);
    return null;
  }
}

/**
 * Tipos de SoSafe que nombra el texto, sin tildes ni mayúsculas: "robo" -> los cuatro robos,
 * "encerronas" -> Encerrona, "sospechoso" -> Actividad sospechosa. Si no calza ninguno, el error
 * lista los tipos.
 */
export function resolverTiposSosafe(texto: string): string[] {
  const palabras = normalizar(texto).split(/[^A-Z0-9]+/).filter((w) => w.length >= 3);
  const raiz = (w: string) => w.replace(/(ES|S)$/, "").slice(0, 6);
  const tipos = Object.keys(TIPOS_SOSAFE).filter((t) => {
    const delTipo = normalizar(t).split(/[^A-Z0-9]+/).map(raiz);
    return palabras.some((w) => delTipo.includes(raiz(w)));
  });
  if (!tipos.length) {
    throw new DatoNoEncontrado(`No reconozco el tipo "${texto}" en SoSafe. Tipos: ${Object.keys(TIPOS_SOSAFE).join(", ")}.`);
  }
  return tipos;
}

/**
 * Reportes de la comuna que nombra `texto` (nombre o parte, sin tildes). Si la parte calza con
 * varias comunas y ninguna exacta, el error lista las opciones.
 */
export function filtrarPorComuna(reportes: ReporteEnMapa[], texto: string, todas: string[]): ReporteEnMapa[] {
  const q = normalizar(texto);
  const exacta = todas.find((c) => normalizar(c) === q);
  const opciones = exacta ? [exacta] : todas.filter((c) => normalizar(c).includes(q));
  if (!opciones.length) throw new DatoNoEncontrado(`No encontré la comuna "${texto}" en la Región Metropolitana.`);
  if (opciones.length > 1) throw new DatoNoEncontrado(`"${texto}" puede ser: ${opciones.join(", ")}. Pregunta cuál.`);
  return reportes.filter((r) => normalizar(r.comuna) === normalizar(opciones[0]));
}
