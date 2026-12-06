// Límites comunales: qué comunas toca cada ruta, cuánto falta para entrar y si el auto ya cruzó.
// Sirve para sumar centrales al incidente compartido (D19, cerrada): la central vecina se suma
// cuando una ruta probable con ≥30 % cruza a su comuna en ≤3 min. Umbrales en parametros.ts.

import type { Avistamiento } from "./avistamientos";
import { comunaDe, idCentralMunicipal, nombreComuna, puntoDeCruce, tramosPorComuna } from "./comunas";
import { largoM, puntoALo, redondearCoord } from "./geo";
import { PARAMETROS, type Parametros } from "./parametros";
import type { CentralASumar, CentralId, CodigoComuna, Coordenada, LimiteCruzado, Polilinea } from "./tipos";

/** Lo que la regla D19 lee de una ruta: trazado, segundos de punta a punta y probabilidad. */
export interface RutaLimites {
  id: string;
  probabilidad: number;
  camino: { geometria: Polilinea; tiempo_s: number };
}

/** Metros recorridos por el auto en la ruta después de `segundos` desde el inicio. */
export function avanceEnRuta(r: RutaLimites, segundos: number): number {
  const largo = largoM(r.camino.geometria);
  if (r.camino.tiempo_s <= 0) return 0;
  return largo * Math.min(1, Math.max(0, segundos / r.camino.tiempo_s));
}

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
  /** Metros que le faltan al auto para entrar por la ruta más rápida. 0 si ya está dentro. */
  distancia_limite_m: number;
  /** Segundos que le faltan al auto para entrar por la ruta más rápida. 0 si ya está dentro. */
  eta_limite_s: number;
  /** Donde la ruta más rápida entra a la comuna. Null si ya está dentro. */
  punto_limite: { lat: number; lon: number } | null;
  /** Regla D19: sumar su central al incidente. */
  sumar: boolean;
  motivo: string;
}

interface Entrada {
  ruta: string;
  probabilidad: number;
  dentro: boolean;
  distancia: number;
  eta: number;
  punto: Coordenada | null;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
const minutos = (s: number) => `${(Math.round((s / 60) * 10) / 10).toString().replace(".", ",")} min`;

/**
 * Comunas que tocan las rutas, en orden de llegada. `transcurrido_s` mueve al auto por cada
 * ruta según su velocidad. Regla D19 por ruta: una sola ruta debe cumplir probabilidad y tiempo.
 */
export function comunasEnRuta(
  rutas: RutaLimites[],
  ultimo: Avistamiento,
  transcurrido_s: number,
  p: Parametros = PARAMETROS,
): ComunaEnRuta[] {
  const origen = comunaDe(ultimo.coord);
  const porComuna = new Map<CodigoComuna, Entrada[]>();
  const regla = p.sumar_central;

  for (const r of rutas) {
    const largo = largoM(r.camino.geometria);
    const velocidad = r.camino.tiempo_s > 0 ? largo / r.camino.tiempo_s : 0;
    const avance = avanceEnRuta(r, transcurrido_s);
    const vistas = new Set<CodigoComuna>();
    for (const t of tramosPorComuna(r.camino.geometria)) {
      if (!t.comuna || vistas.has(t.comuna)) continue;
      const dentro = (t.desde_m <= avance && avance <= t.hasta_m) || (t.comuna === origen && t.desde_m === 0);
      if (!dentro && t.hasta_m < avance) continue; // ya la dejó atrás en esta ruta
      vistas.add(t.comuna);
      const distancia = dentro ? 0 : Math.max(0, t.desde_m - avance);
      const eta = dentro ? 0 : velocidad > 0 ? distancia / velocidad : Infinity;
      const punto = dentro ? null : redondearCoord(puntoALo(r.camino.geometria, t.desde_m));
      const lista = porComuna.get(t.comuna) ?? [];
      lista.push({ ruta: r.id, probabilidad: r.probabilidad, dentro, distancia, eta, punto });
      porComuna.set(t.comuna, lista);
    }
  }
  // La comuna del último avistamiento siempre es la actual (la vía puede ser el límite).
  if (origen && !porComuna.has(origen)) porComuna.set(origen, []);

  const salida: ComunaEnRuta[] = [];
  for (const [comuna, lista] of porComuna) {
    const actual = comuna === origen || lista.some((x) => x.dentro);
    const rapida = [...lista].sort((a, b) => a.eta - b.eta || b.probabilidad - a.probabilidad || (a.ruta < b.ruta ? -1 : 1))[0];
    const nombre = nombreComuna(comuna);
    const c: ComunaEnRuta = {
      comuna,
      nombre,
      central: idCentralMunicipal(comuna),
      rutas: lista.map((x) => x.ruta),
      probabilidad: Math.min(1, Math.round(lista.reduce((s, x) => s + x.probabilidad, 0) * 1000) / 1000),
      actual,
      distancia_limite_m: actual || !rapida ? 0 : Math.round(rapida.distancia),
      eta_limite_s: actual || !rapida ? 0 : Math.round(rapida.eta),
      punto_limite: actual || !rapida?.punto ? null : { lat: rapida.punto[1], lon: rapida.punto[0] },
      sumar: false,
      motivo: "",
    };
    // D19: una ruta con probabilidad suficiente que entra pronto.
    const cumple = lista
      .filter((x) => x.probabilidad >= regla.prob_min && x.eta <= regla.minutos_al_limite * 60)
      .sort((a, b) => b.probabilidad - a.probabilidad || a.eta - b.eta)[0];
    if (actual) {
      c.sumar = true;
      c.motivo = `El auto está en ${nombre}.`;
    } else if (cumple) {
      c.sumar = true;
      c.motivo = `La ruta ${cumple.ruta} (${pct(cumple.probabilidad)}) entra a ${nombre} en ${minutos(cumple.eta)}. Regla D19: ruta con ≥${pct(regla.prob_min)} que cruza en ≤${regla.minutos_al_limite} min.`;
    } else if (rapida) {
      c.motivo = `La ruta probable entra a ${nombre} en ${minutos(rapida.eta)} con ${pct(c.probabilidad)}: no cumple la regla D19 (≥${pct(regla.prob_min)} y ≤${regla.minutos_al_limite} min).`;
    }
    salida.push(c);
  }
  return salida.sort(
    (a, b) => Number(b.actual) - Number(a.actual) || a.eta_limite_s - b.eta_limite_s || b.probabilidad - a.probabilidad || (a.comuna < b.comuna ? -1 : 1),
  );
}

/**
 * Cruce de límite comunal entre los dos últimos avistamientos (o entre la comuna actual del
 * incidente y el último avistamiento). Null si no cruzó.
 */
export function detectarCruce(
  vistos: Avistamiento[],
  comunaActual: CodigoComuna | null,
): LimiteCruzado | null {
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

export interface OpcionesCentrales {
  /** Último punto conocido del auto, [lon, lat], y su hora. */
  origen: Coordenada;
  hora?: string;
  /** Segundos desde ese punto hasta ahora (mueve al auto por cada ruta). */
  transcurrido_s?: number;
  /** true: hay arma. null o false: no se suma Carabineros por esta regla. */
  arma: boolean | null;
  parametros?: Parametros;
}

/**
 * D19: centrales a sumar al incidente compartido, con el porqué. Una central vecina se suma
 * cuando una ruta con ≥ prob_min cruza a su comuna en ≤ minutos_al_limite; la central de la
 * comuna donde está el auto, siempre; Carabineros, si hay arma. Todo configurable.
 */
export function centralesPorRutas(rutas: RutaLimites[], o: OpcionesCentrales): { centrales: CentralASumar[]; comunas: ComunaEnRuta[] } {
  const p = o.parametros ?? PARAMETROS;
  const ultimo: Avistamiento = { senal_id: "", coord: o.origen, hora: o.hora ?? "", direccion: null };
  const regla = p.sumar_central;
  const origen = comunaDe(o.origen);
  const comunas = comunasEnRuta(rutas, ultimo, Math.max(0, o.transcurrido_s ?? 0), p).map((c) => {
    // El auto va por el límite (la vía es el límite): la vecina cuenta como cruce inmediato.
    if (!c.actual || c.comuna === origen) return c;
    const prob = new Map(rutas.map((r) => [r.id, r.probabilidad]));
    const cumple = c.rutas.filter((id) => (prob.get(id) ?? 0) >= regla.prob_min).sort((a, b) => (prob.get(b) ?? 0) - (prob.get(a) ?? 0))[0];
    return cumple
      ? {
          ...c,
          sumar: true,
          motivo: `La ruta ${cumple} (${pct(prob.get(cumple) ?? 0)}) va por el límite con ${c.nombre} desde el inicio. Regla D19: ruta con ≥${pct(regla.prob_min)} que cruza en ≤${regla.minutos_al_limite} min.`,
        }
      : { ...c, sumar: false, motivo: `Las rutas que tocan ${c.nombre} no llegan a ${pct(regla.prob_min)}: no cumple la regla D19.` };
  });
  const centrales: CentralASumar[] = comunas.filter((c) => c.sumar).map((c) => ({ central: c.central, motivo: c.motivo }));
  if (o.arma === true && p.sumar_central.carabineros_si_arma) {
    centrales.push({ central: "carabineros", motivo: "Hay un arma: se suma Carabineros (regla D19)." });
  }
  return { centrales, comunas };
}
