// Lo que el mapa del tablero copia de los mapas del MCP (backend/mcp/ui/caso.ts e incidentes.ts):
// el estilo de cada capa propia, el GeoJSON que le falta a adaptadores.ts y los textos de rótulos,
// popups, leyenda y chip del giro. Puro (sin DOM ni Mapbox) para probarlo con node --test.
//
// Reglas: sin ids crudos a la vista (siglas «CAR 2»), horas locales con hora(), nada en 0.

import type { ExpressionSpecification } from "mapbox-gl";
import { duracion, hora, nombreCentral, nombreComuna, porcentaje, type Coleccion } from "./adaptadores.ts";
import { COLOR_CENTRAL } from "./estilo.ts";
import type { CentralId, GiroRuta, ReporteSosafe, VistaCaso } from "./tipos.ts";
import { nombreUnidad, siglaUnidad } from "./unidades.ts";

// ─── Paleta de las capas (la de lib/tema.css) ────────────────────────────────

export const PALETA = {
  rojo: "#e76a6e",
  azul: "#4c90f0",
  oro: "#f0b726",
  verde: "#32a467",
  baja: "#c8ccd4",
  borde: "#3a414b",
  gris: "#738091",
} as const;

/** Ancho de una ruta probable: la probabilidad `p` es el grosor (caso.ts del MCP). */
export const ANCHO_RUTA: ExpressionSpecification = ["+", 1.5, ["*", 10, ["get", "p"]]];
/** Casco negro bajo cada ruta: 3 px más ancho que la ruta. */
export const ANCHO_CASCO_RUTA: ExpressionSpecification = ["+", 4.5, ["*", 10, ["get", "p"]]];
/** Opacidad de las rutas no favoritas: la probabilidad también es la opacidad. */
export const OPACIDAD_RUTA: ExpressionSpecification = ["+", 0.35, ["*", 0.65, ["get", "p"]]];
/** Rutas vivas de la ciudad (una por caso): más finas que las del caso. */
export const ANCHO_RUTA_CIUDAD: ExpressionSpecification = ["+", 1.5, ["*", 6, ["get", "p"]]];
export const ANCHO_CASCO_CIUDAD: ExpressionSpecification = ["+", 4.5, ["*", 6, ["get", "p"]]];
/** Hechos de prensa: anillo más grande cuantos más hechos en el punto. */
export const RADIO_HECHO: ExpressionSpecification = ["interpolate", ["linear"], ["get", "n"], 1, 4, 5, 7];

/** El ancho de la favorita multiplicado (el giro la ensancha y vuelve a 1). */
export function anchoRutaPor(k: number): ExpressionSpecification {
  return k === 1 ? ANCHO_RUTA : ["*", k, ANCHO_RUTA];
}

/** Color de la comuna según la central municipal que la cubre (match por código CUT). */
export function colorComunaExpr(): ExpressionSpecification {
  const pares = Object.entries(COLOR_CENTRAL).flatMap(([central, color]) => {
    const m = /^municipal-(\d{5})$/.exec(central);
    return m ? [Number(m[1]), color] : [];
  });
  return ["match", ["get", "id"], ...pares, PALETA.gris];
}

// ─── GeoJSON ─────────────────────────────────────────────────────────────────

const coleccion = (features: Coleccion["features"]): Coleccion => ({ type: "FeatureCollection", features });

/**
 * Isócronas de la zona como en el MCP: cada una tenue (se apilan y el centro queda más marcado) y
 * la menor, la alcanzable ahora, con `menor: true` para pintarla más fuerte. La más grande primero.
 */
export function zonaGeoMCP(caso: Pick<VistaCaso, "zona">): Coleccion {
  const isocronas = (caso.zona?.isocronas ?? []).filter((i) => i.anillo.length >= 4);
  if (isocronas.length === 0) return coleccion([]);
  const min = Math.min(...isocronas.map((i) => i.minutos));
  return coleccion(
    [...isocronas]
      .sort((a, b) => b.minutos - a.minutos)
      .map((i) => ({
        type: "Feature",
        properties: { minutos: i.minutos, menor: i.minutos === min },
        geometry: { type: "Polygon", coordinates: [i.anillo] },
      })),
  );
}

/** Códigos de las comunas del caso: las de sus centrales municipales, la de origen y la actual. */
export function comunasCaso(caso: Pick<VistaCaso, "incidente">): number[] {
  const codigos = new Set<number>();
  for (const c of caso.incidente.centrales) {
    const m = /^municipal-(\d{5})$/.exec(c.central);
    if (m) codigos.add(Number(m[1]));
  }
  for (const c of [caso.incidente.comuna_origen, caso.incidente.comuna_actual]) if (c && /^\d{5}$/.test(c)) codigos.add(Number(c));
  return [...codigos].sort((a, b) => a - b);
}

// ─── Textos ──────────────────────────────────────────────────────────────────

/** "12:15" (hora de Santiago). Vacío sin hora válida. */
export function horaCorta(iso: string | null | undefined): string {
  const h = hora(iso);
  return h === "—" ? "" : h.slice(0, 5);
}

/** "3:10" (minutos:segundos) para rótulos cortos. */
export function reloj(segundos: number): string {
  const s = Math.max(0, Math.round(Math.abs(segundos)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Nombre corto de una central para la leyenda: «Las Condes», «Carabineros». */
export function nombreCortoCentral(central: CentralId): string {
  const m = /^municipal-(\d{5})$/.exec(central);
  return m ? nombreComuna(m[1]) : nombreCentral(central);
}

type PuntoIntercepcion = Pick<VistaCaso["puntos"][number], "ruta" | "unidad" | "eta_unidad_s" | "eta_auto_s" | "margen_s">;

/** Rótulo de una intercepción con unidad: «CAR 2 · 4:42 antes», «CAR 2 · 0:30 tarde», «CAR 2 en posición». */
export function textoIntercepcion(p: PuntoIntercepcion): string {
  const sigla = siglaUnidad(p.unidad ?? "");
  if (p.eta_unidad_s != null && p.eta_unidad_s <= 0) return `${sigla} en posición`;
  if (p.margen_s == null) return p.eta_unidad_s != null ? `${sigla} · llega en ${reloj(p.eta_unidad_s)}` : sigla;
  return `${sigla} · ${reloj(p.margen_s)} ${p.margen_s >= 0 ? "antes" : "tarde"}`;
}

/** Popup de una intercepción con unidad: título y líneas. */
export function popupIntercepcion(p: PuntoIntercepcion): { titulo: string; lineas: string[] } {
  const lineas = [`El auto llegaría en ${duracion(p.eta_auto_s)}`];
  if (p.unidad) {
    const quien = siglaUnidad(p.unidad);
    const llega = p.eta_unidad_s != null && p.eta_unidad_s <= 0 ? `${quien} ya está en posición` : `${quien} llega en ${duracion(p.eta_unidad_s)}`;
    const margen = p.margen_s == null ? "" : `: ${duracion(Math.abs(p.margen_s))} ${p.margen_s >= 0 ? "antes" : "tarde"}`;
    lineas.push(`${llega}${margen}`);
  }
  return { titulo: `Intercepción en ${p.ruta}`, lineas };
}

/** Rótulos de las rutas probables: «R1 36 %». Bajo el 5 % no se dibuja (QA r4). */
export const MINIMO_ROTULO = 0.05;
export function rutasConRotulo<T extends { probabilidad: number; polilinea: unknown[] }>(rutas: readonly T[]): T[] {
  return rutas.filter((r) => r.polilinea.length > 1 && r.probabilidad >= MINIMO_ROTULO);
}

/** Popup de una ruta probable: «R1 · 36 %» y su viaje. */
export function popupRuta(r: { id: string; probabilidad: number; duracion_s: number | null }, favorita: boolean): { titulo: string; lineas: string[] } {
  const lineas = [favorita ? "La ruta más probable ahora" : "Ruta alternativa"];
  if (r.duracion_s != null && r.duracion_s > 0) lineas.push(`${Math.max(1, Math.round(r.duracion_s / 60))} min de viaje`);
  return { titulo: `${r.id} · ${porcentaje(r.probabilidad)}`, lineas };
}

/**
 * Chip del giro: «Cambia la ruta más probable: R3 77 %» / «antes R1 · por otra llamada, 12:19».
 * Re-anclada (rutas recalculadas desde otro punto), los ids no se comparan.
 */
export function textoChipGiro(g: GiroRuta): { titulo: string; detalle: string } {
  const pct = porcentaje(g.a.probabilidad);
  const partes: string[] = [];
  if (!g.reanclada) partes.push(`antes ${g.de.id}`);
  if (g.senal) {
    const cuando = horaCorta(g.senal.hora);
    partes.push(`por ${textoCausaGiro(g.senal)}${cuando ? `, ${cuando}` : ""}`);
  }
  const titulo = g.reanclada ? `Rutas recalculadas desde lo visto: ${g.a.id} ${pct}` : `Cambia la ruta más probable: ${g.a.id} ${pct}`;
  return { titulo, detalle: partes.join(" · ") };
}

function textoCausaGiro(s: NonNullable<GiroRuta["senal"]>): string {
  const f = s.fuente.toLowerCase();
  if (["terreno", "unidad", "patrulla", "radio"].includes(f)) return "avistamiento de una patrulla";
  if (["camara", "cámara", "camaras"].includes(f)) return "una cámara";
  if (f === "x" || f === "redes") return "un post en redes";
  if (s.puerta === "llamada" || f === "llamada") return "otra llamada";
  return "una nueva señal";
}

type Senal = VistaCaso["senales"][number];

/** Quién vio el auto en una señal: «Llamada», «Patrulla», «Cámara» o «Monitoreo». */
export function origenSenal(s: Pick<Senal, "puerta" | "fuente">): string {
  const f = s.fuente.toLowerCase();
  if (["terreno", "unidad", "patrulla", "radio"].includes(f)) return "Patrulla";
  if (["camara", "cámara", "camaras"].includes(f)) return "Cámara";
  if (s.puerta === "llamada") return "Llamada";
  return "Monitoreo";
}

/**
 * El lugar que dice una señal («Kennedy con Manquehue») del texto «… en Kennedy con Manquehue. …».
 * Solo el lugar: nunca el resto del texto (puede traer datos de quien llamó).
 */
export function lugarDeSenal(texto: string): string | null {
  const m = /(?:^|\.\s*)en ([^.]{3,80})\./i.exec(texto);
  return m ? m[1].trim() : null;
}

/** Reportes de SoSafe cerca de la llamada, con la misma ventana y alcance del MCP. */
export function sosafeCerca(llamada: { lat: number; lng: number; desde: string }, reportes: readonly ReporteSosafe[]) {
  const hora = Date.parse(llamada.desde);
  const rad = (grados: number) => grados * Math.PI / 180;
  return reportes.flatMap((reporte) => {
    const t = Date.parse(reporte.reportado_en);
    if (!(t >= hora - 6 * 3_600_000 && t <= hora + 3_600_000)) return [];
    const h = Math.sin(rad(reporte.lat - llamada.lat) / 2) ** 2
      + Math.cos(rad(llamada.lat)) * Math.cos(rad(reporte.lat)) * Math.sin(rad(reporte.lng - llamada.lng) / 2) ** 2;
    const metros = 2 * 6_371_000 * Math.asin(Math.sqrt(h));
    return metros <= 500 ? [{ reporte, metros }] : [];
  }).sort((a, b) => a.metros - b.metros).slice(0, 3);
}

// ─── Patrullas ───────────────────────────────────────────────────────────────

export interface EstadoFicha {
  estado: string;
  en_plan: boolean;
  en_escena: boolean;
  mision: boolean;
}

/** Clases de la etiqueta de una patrulla: con misión, en ronda, en escena u ocupada en otra cosa. */
export function claseUnidad(u: EstadoFicha): string {
  const clases = ["etiqueta", "unidad"];
  if (u.mision) clases.push("con-destino");
  else if (u.en_escena) clases.push("en-escena");
  else if (u.estado === "disponible") clases.push("en-ronda");
  else clases.push("ocupada");
  if (!u.en_plan) clases.push("fuera-plan");
  return clases.join(" ");
}

const ESTADO_POPUP: Readonly<Record<string, string>> = {
  disponible: "En ronda",
  asignada: "Asignada",
  en_ruta: "En camino",
  ocupada: "Ocupada",
  fuera_de_servicio: "Fuera de servicio",
};

/**
 * Popup de una patrulla: «Carabineros 2» · «En camino · Carabineros» · «Llega 12:19» o
 * «En el lugar». `llega_en`: ISO de llegada (si se sabe).
 */
export function popupUnidad(u: EstadoFicha & { id: string; central: CentralId; llega_en?: string | null }): { titulo: string; lineas: string[] } {
  const estado = u.en_escena ? "En escena" : (ESTADO_POPUP[u.estado] ?? "Sin estado");
  const lineas = [`${estado} · ${nombreCentral(u.central)}`];
  if (u.en_escena) lineas.push("En el lugar");
  else if (u.mision && u.llega_en) {
    const h = horaCorta(u.llega_en);
    if (h) lineas.push(`Llega ${h}`);
  }
  if (!u.en_plan) lineas.push("Fuera del plan del caso");
  return { titulo: nombreUnidad(u.id), lineas };
}

/** ISO de `desde` más `segundos` (la llegada estimada). Null si falta algo. */
export function sumarSegundos(desde: string, segundos: number | null | undefined): string | null {
  const ms = Date.parse(desde);
  if (segundos == null || !Number.isFinite(ms) || !Number.isFinite(segundos)) return null;
  return new Date(ms + Math.max(0, segundos) * 1000).toISOString();
}

// ─── Leyenda ─────────────────────────────────────────────────────────────────

export type MuestraLeyenda = "ruta" | "visto" | "visto-verde" | "auto" | "zona" | "intercepcion" | "sin-cobertura" | "captura" | "fuerza";
export interface PiezaMapa {
  clave: string;
  muestra: MuestraLeyenda;
  texto: string;
  /** Color de la central (muestra «fuerza»). */
  color?: string;
}

/**
 * Leyenda del caso: solo lo que el mapa dibuja ahora, en una fila. Atrapado: queda lo visto (en
 * verde), la captura y las centrales. Sin «Otras rutas» ni la salida sin unidad (lo dice su popup).
 */
export function leyendaMapaCaso(
  caso: Pick<VistaCaso, "rutas" | "recorrido" | "zona" | "puntos" | "sin_cobertura" | "ultimo_avistamiento" | "incidente">,
  atrapado: boolean,
): PiezaMapa[] {
  const p: PiezaMapa[] = [];
  if (!atrapado && caso.rutas.some((r) => r.polilinea.length > 1)) p.push({ clave: "ruta", muestra: "ruta", texto: "Ruta probable" });
  if (caso.recorrido.length > 1) p.push({ clave: "visto", muestra: atrapado ? "visto-verde" : "visto", texto: atrapado ? "Recorrido visto" : "Lo visto" });
  if (!atrapado && caso.ultimo_avistamiento) p.push({ clave: "auto", muestra: "auto", texto: "Auto" });
  if (!atrapado && (caso.zona?.isocronas ?? []).some((i) => i.anillo.length >= 4)) p.push({ clave: "zona", muestra: "zona", texto: "Zona" });
  if (!atrapado && caso.puntos.some((x) => x.unidad)) p.push({ clave: "intercepcion", muestra: "intercepcion", texto: "Intercepción" });
  if (!atrapado && caso.sin_cobertura.some((s) => s.tramo.length > 1)) p.push({ clave: "sin-cobertura", muestra: "sin-cobertura", texto: "Sin cobertura" });
  if (atrapado) p.push({ clave: "captura", muestra: "captura", texto: "Captura" });
  const vistas = new Set<string>();
  for (const c of caso.incidente.centrales) {
    if (vistas.has(c.central)) continue;
    vistas.add(c.central);
    p.push({ clave: `central-${c.central}`, muestra: "fuerza", texto: nombreCortoCentral(c.central), color: COLOR_CENTRAL[c.central] ?? PALETA.gris });
  }
  return p;
}
