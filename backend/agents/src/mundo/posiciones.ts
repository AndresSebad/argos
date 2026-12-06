// Posiciones del mundo vivo (D27, D28): se calculan, no se guardan. Funciones puras de
// (ronda, eventos, hora). Mismo input, mismo output.

import type { EstadoUnidad, Unidad } from "../contrato";
import { avanceMasCercano, puntoEn, type Punto, type Trazado } from "./geo";
import { ms, ordenar, type EventoDespacho, type EventoMundo } from "./eventos";
import type { RondaConTrazado } from "./rondas";

export interface Posicion {
  lat: number;
  lon: number;
  /** Grados, 0 = norte. */
  rumbo: number;
  /** Metros recorridos dentro del bucle (0 ≤ avance_m < largo_m). */
  avance_m: number;
}

/** Unidad con su rumbo, para dibujarla orientada en el mapa. */
export type UnidadEnMundo = Unidad & { rumbo: number; sector: string };

const mps = (kmh: number) => (kmh * 1000) / 3600;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

function enBucle(t: Trazado, avance0_m: number, inicio_ms: number, velocidadKmh: number, hora_ms: number): Posicion {
  const largo = t.largo_m;
  const bruto = avance0_m + (mps(velocidadKmh) * (hora_ms - inicio_ms)) / 1000;
  const avance = largo > 0 ? ((bruto % largo) + largo) % largo : 0;
  const { punto, rumbo } = puntoEn(t, avance);
  return { lat: r6(punto[1]), lon: r6(punto[0]), rumbo: Math.round(rumbo), avance_m: Math.round(avance * 10) / 10 };
}

/** Posición en la ronda: recorre el bucle desde su primer punto según el tiempo transcurrido. */
export function posicion(trazado: Trazado, inicioISO: string, velocidadKmh: number, horaISO: string): Posicion {
  return enBucle(trazado, 0, ms(inicioISO), velocidadKmh, ms(horaISO));
}

/** Posición en camino al destino: avanza por el trazado del despacho; al llegar queda detenida. */
export function posicionDespacho(d: EventoDespacho, horaISO: string): Posicion & { llego: boolean } {
  const t0 = ms(d.hora);
  const t1 = ms(d.llegada);
  const t = ms(horaISO);
  const f = t1 > t0 ? Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : 1;
  const avance = f * d.trazado.largo_m;
  const { punto, rumbo } = puntoEn(d.trazado, avance);
  return { lat: r6(punto[1]), lon: r6(punto[0]), rumbo: Math.round(rumbo), avance_m: Math.round(avance * 10) / 10, llego: f >= 1 };
}

type Estado =
  | { modo: "fuera" }
  | { modo: "ronda"; inicio_ms: number; avance0_m: number; asignada: boolean }
  | { modo: "despacho"; d: EventoDespacho };

function lugar(r: RondaConTrazado, s: Estado, hora: string): { pos: Posicion; estado: EstadoUnidad } {
  if (s.modo === "fuera") {
    const [lon, lat] = r.trazado.puntos[0];
    return { pos: { lat, lon, rumbo: 0, avance_m: 0 }, estado: "fuera_de_servicio" };
  }
  if (s.modo === "ronda") {
    return {
      pos: enBucle(r.trazado, s.avance0_m, s.inicio_ms, r.velocidad_kmh, ms(hora)),
      estado: s.asignada ? "asignada" : "disponible",
    };
  }
  const p = posicionDespacho(s.d, hora);
  return { pos: p, estado: p.llego ? "ocupada" : "en_ruta" };
}

/**
 * Unidades a `horaISO` aplicando los eventos hasta esa hora. Sin `inicio_ronda`, la unidad queda
 * fuera de servicio en el primer punto de su ronda. `despacho` la saca de la ronda; `volver` la
 * reincorpora desde el punto del bucle más cercano a donde está.
 */
export function posiciones(rondas: readonly RondaConTrazado[], eventos: readonly EventoMundo[], horaISO: string): UnidadEnMundo[] {
  const t = ms(horaISO);
  const hasta = ordenar(eventos).filter((e) => ms(e.hora) <= t);
  return rondas.map((r) => {
    let s: Estado = { modo: "fuera" };
    for (const e of hasta) {
      if (!("unidad" in e) || e.unidad !== r.unidad) continue;
      if (e.tipo === "inicio_ronda") s = { modo: "ronda", inicio_ms: ms(e.hora), avance0_m: 0, asignada: false };
      else if (e.tipo === "decision" && s.modo === "ronda") s = { modo: "ronda", inicio_ms: s.inicio_ms, avance0_m: s.avance0_m, asignada: e.resultado === "confirmada" };
      else if (e.tipo === "despacho") s = { modo: "despacho", d: e };
      else if (e.tipo === "volver" && s.modo !== "ronda") {
        const { pos } = lugar(r, s, e.hora);
        const avance0_m = avanceMasCercano(r.trazado, [pos.lon, pos.lat] as Punto);
        s = { modo: "ronda", inicio_ms: ms(e.hora), avance0_m, asignada: false };
      }
    }
    const { pos, estado } = lugar(r, s, horaISO);
    return {
      id: r.unidad,
      fuerza: r.fuerza,
      central: r.central,
      comuna: r.comuna,
      lat: pos.lat,
      lon: pos.lon,
      estado,
      actualizada_en: horaISO,
      simulada: true,
      rumbo: pos.rumbo,
      sector: r.sector,
    };
  });
}
