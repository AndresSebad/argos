// Flota simulada del mundo vivo (D27): dos móviles por central municipal de la primera etapa
// (D23) y dos de Carabineros, cada uno en ronda por su sector. Todo simulado (simulada: true).
//
// Los sectores son puntos de la red troncal (src/tactico/troncal.ts). Cuando exista el plan de
// despliegue por turno (#30), los sectores saldrán de ahí; mientras, quedan fijos aquí.
// Las rondas parten todas en EPOCA_MUNDO: así la posición no depende de cuándo despertó el DO.

import type { CentralId, TipoFuerza, Unidad } from "../contrato";
import { comunaDe } from "../../../shared/tactico/comunas";
import type { Grafo } from "../../../shared/tactico/red";
import { armarRonda, PARAMETROS_MUNDO, posicionMovil, type FaseMovil, type Movil } from "./rondas";

/** Hora cero común de todas las rondas. */
export const EPOCA_MUNDO = Date.parse("2026-12-01T00:00:00-03:00");

export interface SectorMovil {
  unidad_id: string;
  fuerza: TipoFuerza;
  central: CentralId;
  /** Comuna de la central (null para Carabineros, que cruza comunas). */
  comuna: string | null;
  /** Nodos de la red troncal que recorre, en orden. */
  puntos: string[];
}

export const FLOTA: readonly SectorMovil[] = [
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
  { unidad_id: "cb-r1", fuerza: "carabineros", central: "carabineros", comuna: null, puntos: ["kennedy-vespucio", "apoquindo-vespucio", "apoquindo-tobalaba", "vitacura-tajamar", "vitacura-los-conquistadores"] },
  { unidad_id: "cb-r2", fuerza: "carabineros", central: "carabineros", comuna: null, puntos: ["kennedy-manquehue", "manquehue-juan-xxiii", "vitacura-oriente", "kennedy-las-condes"] },
];

/** Hash entero estable de un texto (FNV-1a). */
function hash(texto: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Sectores de una central. */
export function sectoresDe(central: CentralId): SectorMovil[] {
  return FLOTA.filter((s) => s.central === central);
}

/** Móviles en ronda de una central, con desfase estable por unidad. */
export function armarMoviles(grafo: Grafo, central: CentralId): Movil[] {
  return sectoresDe(central).map((s) => {
    const ronda = armarRonda(grafo, s.puntos);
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

/** La Unidad del contrato para un móvil a la hora `t`. */
export function unidadDeMovil(m: Movil, t: number): Unidad | null {
  const s = FLOTA.find((x) => x.unidad_id === m.unidad_id);
  if (!s) return null;
  const p = posicionMovil(m, t);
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
  };
}
