// Incidentes SIMULADOS para probar el modo "durante" (mapa en vivo) sin una fuente real.
// Son deterministas en el tiempo: cada ventana de INTERVALO_MS tiene (o no) un incidente fijo,
// así varias llamadas seguidas devuelven lo mismo y el panel puede consultar "lo nuevo desde X".
// Reemplazar por la fuente real cuando exista; el contrato de salida debería mantenerse.

import { capitalizar, distanciaM as distancia } from "./geo";

export const FUENTE_SIMULADA = {
  nombre: "Datos simulados para demo",
  nota:
    "Incidentes inventados, generados por el servidor para probar el mapa en vivo. " +
    "No corresponden a hechos reales y no deben citarse como tales.",
} as const;

/** Los mismos 4 niveles de la escala validada (D11: crítico 10, alto 6, medio 3, bajo 1). */
export type Gravedad = "critica" | "alta" | "media" | "baja";
export const GRAVEDADES: Gravedad[] = ["critica", "alta", "media", "baja"];

export function contarPorGravedad(lista: { gravedad: Gravedad }[]): Record<Gravedad, number> {
  const n: Record<Gravedad, number> = { critica: 0, alta: 0, media: 0, baja: 0 };
  for (const i of lista) n[i.gravedad]++;
  return n;
}

const ORDEN: Record<Gravedad, number> = { critica: 0, alta: 1, media: 2, baja: 3 };

/** Los `n` incidentes abiertos más graves; a igual gravedad, el más reciente primero. */
export function masGraves<T extends Incidente>(lista: T[], n = 3): T[] {
  return lista
    .filter((i) => i.estado !== "cerrado")
    .sort((a, b) => ORDEN[a.gravedad] - ORDEN[b.gravedad] || b.reportado_en.localeCompare(a.reportado_en))
    .slice(0, n);
}

/** Comunas con `umbral` o más incidentes abiertos: lo que la central debería mirar primero. */
export function alertasPorComuna(lista: Incidente[], umbral = 3): { comuna: string; abiertos: number; por_gravedad: Record<Gravedad, number> }[] {
  const grupos = new Map<string, Incidente[]>();
  for (const i of lista) {
    if (i.estado === "cerrado") continue;
    grupos.set(i.comuna, [...(grupos.get(i.comuna) ?? []), i]);
  }
  return [...grupos]
    .filter(([, l]) => l.length >= umbral)
    .map(([comuna, l]) => ({ comuna, abiertos: l.length, por_gravedad: contarPorGravedad(l) }))
    .sort((a, b) => b.abiertos - a.abiertos);
}

export type EstadoIncidente = "nuevo" | "en_atencion" | "cerrado";

export interface Incidente {
  id: string;
  tipo: string;
  gravedad: Gravedad;
  comuna: string;
  lng: number;
  lat: number;
  reportado_en: string; // ISO
  reportado_por: string;
  estado: EstadoIncidente;
  /** Metros al lugar pedido (solo si se pidió uno). */
  distancia_m?: number;
}

const INTERVALO_MS = 40_000;
/** Alrededor de un lugar pedido se agrega otra serie, para que siempre haya algo que mostrar. */
const INTERVALO_CERCA_MS = 300_000;
const RADIO_CERCA_GRADOS = 0.004; // ~400 m
/** Probabilidad de que una ventana tenga un incidente. */
const PROBABILIDAD = 0.7;

const TIPOS: { tipo: string; gravedad: Gravedad; peso: number }[] = [
  { tipo: "Robo con violencia", gravedad: "alta", peso: 3 },
  { tipo: "Disparos escuchados", gravedad: "critica", peso: 1 },
  { tipo: "Portonazo", gravedad: "critica", peso: 1 },
  { tipo: "Violencia intrafamiliar", gravedad: "alta", peso: 2 },
  { tipo: "Robo por sorpresa", gravedad: "media", peso: 4 },
  { tipo: "Robo de vehículo", gravedad: "media", peso: 2 },
  { tipo: "Riña en vía pública", gravedad: "media", peso: 2 },
  { tipo: "Hurto", gravedad: "baja", peso: 4 },
  { tipo: "Incivilidades", gravedad: "baja", peso: 3 },
];

const REPORTANTES = [
  "Central 133 Carabineros",
  "Seguridad municipal",
  "Cámara de televigilancia",
  "Botón de pánico vecinal",
  "PDI",
];

// Centros aproximados de zonas con actividad (no son direcciones): el punto final se desplaza
// al azar unos cientos de metros.
const ZONAS: { comuna: string; lng: number; lat: number }[] = [
  { comuna: "Santiago", lng: -70.6506, lat: -33.4378 },
  { comuna: "Santiago", lng: -70.6595, lat: -33.4513 },
  { comuna: "Providencia", lng: -70.6105, lat: -33.4263 },
  { comuna: "Las Condes", lng: -70.5795, lat: -33.4153 },
  { comuna: "Vitacura", lng: -70.5975, lat: -33.3955 },
  { comuna: "Ñuñoa", lng: -70.5988, lat: -33.4569 },
  { comuna: "Estación Central", lng: -70.6855, lat: -33.4512 },
  { comuna: "Maipú", lng: -70.7575, lat: -33.5105 },
  { comuna: "La Florida", lng: -70.5988, lat: -33.5228 },
  { comuna: "Puente Alto", lng: -70.5758, lat: -33.6117 },
  { comuna: "San Miguel", lng: -70.6510, lat: -33.4968 },
  { comuna: "Recoleta", lng: -70.6420, lat: -33.4070 },
  { comuna: "Independencia", lng: -70.6625, lat: -33.4170 },
  { comuna: "Quilicura", lng: -70.7330, lat: -33.3600 },
];

/** PRNG determinista (mulberry32) a partir de una semilla entera. */
function azar(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function elegirTipo(r: number) {
  const total = TIPOS.reduce((s, t) => s + t.peso, 0);
  let x = r * total;
  for (const t of TIPOS) {
    x -= t.peso;
    if (x <= 0) return t;
  }
  return TIPOS[0];
}

function estadoPorEdad(edadMin: number, gravedad: Gravedad): EstadoIncidente {
  if (edadMin < 5) return "nuevo";
  // Los graves tardan más en cerrarse.
  return edadMin < (gravedad === "critica" || gravedad === "alta" ? 40 : 20) ? "en_atencion" : "cerrado";
}

function distanciaM(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  return Math.round(distancia(a, b));
}

/**
 * Una serie determinista: cada ventana de `intervalo` tiene (o no) un incidente fijo. `posicion`
 * usa el mismo generador, así el lugar también es estable entre llamadas.
 */
function serie(opciones: {
  ahora: number;
  desde: number;
  intervalo: number;
  semilla: number;
  prefijo: string;
  posicion: (r: () => number) => { comuna: string; lng: number; lat: number };
}): Incidente[] {
  const salida: Incidente[] = [];
  const primera = Math.floor(opciones.desde / opciones.intervalo) + 1;
  const ultima = Math.floor(opciones.ahora / opciones.intervalo);
  for (let ventana = ultima; ventana >= primera; ventana--) {
    const r = azar((ventana ^ opciones.semilla) >>> 0);
    if (r() > PROBABILIDAD) continue;
    const t = elegirTipo(r());
    const instante = ventana * opciones.intervalo + Math.floor(r() * opciones.intervalo * 0.5);
    if (instante > opciones.ahora || instante <= opciones.desde) continue;
    const { comuna, lng, lat } = opciones.posicion(r);
    salida.push({
      id: `${opciones.prefijo}-${ventana}`,
      tipo: t.tipo,
      gravedad: t.gravedad,
      comuna,
      lng: Math.round(lng * 1e5) / 1e5,
      lat: Math.round(lat * 1e5) / 1e5,
      reportado_en: new Date(instante).toISOString(),
      reportado_por: REPORTANTES[Math.floor(r() * REPORTANTES.length)],
      estado: estadoPorEdad((opciones.ahora - instante) / 60_000, t.gravedad),
    });
  }
  return salida;
}

/**
 * Incidentes simulados entre `desde` y `ahora`, del más reciente al más antiguo. Con `cerca`
 * (un lugar pedido) se suma una serie alrededor de ese punto y cada incidente trae su distancia.
 */
export function incidentesSimulados(opciones: {
  ahora: number;
  desde: number;
  cerca?: { lng: number; lat: number; comuna: string | null };
}): Incidente[] {
  const { ahora, desde, cerca } = opciones;
  const todos = serie({
    ahora,
    desde,
    intervalo: INTERVALO_MS,
    semilla: 0,
    prefijo: "sim",
    posicion: (r) => {
      const zona = ZONAS[Math.floor(r() * ZONAS.length)];
      return { comuna: zona.comuna, lng: zona.lng + (r() - 0.5) * 0.02, lat: zona.lat + (r() - 0.5) * 0.016 };
    },
  });
  if (!cerca) return todos;
  // Semilla según el lugar (redondeado a ~100 m): misma esquina, mismos incidentes.
  const semilla = Math.round(cerca.lng * 1000) * 7919 + Math.round(cerca.lat * 1000) * 104729;
  const cercanos = serie({
    ahora,
    desde,
    intervalo: INTERVALO_CERCA_MS,
    semilla,
    prefijo: `cerca${Math.abs(semilla)}`,
    posicion: (r) => ({
      comuna: capitalizar(cerca.comuna ?? ""),
      lng: cerca.lng + (r() - 0.5) * 2 * RADIO_CERCA_GRADOS * 1.2,
      lat: cerca.lat + (r() - 0.5) * 2 * RADIO_CERCA_GRADOS,
    }),
  });
  return [...todos, ...cercanos]
    .map((i) => ({ ...i, distancia_m: distanciaM(i, cerca) }))
    .sort((a, b) => b.reportado_en.localeCompare(a.reportado_en));
}

