// Qué hace una patrulla cuando su corte ya no sirve.
//
// Dos casos: el auto ya pasó por su punto (corte pasado) o pasó frente a ella sin que lo
// detuviera (intento fallido) mientras otra unidad ya lo sigue. Antes, en ambos volvía a su
// ronda. Ahora, en este orden:
//
// 1. Otro corte más adelante, si todavía llega antes que el auto: un punto del plan del
//    incidente (la vista del sistema, D30: nunca la ruta sorteada) que el auto aún no alcanza,
//    que no corta ya otra unidad y al que esta llega con al menos `margen_min_s` de ventaja.
// 2. Apoyo, si al auto lo sigue una sola unidad y esta queda a menos de `apoyo_m` del auto.
// 3. Libre: vuelve a su ronda.
//
// El nuevo corte y el apoyo son propuestas normales que Argos ejecuta solo tras la ventana de
// veto (D32). Lo que no sirvió (el intento, el corte que quedó atrás) va solo a la bitácora.
//
// Puro salvo el cliente de rutas de `etasAPuntos`, que se inyecta.

import { CONFIG } from "../config";
import type { Coordenada, PlanTactico, PuntoIntercepcion, Propuesta, RolUnidad, TipoAccion, Unidad } from "../contrato";
import { idDeterminista } from "../ids";
import { distanciaM, REGLAS_INTERCEPCION, type ClienteRutas, type Parametros } from "../tactico";
import { parametrosMotor } from "../tactico";

/** Marca de las propuestas de este módulo (va al inicio del motivo). */
export const MARCA_RECORTE = "Nuevo corte";

/** Roles que cortan adelante. */
const CORTAN = new Set(["interceptar", "cubrir"]);

export type ReglasTrasCorte = { activo: boolean; margen_min_s: number; apoyo_m: number; punto_igual_m: number };

/** Un punto del plan que el auto todavía no alcanza, con los segundos que le faltan ahora. */
export interface PuntoAdelante {
  punto: PuntoIntercepcion;
  /** Segundos de calle que le faltan al auto para llegar, desde ahora. */
  auto_s: number;
}

export type SiguientePaso =
  | { tipo: "recorte"; punto: PuntoIntercepcion; eta_s: number; margen_s: number }
  | { tipo: "apoyo"; de: string }
  | { tipo: "libre" };

/**
 * Puntos del plan a los que el auto todavía no llega. Los segundos del plan son de calle desde que
 * se calculó; el reloj del mundo corre `ritmo` veces más rápido. Fuera: los que ya corta otra
 * unidad del caso (propuesta pendiente o confirmada de cortar, a menos de `punto_igual_m`) y los
 * que están donde esta unidad ya estaba (`excluir_cerca_de`). Ordenados: ruta más probable
 * primero, luego el que el auto alcanza antes.
 */
export function puntosAdelante(op: {
  plan: PlanTactico | null;
  ahora_ms: number;
  incidente_id: string;
  propuestas: readonly Propuesta[];
  unidad: string;
  excluir_cerca_de: Coordenada | null;
  reglas?: Partial<ReglasTrasCorte>;
  ritmo?: number;
}): PuntoAdelante[] {
  const plan = op.plan;
  if (!plan?.puntos.length) return [];
  const r = { ...CONFIG.criminal.contacto.tras_corte, ...op.reglas };
  const ritmo = op.ritmo ?? CONFIG.criminal.ritmo ?? 1;
  const calculado = Date.parse(plan.calculado_en);
  const pasados_s = Number.isFinite(calculado) ? (Math.max(0, op.ahora_ms - calculado) / 1000) * ritmo : 0;
  const probabilidad = new Map(plan.prediccion.rutas.map((x) => [x.id, x.probabilidad]));
  const tomados: Coordenada[] = op.propuestas
    .filter((p) => p.incidente_id === op.incidente_id && p.unidad && p.unidad !== op.unidad && CORTAN.has(p.rol))
    .filter((p) => p.estado === "pendiente" || p.estado === "confirmada" || p.estado === "cambiada")
    .map((p) => [p.destino.lon, p.destino.lat]);
  const libre = (c: Coordenada) =>
    !tomados.some((t) => distanciaM(t, c) <= r.punto_igual_m) && !(op.excluir_cerca_de && distanciaM(op.excluir_cerca_de, c) <= r.punto_igual_m);
  const vistos = new Set<string>();
  return plan.puntos
    .map((punto) => ({ punto, auto_s: punto.eta_auto - pasados_s }))
    .filter((x) => x.auto_s > 0 && libre([x.punto.lon, x.punto.lat]))
    .filter((x) => {
      const k = `${x.punto.lon.toFixed(5)},${x.punto.lat.toFixed(5)}`;
      if (vistos.has(k)) return false;
      vistos.add(k);
      return true;
    })
    .sort(
      (a, b) =>
        (probabilidad.get(b.punto.ruta) ?? 0) - (probabilidad.get(a.punto.ruta) ?? 0) ||
        a.auto_s - b.auto_s ||
        (a.punto.id < b.punto.id ? -1 : 1),
    );
}

/**
 * Segundos de calle de la unidad a cada punto, con la misma cuenta que la patrulla más cercana
 * (matriz × factor de emergencia; sin matriz, línea recta × tortuosidad a la velocidad de respaldo).
 */
export async function etasAPuntos(cliente: ClienteRutas, unidad: Pick<Unidad, "lon" | "lat">, puntos: readonly PuntoAdelante[], p: Parametros = parametrosMotor()): Promise<number[]> {
  if (!puntos.length) return [];
  const destinos: Coordenada[] = puntos.map((x) => [x.punto.lon, x.punto.lat]);
  let fila: (number | null)[] = [];
  try {
    const r = await cliente.matriz([[unidad.lon, unidad.lat]], destinos);
    if (r.ok) fila = r.segundos[0] ?? [];
  } catch {
    fila = [];
  }
  return destinos.map((d, i) => {
    const s = fila[i];
    if (s !== null && s !== undefined && s >= 0) return Math.round(s * p.factor_unidad_emergencia);
    const m = distanciaM([unidad.lon, unidad.lat], d) * p.tortuosidad;
    return Math.round(m / (REGLAS_INTERCEPCION.velocidad_unidad_respaldo_kmh / 3.6));
  });
}

/**
 * El siguiente paso de la unidad: el primer punto adelante (en el orden de `puntosAdelante`) al que
 * llega con `margen_min_s` de ventaja; si no hay, apoyo si lo sigue una sola unidad y esta queda
 * cerca del auto; si no, libre.
 */
export function siguientePaso(op: {
  puntos: readonly PuntoAdelante[];
  etas_s: readonly number[];
  /** Distancia de la unidad al auto ahora, metros. */
  al_auto_m: number;
  /** La unidad que lo sigue (si hay) y si ya tiene un apoyo detrás. */
  contacto: string | null;
  hay_apoyo: boolean;
  /** Apoyo permitido (CONFIG.criminal.contacto.apoyo.activo). */
  apoyo_activo?: boolean;
  reglas?: Partial<ReglasTrasCorte>;
}): SiguientePaso {
  const r = { ...CONFIG.criminal.contacto.tras_corte, ...op.reglas };
  if (!r.activo) return { tipo: "libre" };
  for (let i = 0; i < op.puntos.length; i++) {
    const eta = op.etas_s[i];
    if (eta === undefined) continue;
    const margen = op.puntos[i].auto_s - eta;
    if (margen >= r.margen_min_s) return { tipo: "recorte", punto: op.puntos[i].punto, eta_s: eta, margen_s: Math.round(margen) };
  }
  const apoyo = op.apoyo_activo ?? CONFIG.criminal.contacto.apoyo.activo;
  if (apoyo && op.contacto && !op.hay_apoyo && op.al_auto_m <= r.apoyo_m) return { tipo: "apoyo", de: op.contacto };
  return { tipo: "libre" };
}

/**
 * La propuesta del nuevo corte: mismo rol y acción que la misión que deja, al punto del plan.
 * Argos la ejecuta solo tras la ventana de veto (D32).
 */
export async function propuestaRecorte(op: {
  incidente: { id: string; version: number; simulada: boolean };
  unidad: Pick<Unidad, "id" | "central">;
  rol: RolUnidad;
  accion: TipoAccion;
  punto: PuntoIntercepcion;
  eta_s: number;
  margen_s: number;
  /** Por qué deja el corte anterior («el auto ya pasó por su punto», «no lo detuvo»). */
  porque: string;
  evidencia: string[];
  ahora: string;
  version_plan: number;
  plazo_s?: number;
}): Promise<Propuesta> {
  const plazo_s = op.plazo_s ?? CONFIG.autonomia.veto_s;
  const cuando = plazo_s > 0 ? ` Se ejecuta en ${plazo_s} s, salvo que el operador frene o cambie.` : "";
  const r = (x: number) => Math.round(x * 1e5) / 1e5;
  return {
    id: await idDeterminista("pro", `${op.incidente.id}:recorte:${op.unidad.id}:${r(op.punto.lat)},${r(op.punto.lon)}`),
    incidente_id: op.incidente.id,
    central: op.unidad.central,
    unidad: op.unidad.id,
    rol: op.rol,
    destino: { lat: op.punto.lat, lon: op.punto.lon, nombre: `Corte más adelante (ruta ${op.punto.ruta})` },
    ruta: [],
    eta: op.eta_s,
    margen: op.margen_s,
    motivo:
      `${MARCA_RECORTE}: ${op.porque}. ${op.unidad.id} todavía llega antes que el auto a un punto más adelante en ${op.punto.ruta}: ` +
      `llega ${op.margen_s} s antes.${cuando}`,
    evidencia: op.evidencia,
    accion: op.accion,
    autonomia: "veto",
    estado: "pendiente",
    version_plan: op.version_plan,
    creada_en: op.ahora,
    vence_en: new Date(Date.parse(op.ahora) + plazo_s * 1000).toISOString(),
    simulada: op.incidente.simulada,
  };
}
