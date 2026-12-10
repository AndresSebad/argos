// Flota simulada del mundo vivo (D27): la dotación real por turno de cada comuna de la primera
// etapa (D23; src/mundo/dotacion.ts, con sus fuentes): los móviles de seguridad municipal y una
// radiopatrulla de Carabineros por cuadrante, cada uno en ronda por su sector. Las posiciones y
// las rondas son simuladas (simulada: true).
//
// Los sectores salen del plan de despliegue del turno (#30, src/mundo/plan.ts): la ronda de cada
// móvil pasa por la unidad vecinal que le asignó el plan. Los sectores de FLOTA son el fallback
// fijo: los usa el móvil sin cupo en el plan (Lo Barnechea y Providencia no tienen plan grabado).
// Las rondas parten todas en EPOCA_MUNDO: así la posición no depende de cuándo despertó el DO.

import type { CentralId, TipoFuerza, Unidad } from "../contrato";
import { comunaDe } from "../../../shared/tactico/comunas";
import type { Grafo } from "../../../shared/tactico/red";
import { PLAN_TURNO_EMPAQUETADO } from "../../data/planes/index";
import { COMUNAS_FLOTA, MOVILES_MUNICIPALES, RADIOPATRULLAS } from "./dotacion";
import RONDAS_CIUDAD from "../../data/rondas-ciudad.json";
import { largoM } from "../../../shared/tactico/geo";
import type { Polilinea } from "../contrato";
import { posicionesIniciales, type PlanDespliegue, type SectorDelPlan } from "./plan";
import rondasEmpaquetadas from "../../data/rondas.json";
import { armarRonda, idaRestante, PARAMETROS_MUNDO, posicionMovil, velocidadMovil, type FaseMovil, type Movil, type Ronda } from "./rondas";
import { simplificarLinea } from "./tablero";

/** El plan del turno que usa el mundo vivo (salida grabada de plan_despliegue). */
export const PLAN_TURNO: PlanDespliegue = PLAN_TURNO_EMPAQUETADO;

/**
 * Rondas por calles de cada sector (scripts/grabar-rondas.ts, Mapbox Directions). Sin la de su
 * sector, el móvil recorre los nodos de la red troncal de `puntos`.
 */
const RONDAS_GRABADAS = rondasEmpaquetadas as unknown as { rondas: Record<string, { geometria: number[][]; largo_m: number }> };

/** Hora cero común de todas las rondas. */
export const EPOCA_MUNDO = Date.parse("2026-12-01T00:00:00-03:00");

/** Sector de una patrulla del ensayo, cerca del corredor de la llamada de la demo. */
const RONDA_ENSAYO = ["kennedy-alonso-cordova", "kennedy-vespucio"];

export interface SectorMovil {
  unidad_id: string;
  fuerza: TipoFuerza;
  central: CentralId;
  /** Comuna de la central (null para Carabineros, que cruza comunas). */
  comuna: string | null;
  /** Nodos de la red troncal que recorre, en orden. */
  puntos: string[];
  /** Sector que le asignó el plan del turno. Sin él, el sector es el fijo de FLOTA. */
  sector_plan?: SectorDelPlan;
  /** Carabineros: la comuna de su cuadrante (patrulla ahí; igual puede cruzar a otra). */
  comuna_base?: string;
  /** Sector donde patrulla (unidad vecinal del plan o sector fijo): su ronda por calles. */
  sector?: { id: string; nombre: string; comuna: string; centro: number[] };
  /** Circuito ya grabado por calles (FLOTA_CIUDAD): no usa la red troncal y `puntos` va vacío. */
  geometria?: Polilinea;
}

/** Las unidades con nombre fijo de la demo y las pruebas (sus ids no cambian). */
const FIJAS: readonly SectorMovil[] = [
  // Las Condes
  { unidad_id: "lc-r1", fuerza: "seguridad_municipal", central: "municipal-13114", comuna: "13114", puntos: ["apoquindo-vespucio", "apoquindo-manquehue", "kennedy-manquehue", "kennedy-alonso-cordova"] },
  { unidad_id: "lc-r2", fuerza: "seguridad_municipal", central: "municipal-13114", comuna: "13114", puntos: ["apoquindo-manquehue", "apoquindo-magallanes", "apoquindo-oriente", "kennedy-manquehue"] },
  // Vitacura
  { unidad_id: "vi-r1", fuerza: "seguridad_municipal", central: "municipal-13132", comuna: "13132", puntos: ["alonso-cordova-vitacura", "vitacura-vespucio", "vitacura-los-conquistadores", "kennedy-los-conquistadores", "kennedy-vespucio"] },
  { unidad_id: "vi-r2", fuerza: "seguridad_municipal", central: "municipal-13132", comuna: "13132", puntos: ["manquehue-juan-xxiii", "santa-maria-pasteur", "costanera-santa-maria", "vitacura-oriente"] },
  // Lo Barnechea
  { unidad_id: "lb-r1", fuerza: "seguridad_municipal", central: "municipal-13115", comuna: "13115", puntos: ["las-condes-san-francisco", "costanera-la-dehesa", "la-dehesa-el-rodeo"] },
  { unidad_id: "lb-r2", fuerza: "seguridad_municipal", central: "municipal-13115", comuna: "13115", puntos: ["la-dehesa-el-rodeo", "costanera-la-dehesa", "kennedy-las-condes"] },
  // Providencia
  { unidad_id: "pr-r1", fuerza: "seguridad_municipal", central: "municipal-13123", comuna: "13123", puntos: ["apoquindo-tobalaba", "providencia-pedro-valdivia", "providencia-salvador", "los-leones-eliodoro"] },
  { unidad_id: "pr-r2", fuerza: "seguridad_municipal", central: "municipal-13123", comuna: "13123", puntos: ["providencia-salvador", "plaza-italia", "suecia-diego-almagro", "los-leones-eliodoro"] },
  // Carabineros: cruza las comunas de la etapa
  { unidad_id: "cb-r1", fuerza: "carabineros", central: "carabineros", comuna: null, comuna_base: "13114", puntos: ["kennedy-vespucio", "apoquindo-vespucio", "apoquindo-tobalaba", "vitacura-tajamar", "vitacura-los-conquistadores"] },
  { unidad_id: "cb-r2", fuerza: "carabineros", central: "carabineros", comuna: null, comuna_base: "13114", puntos: ["kennedy-manquehue", "manquehue-juan-xxiii", "vitacura-oriente", "kennedy-las-condes"] },
];

const PREFIJO: Record<string, string> = { "13114": "lc", "13132": "vi", "13115": "lb", "13123": "pr" };

/**
 * La flota del turno: las fijas y, hasta completar la dotación de cada comuna, móviles
 * municipales (lc-r3, lc-r4…) y radiopatrullas (cb-r3, cb-r4…). Sin plan ni ronda grabada, una
 * unidad nueva usa el sector fijo de la primera de su comuna.
 */
function armarFlota(): SectorMovil[] {
  const flota = [...FIJAS];
  let cb = FIJAS.filter((s) => s.fuerza === "carabineros").length;
  for (const comuna of COMUNAS_FLOTA) {
    const propias = FIJAS.filter((s) => s.fuerza === "seguridad_municipal" && s.comuna === comuna);
    const base = propias[0];
    for (let i = propias.length + 1; i <= MOVILES_MUNICIPALES[comuna]; i++) {
      flota.push({ unidad_id: `${PREFIJO[comuna]}-r${i}`, fuerza: "seguridad_municipal", central: base.central, comuna, puntos: base.puntos });
    }
    const cbPropias = FIJAS.filter((s) => s.fuerza === "carabineros" && s.comuna_base === comuna).length;
    for (let i = cbPropias; i < RADIOPATRULLAS[comuna]; i++) {
      cb += 1;
      flota.push({ unidad_id: `cb-r${cb}`, fuerza: "carabineros", central: "carabineros", comuna: null, comuna_base: comuna, puntos: base.puntos });
    }
  }
  return flota;
}

export const FLOTA: readonly SectorMovil[] = armarFlota();
/**
 * Carabineros en el resto de la Región Metropolitana (fuera de D23): una radiopatrulla por
 * cuadrante del Plan Cuadrante (capa de IDE Chile, Carabineros, 2018), con su ronda por calles
 * dentro de su cuadrante, grabada en data/rondas-ciudad.json (`bun scripts/grabar-rondas-ciudad.ts`).
 * Así la cobertura sigue la división real de Carabineros: más cuadrantes donde hay más ciudad.
 * Quedan fuera los cuadrantes rurales que el mapa local no alcanza. No están en el plan del turno
 * (que es de D23): se suman tal cual. Se mandan como cualquier móvil del mundo vivo.
 */
export const FLOTA_CIUDAD: readonly SectorMovil[] = (RONDAS_CIUDAD.rondas as { unidad_id: string; geometria: number[][] }[]).map((r) => ({
  unidad_id: r.unidad_id,
  fuerza: "carabineros",
  central: "carabineros",
  comuna: null,
  puntos: [],
  geometria: r.geometria as Polilinea,
}));

/** Hash entero estable de un texto (FNV-1a). */
function hash(texto: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const cacheFlota = new WeakMap<Grafo, WeakMap<PlanDespliegue, SectorMovil[]>>();

/** La flota con los sectores del plan (o los fijos, sin plan). Se calcula una vez por grafo y plan. */
export function flotaDelPlan(grafo: Grafo, plan: PlanDespliegue | null = PLAN_TURNO): SectorMovil[] {
  return [...flotaD23(grafo, plan), ...FLOTA_CIUDAD];
}

function flotaD23(grafo: Grafo, plan: PlanDespliegue | null): SectorMovil[] {
  if (!plan) return [...FLOTA];
  let porPlan = cacheFlota.get(grafo);
  if (!porPlan) cacheFlota.set(grafo, (porPlan = new WeakMap()));
  let flota = porPlan.get(plan);
  if (!flota) porPlan.set(plan, (flota = posicionesIniciales(FLOTA, plan, grafo)));
  return flota;
}

/** Sectores de una central, sin plan (los fijos). */
export function sectoresDe(central: CentralId): SectorMovil[] {
  return [...FLOTA, ...FLOTA_CIUDAD].filter((s) => s.central === central);
}

/**
 * Móviles en ronda de una central, con desfase estable por unidad. La ronda sale del plan del
 * turno (por defecto, PLAN_TURNO); con `plan` null, de los sectores fijos.
 */
export function armarMoviles(grafo: Grafo, central: CentralId, plan: PlanDespliegue | null = PLAN_TURNO, ensayo = false): Movil[] {
  return flotaDelPlan(grafo, plan).filter((s) => s.central === central).map((s) => {
    const grabada = s.sector ? RONDAS_GRABADAS.rondas[s.sector.id] : undefined;
    const ronda: Ronda = s.geometria
      ? { puntos: [], geometria: s.geometria, largo_m: largoM(s.geometria) }
      : ensayo && s.unidad_id === "cb-r2"
        ? armarRonda(grafo, RONDA_ENSAYO)
        : grabada
          ? { puntos: [], geometria: grabada.geometria, largo_m: grabada.largo_m }
          : armarRonda(grafo, s.puntos);
    return {
      unidad_id: s.unidad_id,
      ronda,
      ronda_desde_ms: EPOCA_MUNDO,
      desfase_m: ronda.largo_m > 0 ? hash(s.unidad_id) % Math.round(ronda.largo_m) : 0,
      velocidad_kmh: PARAMETROS_MUNDO.velocidad_ronda_kmh,
      mision: null,
    };
  });
}

const ESTADO_POR_FASE: Record<FaseMovil, Unidad["estado"]> = {
  ronda: "disponible",
  ida: "en_ruta",
  atencion: "ocupada",
  // Volviendo puede tomar otro caso.
  vuelta: "disponible",
};

/** Puntos del circuito de ronda que viajan con cada unidad (el mapa lo dibuja al elegirla). */
const PUNTOS_RONDA = 120;

/** La Unidad del contrato para un móvil a la hora `t`. */
export function unidadDeMovil(m: Movil, t: number): Unidad | null {
  const s = FLOTA.find((x) => x.unidad_id === m.unidad_id) ?? FLOTA_CIUDAD.find((x) => x.unidad_id === m.unidad_id);
  if (!s) return null;
  const p = posicionMovil(m, t);
  const resto = idaRestante(m, t);
  return {
    id: s.unidad_id,
    fuerza: s.fuerza,
    central: s.central,
    comuna: s.comuna ?? comunaDe([p.lon, p.lat]),
    lat: p.lat,
    lon: p.lon,
    estado: ESTADO_POR_FASE[p.fase],
    actualizada_en: new Date(t).toISOString(),
    simulada: true,
    mundo_vivo: true,
    velocidad_kmh: velocidadMovil(m, t),
    ronda: simplificarLinea(m.ronda.geometria, PUNTOS_RONDA),
    // Solo con misión: así las unidades en ronda quedan iguales que antes.
    ...(resto && m.mision
      ? {
          // Siguiendo al auto, su ida es la huida real (D30): no se publica la ruta ni el final;
          // el destino es donde va ahora.
          mision: m.mision.seguimiento
            ? {
                incidente_id: m.mision.incidente_id,
                fase: resto.fase,
                destino: { lat: p.lat, lon: p.lon },
                ruta: [],
                llega_en: new Date(t).toISOString(),
                seguimiento: true,
              }
            : {
                incidente_id: m.mision.incidente_id,
                fase: resto.fase,
                destino: { lat: m.mision.destino.lat, lon: m.mision.destino.lon },
                ruta: resto.ruta.length > 1 ? simplificarLinea(resto.ruta) : [],
                llega_en: new Date(resto.llega_ms).toISOString(),
              },
        }
      : {}),
  };
}
