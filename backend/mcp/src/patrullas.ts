// Patrullas del mundo vivo (D22, D27): posición, estado y central de cada unidad a la hora
// actual. Es simulado (no tenemos el GPS de las fuerzas) y siempre se marca así. Reusa el
// cliente de argos-agents: la posición se calcula en el Durable Object (función pura del tiempo).
//
// No se importa de backend/agents: cada Worker compila solo (ver agentes_cliente.ts).

import type { ClienteAgentes, CentralId, Unidad } from "./agentes_cliente";
import { distanciaM } from "./geo";

/** Centrales del mundo vivo: las municipalidades de D23 + Carabineros. */
export const CENTRALES_MUNDO: readonly CentralId[] = [
  "municipal-13114", // Las Condes
  "municipal-13132", // Vitacura
  "municipal-13115", // Lo Barnechea
  "municipal-13123", // Providencia
  "carabineros",
];

/** Texto legible del estado de una unidad (del contrato de argos-agents). */
export function estadoTexto(estado: string): string {
  switch (estado) {
    case "disponible":
      return "en ronda";
    case "en_ruta":
      return "asignada, en ruta";
    case "ocupada":
      return "asignada, en atención";
    default:
      return estado;
  }
}

/** ¿La unidad está con una misión (no en ronda)? */
export function conMision(estado: string): boolean {
  return estado === "en_ruta" || estado === "ocupada";
}

/** incidente del orquestador → llamadas que lo abrieron (del tablero de argos-agents). */
export type LlamadasPorIncidente = ReadonlyMap<string, readonly string[]>;

/** Lee el par incidente → llamadas. Si el tablero no responde, vacío: las misiones despachadas a una llamada siguen sirviendo. */
export async function llamadasPorIncidente(agentes: ClienteAgentes): Promise<Map<string, string[]>> {
  try {
    const t = await agentes.tablero();
    return new Map((t?.incidentes ?? []).map((i) => [i.id, [...(i.llamadas ?? [])]]));
  } catch (error) {
    console.error("patrullas: no se pudo leer el tablero", error);
    return new Map();
  }
}

/** Resumen de una unidad para el chat: sin datos personales, con su fuente. */
export function resumenUnidad(
  u: Unidad,
  nombreCentral: (id: CentralId) => string,
  llamadas: LlamadasPorIncidente = new Map(),
  rondaDe?: string,
) {
  const m = u.mision;
  return {
    id: u.id,
    central: u.central,
    central_nombre: nombreCentral(u.central),
    comuna: u.comuna,
    lat: u.lat,
    lon: u.lon,
    estado: u.estado,
    estado_texto: estadoTexto(u.estado),
    actualizada_en: u.actualizada_en,
    demo: u.demo,
    /** Se puede asignar (móvil del mundo vivo). Las unidades del replay se ven pero no se mueven. */
    asignable: u.mundo_vivo === true,
    // Con misión: a qué llamadas va (ID de la llamada, como en ver_ciudad) y lo que le falta de ruta.
    mision:
      m && conMision(u.estado)
        ? {
            incidente_id: m.incidente_id,
            llamadas: m.incidente_id ? [...(llamadas.get(m.incidente_id) ?? [m.incidente_id])] : [],
            fase: m.fase,
            destino: m.destino,
            ruta: m.ruta,
            llega_en: m.llega_en,
          }
        : null,
    // El circuito de la ronda, solo de la patrulla que se pide (lo dibuja el panel; al modelo no le sirve).
    ...(rondaDe === u.id && u.ronda?.length ? { ronda: u.ronda } : {}),
  };
}

export type ResumenUnidad = ReturnType<typeof resumenUnidad>;

/** Unidades de las centrales dadas (o de todas las del mundo), con su resumen. */
export async function unidadesDelMundo(
  agentes: ClienteAgentes,
  centrales: readonly CentralId[],
  nombreCentral: (id: CentralId) => string,
  llamadas?: LlamadasPorIncidente,
  rondaDe?: string,
): Promise<{ unidades: ResumenUnidad[]; actualizado_en: string }> {
  const [listas, mapa] = await Promise.all([
    Promise.all(centrales.map((c) => agentes.unidadesDe(c))),
    llamadas ?? llamadasPorIncidente(agentes),
  ]);
  const unidades = listas.flat().map((u) => resumenUnidad(u, nombreCentral, mapa, rondaDe));
  const actualizado = unidades.map((u) => u.actualizada_en).sort().at(-1) ?? new Date().toISOString();
  return { unidades, actualizado_en: actualizado };
}

/** Unidades con misión en esa llamada (yendo o atendiendo). */
export function asignadasA(unidades: readonly ResumenUnidad[], llamadaId: string): ResumenUnidad[] {
  return unidades.filter((u) => u.mision?.llamadas.includes(llamadaId));
}

/**
 * La patrulla asignable en ronda más cercana al punto, en línea recta (las calles pueden
 * alargarla). Null si no hay ninguna.
 */
export function masCercana(
  unidades: readonly ResumenUnidad[],
  punto: { lat: number; lon: number },
): { unidad: ResumenUnidad; distancia_m: number } | null {
  let mejor: { unidad: ResumenUnidad; distancia_m: number } | null = null;
  for (const u of unidades) {
    if (!u.asignable || conMision(u.estado)) continue;
    const d = distanciaM({ lat: u.lat, lng: u.lon }, { lat: punto.lat, lng: punto.lon });
    if (!mejor || d < mejor.distancia_m) mejor = { unidad: u, distancia_m: Math.round(d) };
  }
  return mejor;
}

/** Una llamada que quedó resuelta porque llegó la patrulla asignada. */
export interface Resolucion {
  unidad: string;
  central: CentralId;
  /** Hora de llegada (ISO). */
  en: string;
}

/**
 * Llamadas resueltas al llegar su patrulla: llamada → quién y cuándo. Lee las llegadas de las
 * centrales del mundo; una misión al incidente del orquestador se lleva a sus llamadas con el
 * tablero. Si argos-agents no responde, vacío (el mapa sigue).
 */
export async function llamadasResueltas(
  agentes: ClienteAgentes,
  llamadas?: LlamadasPorIncidente,
): Promise<Map<string, Resolucion>> {
  if (!agentes.conectado) return new Map();
  try {
    const [listas, mapa] = await Promise.all([
      Promise.all(CENTRALES_MUNDO.map(async (c) => ({ c, ls: await agentes.llegadas(c).catch(() => []) }))),
      llamadas ?? llamadasPorIncidente(agentes),
    ]);
    const res = new Map<string, Resolucion>();
    for (const { c, ls } of listas) {
      for (const l of ls) {
        const r = { unidad: l.unidad_id, central: c, en: l.llego_en };
        const ids = l.llamada_id ? [l.llamada_id] : (mapa.get(l.incidente_id) ?? [l.incidente_id]);
        for (const id of ids) if (!res.has(id)) res.set(id, r);
      }
    }
    return res;
  } catch (error) {
    console.error("patrullas: no se pudieron leer las llegadas", error);
    return new Map();
  }
}

