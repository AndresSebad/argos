// Límites comunales: qué comunas toca cada ruta, cuánto falta para entrar y si el auto ya cruzó.
// Sirve para sumar centrales al incidente compartido (D19, valores en CONFIG.sumar_central).

import { CONFIG } from "../config";
import type { CentralId, CodigoComuna, Coordenada, PayloadsEvento } from "../contrato";
import { idCentralMunicipal } from "../ids";
import type { Avistamiento } from "./avistamientos";
import { comunaDe, nombreComuna, puntoDeCruce, tramosPorComuna } from "./comunas";
import { largoM, puntoALo, redondearCoord } from "./geo";
import { avanceEnRuta, type RutaPredicha } from "./rutas";

/** Una comuna que toca alguna ruta probable. */
export interface ComunaEnRuta {
  comuna: CodigoComuna;
  nombre: string;
  /** Central municipal de la comuna. */
  central: CentralId;
  /** IDs de las rutas que entran a la comuna. */
  rutas: string[];
  /** Suma de la probabilidad de esas rutas (máximo 1). */
  probabilidad: number;
  /** true si el auto está (o estaba en el último avistamiento) en esta comuna. */
  actual: boolean;
  /** Metros que le faltan al auto para entrar. 0 si ya está dentro. */
  distancia_limite_m: number;
  /** Segundos que le faltan al auto para entrar. 0 si ya está dentro. */
  eta_limite_s: number;
  /** Donde la ruta más rápida entra a la comuna. Null si ya está dentro. */
  punto_limite: { lat: number; lon: number } | null;
  /** Regla D19: sumar su central al incidente. */
  sumar: boolean;
  motivo: string;
}

/**
 * Comunas que tocan las rutas, en orden de llegada. `transcurrido_s` mueve al auto por cada
 * ruta según su velocidad.
 */
export function comunasEnRuta(rutas: RutaPredicha[], ultimo: Avistamiento, transcurrido_s: number): ComunaEnRuta[] {
  const origen = comunaDe(ultimo.coord);
  const porComuna = new Map<CodigoComuna, ComunaEnRuta>();
  const regla = CONFIG.sumar_central;

  for (const r of rutas) {
    const largo = largoM(r.camino.geometria);
    const velocidad = r.camino.tiempo_s > 0 ? largo / r.camino.tiempo_s : 0;
    const avance = avanceEnRuta(r, transcurrido_s);
    for (const t of tramosPorComuna(r.camino.geometria)) {
      if (!t.comuna) continue;
      const dentro = (t.desde_m <= avance && avance <= t.hasta_m) || (t.comuna === origen && t.desde_m === 0);
      const distancia = dentro ? 0 : Math.max(0, t.desde_m - avance);
      if (!dentro && t.hasta_m < avance) continue; // ya la dejó atrás en esta ruta
      const eta = dentro ? 0 : velocidad > 0 ? distancia / velocidad : Infinity;
      const previo = porComuna.get(t.comuna);
      const punto = dentro ? null : redondearCoord(puntoALo(r.camino.geometria, t.desde_m));
      if (!previo) {
        porComuna.set(t.comuna, {
          comuna: t.comuna,
          nombre: nombreComuna(t.comuna),
          central: idCentralMunicipal(t.comuna),
          rutas: [r.id],
          probabilidad: r.probabilidad,
          actual: dentro,
          distancia_limite_m: Math.round(distancia),
          eta_limite_s: Math.round(eta),
          punto_limite: punto ? { lat: punto[1], lon: punto[0] } : null,
          sumar: false,
          motivo: "",
        });
      } else {
        if (!previo.rutas.includes(r.id)) {
          previo.rutas.push(r.id);
          previo.probabilidad = Math.min(1, Math.round((previo.probabilidad + r.probabilidad) * 1000) / 1000);
        }
        previo.actual ||= dentro;
        if (eta < previo.eta_limite_s) {
          previo.eta_limite_s = Math.round(eta);
          previo.distancia_limite_m = Math.round(distancia);
          previo.punto_limite = punto ? { lat: punto[1], lon: punto[0] } : null;
        }
      }
    }
  }

  // La comuna del último avistamiento siempre es la actual (la vía puede ser el límite).
  if (origen) {
    const o = porComuna.get(origen);
    if (o) {
      Object.assign(o, { actual: true, distancia_limite_m: 0, eta_limite_s: 0, punto_limite: null });
    } else {
      porComuna.set(origen, {
        comuna: origen,
        nombre: nombreComuna(origen),
        central: idCentralMunicipal(origen),
        rutas: [],
        probabilidad: 0,
        actual: true,
        distancia_limite_m: 0,
        eta_limite_s: 0,
        punto_limite: null,
        sumar: true,
        motivo: "",
      });
    }
  }
  const salida = [...porComuna.values()];
  for (const c of salida) {
    const min = Math.round((c.eta_limite_s / 60) * 10) / 10;
    if (c.actual) {
      c.sumar = true;
      c.motivo = `El auto está en ${c.nombre}.`;
    } else if (c.distancia_limite_m <= regla.distancia_limite_m) {
      c.sumar = true;
      c.motivo = `La ruta probable entra a ${c.nombre} en ${c.distancia_limite_m} m (regla: ${regla.distancia_limite_m} m, POR DEFINIR D19).`;
    } else if (c.eta_limite_s <= regla.minutos_al_limite * 60) {
      c.sumar = true;
      c.motivo = `El auto puede entrar a ${c.nombre} en ${min} min (regla: ${regla.minutos_al_limite} min, POR DEFINIR D19).`;
    } else {
      c.motivo = `La ruta probable entra a ${c.nombre} en ${min} min y ${c.distancia_limite_m} m: todavía lejos (POR DEFINIR D19).`;
    }
  }
  return salida.sort((a, b) => Number(b.actual) - Number(a.actual) || a.eta_limite_s - b.eta_limite_s || b.probabilidad - a.probabilidad || (a.comuna < b.comuna ? -1 : 1));
}

/**
 * Cruce de límite comunal entre los dos últimos avistamientos (o entre la comuna actual del
 * incidente y el último avistamiento). Null si no cruzó.
 */
export function detectarCruce(
  vistos: Avistamiento[],
  comunaActual: CodigoComuna | null,
): PayloadsEvento["limite.cruzado"] | null {
  const ultimo = vistos[vistos.length - 1];
  if (!ultimo) return null;
  const hacia = comunaDe(ultimo.coord);
  if (!hacia) return null;
  const previo = vistos.length >= 2 ? vistos[vistos.length - 2] : null;
  const desde = previo ? comunaDe(previo.coord) : comunaActual;
  if (!desde || desde === hacia) return null;
  const cruce: Coordenada = (previo && puntoDeCruce(previo.coord, ultimo.coord)) ?? ultimo.coord;
  return { desde, hacia, lat: cruce[1], lon: cruce[0], hora: ultimo.hora };
}
