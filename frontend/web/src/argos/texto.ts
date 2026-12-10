// D33: el dashboard no dice «simulado». argos-agents sí lo escribe en algunos textos (fuentes,
// límites, bitácora, avisos); aquí se quita la palabra de lo que se muestra, sin tocar los datos
// ni las claves (`simulada`, `entrega`). Misma regla que limpiarSalida del MCP
// (backend/mcp/src/salida.ts). Los avisos igual no se envían a nadie real.

import { nombreComuna, textoTipo } from "./adaptadores.ts";
import type { AlternativasPropuesta, CentralId, PropuestaCaso, VistaCaso } from "./tipos.ts";

const PALABRA = /simulad[oa]s?/i;

/** Saca la palabra de un texto sin dejarlo cojo. */
export function limpiarTexto(t: string): string {
  if (!PALABRA.test(t)) return t;
  let s = t
    // "(transcripción simulada)", "(simulada, sin autor)" → sin el paréntesis o sin la palabra.
    .replace(/\s*\(([^()]*)\)/g, (todo, dentro: string) => {
      if (!PALABRA.test(dentro)) return todo;
      const resto = dentro
        .replace(/,?\s*(?:hora\s+|escenario\s+|transcripción\s+)?simulad[oa]s?\s*,?/gi, (m) =>
          m.trim().startsWith(",") && m.trim().endsWith(",") ? ", " : " ",
        )
        .replace(/^\s*,\s*|\s*,\s*$/g, "")
        .trim();
      return resto && !/^(transcripción|hora|escenario)$/i.test(resto) ? ` (${resto})` : "";
    })
    // "Simulado. Se ejecuta…", "Simulado: el móvil…" al inicio.
    .replace(/^\s*simulad[oa]s?\s*[.:]\s*(.)/i, (_m, c: string) => c.toUpperCase());
  if (PALABRA.test(s)) {
    // Las frases que lo dicen se van enteras.
    const frases = s.split(/(?<=[.!?])\s+/);
    const quedan = frases.filter((f) => !PALABRA.test(f));
    s = quedan.length ? quedan.join(" ") : s;
  }
  if (PALABRA.test(s)) {
    // Una frase sola (un estado, un nombre): solo la palabra.
    s = s
      .replace(/\s*(?:hora\s+)?simulad[oa]s?\b\s*,?/gi, " ")
      .replace(/^\s*,\s*/, "")
      .replace(/\s+([,.;:])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  return s;
}

/** Copia de lo que llega de argos-agents con los textos limpios. Las claves y lo que no es texto quedan igual. */
export function limpiarTextos<T>(v: T): T {
  if (typeof v === "string") return limpiarTexto(v) as T;
  if (Array.isArray(v)) return v.map((x) => limpiarTextos(x)) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = limpiarTextos(x);
    return out as T;
  }
  return v;
}

// ─── Veto y cierre del caso (B1, B3) ─────────────────────────────────────────

/** Lo que argos-agents publica al terminar el caso (D2). Opcional: un argos-agents anterior no lo manda. */
export interface FinalCaso {
  resultado: "atrapado" | "escapado";
  hora: string;
  /** Cómo terminó (el intento de detención que lo logró). Puede faltar con un hack-agents anterior. */
  texto?: string;
  probabilidad?: number;
  /** Cómo terminó: corte, choque, a pie, panne (o en el escape fin_ruta, lejos, sin_rastro). */
  como?: "corte" | "choque" | "a_pie" | "panne" | "fin_ruta" | "lejos" | "sin_rastro";
  unidad: string | null;
  central: CentralId | null;
  lat: number;
  lon: number;
}

/** Reloj del caso: 142 → "T+02:22"; 3725 → "T+1:02:05". */
export function textoReloj(segundos: number): string {
  const s = Math.max(0, Math.floor(segundos));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `T+${h}:${mm}:${ss}` : `T+${mm}:${ss}`;
}

/** Fracción de la ventana de veto que queda (0 a 1), para la barra. */
export function fraccionVeto(vence_en: string | null | undefined, ahora: number, total_s: number): number {
  const fin = vence_en ? Date.parse(vence_en) : Number.NaN;
  if (!Number.isFinite(fin) || total_s <= 0) return 0;
  return Math.min(1, Math.max(0, (fin - ahora) / 1000 / total_s));
}

/** 48 → "48 s más de margen"; −72 → "1 min 12 s menos de margen"; 0 → "mismo margen". */
export function textoDiferenciaMargen(delta: number): string {
  const d = Math.round(delta);
  if (d === 0) return "mismo margen";
  const abs = Math.abs(d);
  const t = abs >= 60 ? `${Math.floor(abs / 60)} min${abs % 60 ? ` ${abs % 60} s` : ""}` : `${abs} s`;
  return `${t} ${d > 0 ? "más" : "menos"} de margen`;
}

export interface FilaAlternativa {
  unidad: string;
  punto: string;
  nombrePunto: string;
  eta_unidad_s: number;
  margen_s: number | null;
  /** Diferencia de margen contra la propuesta recalculada; null si alguna no tiene margen. */
  delta_s: number | null;
  linea_recta: boolean;
}

/**
 * Las mejores alternativas a una propuesta (como mucho `n`), sin la original: primero las que
 * tienen margen, de mayor a menor; después las otras, por llegada de la unidad.
 */
export function mejoresAlternativas(alt: AlternativasPropuesta, n = 3): FilaAlternativa[] {
  const esOriginal = (o: { unidad: string; punto: string }) => o.unidad === alt.original.unidad && o.punto === alt.original.punto;
  const orig = alt.opciones.find(esOriginal) ?? null;
  const nombre = (id: string) => alt.puntos.find((p) => p.id === id)?.nombre ?? id;
  return alt.opciones
    .filter((o) => !esOriginal(o))
    .sort((a, b) => {
      if (a.margen_s != null && b.margen_s != null) return b.margen_s - a.margen_s;
      if (a.margen_s != null) return -1;
      if (b.margen_s != null) return 1;
      return a.eta_unidad_s - b.eta_unidad_s;
    })
    .slice(0, n)
    .map((o) => ({
      unidad: o.unidad,
      punto: o.punto,
      nombrePunto: nombre(o.punto),
      eta_unidad_s: o.eta_unidad_s,
      margen_s: o.margen_s,
      delta_s: o.margen_s != null && orig?.margen_s != null ? o.margen_s - orig.margen_s : null,
      linea_recta: o.eta_fuente === "linea_recta",
    }));
}

/** Motivos de un freno con un clic (D32). El texto libre queda opcional. */
export const MOTIVOS_FRENO = ["Unidad ocupada", "Riesgo para civiles", "Va otra unidad"] as const;

export interface Cierre {
  resultado: "atrapado" | "escapado";
  /** Hora del final (D2). Null sin `final`: no se inventa. */
  hora: string | null;
  /** Segundos desde que se abrió el caso hasta el final. Null sin `final`. */
  duracion_s: number | null;
  central: CentralId | null;
  unidad: string | null;
  /** Dónde: el nombre del punto de la acción que lo resolvió, sin coordenadas. */
  punto: string | null;
  /** Rol de la acción que lo resolvió ("interceptar" = cortó la ruta). */
  rol: PropuestaCaso["rol"] | null;
  /** Cómo terminó (del final del mundo), si se sabe. */
  como: FinalCaso["como"] | null;
  centrales: number;
}

const ACCION_EVENTO: Partial<Record<NonNullable<FinalCaso["como"]>, string>> = {
  choque: "lo detuvo tras el choque",
  a_pie: "los alcanzó a pie",
  panne: "lo detuvo con el auto en panne",
  corte: "lo encerró",
};

/** Qué hizo la unidad que lo resolvió: «lo detuvo tras el choque», «cortó la ruta»… */
export function accionCierre(c: Pick<Cierre, "rol" | "como">): string {
  const evento = c.como ? ACCION_EVENTO[c.como] : undefined;
  if (evento) return evento;
  return c.rol === "interceptar" ? "cortó la ruta" : c.rol === "seguir" ? "lo alcanzó" : "lo detuvo";
}

/** Cómo escapó, en pocas palabras, o null si no se sabe. */
export function escapeCierre(c: Pick<Cierre, "como">): string | null {
  if (c.como === "choque") return "chocó y huyeron a pie";
  if (c.como === "a_pie") return "se bajaron y huyeron a pie";
  if (c.como === "panne") return "quedó en panne y huyeron a pie";
  if (c.como === "sin_rastro" || c.como === "lejos") return "se perdió el rastro";
  if (c.como === "fin_ruta") return "llegó a su destino sin ser alcanzado";
  return null;
}

type Decision = VistaCaso["decisiones"][number];
const EJECUTADA = new Set<string>(["confirmada", "cambiada"]);
const PESO_ROL: Readonly<Record<string, number>> = { interceptar: 3, cubrir: 2, seguir: 1, observar: 0 };

/**
 * Resumen del cierre para la banda. Con `final` (D2), la unidad, la central y la hora son las del
 * final. Sin él y con «atrapado», manda la unidad del plan que quedó en escena (la misma que marca
 * el mapa), aunque la central que mira no vea su propuesta. Si no hay, la acción ejecutada que más
 * pesa (cortar la ruta antes que seguir) y, a igual peso, la más nueva; sin hora ni duración.
 */
export function resumenCierre(
  caso: Pick<VistaCaso, "resultado" | "incidente" | "propuestas" | "decisiones"> & {
    final?: FinalCaso | null;
    unidades?: VistaCaso["unidades"];
  },
): Cierre | null {
  const final = caso.final ?? null;
  const resultado = final?.resultado ?? caso.resultado;
  if (!resultado) return null;
  const propuesta = (id: string): PropuestaCaso | undefined => caso.propuestas.find((p) => p.id === id);
  const unidadDe = (d: Decision) => d.cambio_a?.unidad ?? propuesta(d.propuesta_id)?.unidad ?? null;
  const peso = (d: Decision) => PESO_ROL[propuesta(d.propuesta_id)?.rol ?? ""] ?? 0;
  const ejecutadas = caso.decisiones
    .filter((d) => EJECUTADA.has(d.resultado) && unidadDe(d) && propuesta(d.propuesta_id)?.accion !== "aviso.enviar")
    .sort((a, b) => peso(b) - peso(a) || Date.parse(b.hora) - Date.parse(a.hora));
  const enEscena =
    !final && resultado === "atrapado"
      ? (caso.unidades ?? []).find((u) => u.en_plan && u.estado === "ocupada")
      : undefined;
  const d = final?.unidad
    ? ejecutadas.find((x) => unidadDe(x) === final.unidad)
    : final
      ? undefined
      : enEscena
        ? ejecutadas.find((x) => unidadDe(x) === enEscena.id)
        : ejecutadas[0];
  const p = d ? propuesta(d.propuesta_id) : undefined;
  const abierto = Date.parse(caso.incidente.abierto_en);
  const fin = final ? Date.parse(final.hora) : Number.NaN;
  return {
    resultado,
    hora: final?.hora ?? null,
    duracion_s: Number.isFinite(fin) && Number.isFinite(abierto) ? Math.max(0, Math.round((fin - abierto) / 1000)) : null,
    central: final ? (final.central ?? d?.central ?? null) : (d?.central ?? enEscena?.central ?? null),
    unidad: final ? final.unidad : d ? unidadDe(d) : (enEscena?.id ?? null),
    // Tras un choque, a pie o en panne, el punto de la misión no es donde terminó: no se nombra.
    punto: d && (!final?.como || final.como === "corte") ? (d.cambio_a?.destino.nombre ?? p?.destino.nombre ?? null) : null,
    rol: p?.rol ?? null,
    como: final?.como ?? null,
    centrales: caso.incidente.centrales.length,
  };
}

// ─── Etiquetas del caso (barra y panel) ──────────────────────────────────────

/** «Las Condes → Vitacura» si el caso cruzó de comuna; si no, una sola. Vacío sin comuna. */
export function comunasCaso(inc: { comuna_actual: string | null; comuna_origen?: string | null }): string {
  const origen = inc.comuna_origen ?? null;
  const actual = inc.comuna_actual ?? null;
  if (origen && actual && origen !== actual) return `${nombreComuna(origen)} → ${nombreComuna(actual)}`;
  const una = actual ?? origen;
  return una ? nombreComuna(una) : "";
}

/** Etiqueta del caso sin id: «Robo de vehículo · Las Condes → Vitacura». */
export function etiquetaCaso(inc: { tipo: string | null; comuna_actual: string | null; comuna_origen?: string | null }): string {
  return [textoTipo(inc.tipo), comunasCaso(inc)].filter(Boolean).join(" · ");
}

/** «2», «2 y 5», «2, 5 y 10». */
export function listaY(partes: readonly string[]): string {
  if (partes.length <= 1) return partes.join("");
  return `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

/** Cantidad con su sustantivo en singular o plural: (1, "punto", "puntos") → «1 punto». */
export function cuantos(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

/**
 * Nota bajo las rutas: «Zona alcanzable a 36 km/h: 2, 5 y 10 min · 1 punto con unidad · 2 salidas
 * sin unidad». Las partes en 0 no se escriben.
 */
export function notaZona(caso: Pick<VistaCaso, "zona" | "puntos" | "sin_cobertura">): string {
  const con = caso.puntos.filter((x) => x.unidad).length;
  const sin = caso.puntos.length - con;
  return [
    caso.zona && caso.zona.isocronas.length
      ? `Zona alcanzable a ${caso.zona.velocidad_kmh} km/h: ${listaY(caso.zona.isocronas.map((i) => String(i.minutos)))} min`
      : "",
    con ? `${cuantos(con, "punto", "puntos")} con unidad` : "",
    sin ? `${cuantos(sin, "salida", "salidas")} sin unidad` : "",
    caso.sin_cobertura.length ? `${cuantos(caso.sin_cobertura.length, "tramo", "tramos")} sin cobertura` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
