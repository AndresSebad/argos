// Último punto conocido, dirección y velocidad del auto, a partir del expediente. Puro.

import type { Coordenada, DireccionHuida, Expediente, Incidente, Senal } from "../contrato";
import { distanciaM, rumbo, rumboDeDireccion } from "./geo";
import { PARAMETROS } from "./parametros";

/** Un lugar y hora donde se vio el auto (o el hecho). */
export interface Avistamiento {
  senal_id: string;
  coord: Coordenada;
  /** Hora ISO del avistamiento. */
  hora: string;
  /** Dirección que dice la señal, si la dice. */
  direccion: DireccionHuida | null;
}

/** Lo que el plan táctico necesita del incidente, venga solo o dentro del expediente. */
export interface EntradaPlan {
  incidente: Incidente;
  senales: Senal[];
}

/** Acepta un Incidente o un Expediente (con sus señales). */
export function normalizarEntrada(entrada: Incidente | Expediente): EntradaPlan | null {
  if ("senales" in entrada && "razones_union" in entrada) {
    const exp = entrada as Expediente;
    return exp.incidente ? { incidente: exp.incidente, senales: exp.senales } : null;
  }
  return { incidente: entrada as Incidente, senales: [] };
}

export function msDe(hora: string | null | undefined): number | null {
  if (!hora) return null;
  const ms = Date.parse(hora);
  return Number.isNaN(ms) ? null : ms;
}

/** Avistamientos en orden de hora. Usa las señales con coordenadas y, si sirve, la huida. */
export function avistamientos(entrada: EntradaPlan): Avistamiento[] {
  const { incidente } = entrada;
  const propias = new Set(incidente.senales);
  const lista: { a: Avistamiento; orden: number }[] = [];
  entrada.senales.forEach((s, i) => {
    if (s.lat === null || s.lon === null) return;
    if (propias.size && !propias.has(s.id)) return;
    lista.push({
      a: {
        senal_id: s.id,
        coord: [s.lon, s.lat],
        hora: s.ocurrio_en ?? s.recibida_en,
        direccion: s.datos?.huida?.direccion ?? null,
      },
      orden: i,
    });
  });
  const h = incidente.huida;
  if (h && h.lat !== null && h.lon !== null) {
    const hora = h.hora ?? incidente.actualizado_en;
    const ultimo = lista.reduce<number | null>((m, x) => Math.max(m ?? -Infinity, msDe(x.a.hora) ?? -Infinity), null);
    const repetido = lista.some((x) => distanciaM(x.a.coord, [h.lon!, h.lat!]) < 30);
    if (!repetido && (ultimo === null || (msDe(hora) ?? -Infinity) > ultimo)) {
      const senal_id = incidente.procedencia.huida?.[0] ?? incidente.senales[incidente.senales.length - 1] ?? incidente.id;
      lista.push({ a: { senal_id, coord: [h.lon, h.lat], hora, direccion: h.direccion }, orden: lista.length });
    }
  }
  lista.sort((x, y) => (msDe(x.a.hora) ?? 0) - (msDe(y.a.hora) ?? 0) || x.orden - y.orden);
  return lista.map((x) => x.a);
}

/**
 * Rumbo de huida: lo que dice el último avistamiento, si no lo que dice el incidente, si no el
 * rumbo entre los dos últimos avistamientos. Null si no se sabe.
 */
export function rumboHuida(incidente: Incidente, vistos: Avistamiento[]): { rumbo: number | null; senal_id: string | null } {
  const ultimo = vistos[vistos.length - 1];
  const r1 = rumboDeDireccion(ultimo?.direccion);
  if (r1 !== null) return { rumbo: r1, senal_id: ultimo.senal_id };
  const r2 = rumboDeDireccion(incidente.huida?.direccion);
  if (r2 !== null) return { rumbo: r2, senal_id: incidente.procedencia.huida?.[0] ?? null };
  if (vistos.length >= 2) {
    const a = vistos[vistos.length - 2];
    if (distanciaM(a.coord, ultimo.coord) > 150) return { rumbo: rumbo(a.coord, ultimo.coord), senal_id: ultimo.senal_id };
  }
  return { rumbo: null, senal_id: null };
}

/** Rumbo del movimiento entre los dos últimos avistamientos (para no volver atrás). */
export function rumboMovimiento(vistos: Avistamiento[]): number | null {
  if (vistos.length < 2) return null;
  const a = vistos[vistos.length - 2];
  const b = vistos[vistos.length - 1];
  return distanciaM(a.coord, b.coord) > 150 ? rumbo(a.coord, b.coord) : null;
}

/** Velocidad del auto, km/h: con dos avistamientos separados, si no la de config. */
export function velocidadEstimada(vistos: Avistamiento[]): { kmh: number; estimada: boolean } {
  if (vistos.length >= 2) {
    const a = vistos[vistos.length - 2];
    const b = vistos[vistos.length - 1];
    const ta = msDe(a.hora);
    const tb = msDe(b.hora);
    if (ta !== null && tb !== null && tb - ta >= 30_000) {
      const kmh = ((distanciaM(a.coord, b.coord) * PARAMETROS.tortuosidad) / ((tb - ta) / 1000)) * 3.6;
      if (kmh > 1) {
        return {
          kmh: Math.round(Math.min(PARAMETROS.velocidad_max_kmh, Math.max(PARAMETROS.velocidad_min_kmh, kmh))),
          estimada: true,
        };
      }
    }
  }
  return { kmh: PARAMETROS.velocidad_auto_kmh, estimada: false };
}
