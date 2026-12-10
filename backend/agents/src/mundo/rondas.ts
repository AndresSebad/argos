// Mundo vivo (D22, D27, D28; issue #37): patrullas simuladas en ronda continua por su sector.
//
// Puro y determinista. La posición de un móvil es una función del tiempo: una ronda cerrada
// sobre la red de calles, una hora de inicio, una velocidad y un desfase. No hay reloj ni
// proceso que mueva las unidades: se calcula la posición cuando alguien la pide.
// Solo se guardan los eventos que cambian esa función: una misión confirmada (sale de la
// ronda, va por calles al destino, atiende y vuelve) o una liberación anticipada.
// La interceptora queda en la escena sin fin hasta que el operador la libera (#42); las demás
// unidades vuelven solas al capturar o al escapar (liberarAutomatico).
// Las alarmas del DO (this.schedule) solo sirven para avisar los cambios de estado.

import type { Coordenada, Polilinea, Punto } from "../contrato";
import { distanciaM, largoM, proyectar, puntoALo, recortar, sinRepetidos } from "../../../shared/tactico/geo";
import { camino, dijkstra, fuentesDesde, type Grafo, type Peso } from "../../../shared/tactico/red";
import { PARAMETROS } from "../../../shared/tactico/parametros";
import { CONFIG } from "../config";

export const PARAMETROS_MUNDO = {
  /** Velocidad de patrullaje, km/h. Simulado. */
  velocidad_ronda_kmh: 25,
  /** Minutos que la unidad queda atendiendo en el destino antes de volver. Simulado. */
  atencion_min: 10,
  /** A esta distancia o menos de su destino, la unidad llegó (corta el camino que seguía de largo). */
  llegada_m: 40,
  /**
   * En la ida a un incidente la unidad va en emergencia: tarda el tiempo de Mapbox por este
   * factor. Es el mismo del motor táctico (factor_unidad_emergencia), así llega cuando el plan
   * dice y los márgenes de intercepción son reales. La vuelta a la ronda va a tiempo normal.
   */
  factor_ida_emergencia: PARAMETROS.factor_unidad_emergencia,
} as const;

/**
 * Hora "sin fin" (la última válida de Date): la atención de una unidad en escena no termina
 * sola. Solo `liberar` (el operador) le arma la vuelta (#42).
 */
export const SIN_FIN_MS = 8.64e15;

/** Tiempo de una unidad en emergencia por cada tramo (el mismo que usa el plan táctico). */
const PESO_UNIDAD: Peso = (a) => a.t_unidad_s;

/** Circuito cerrado de una unidad por los puntos de su sector. */
export interface Ronda {
  /** Nodos de la red que recorre, en orden. */
  puntos: string[];
  geometria: Polilinea;
  largo_m: number;
}

/** Un tramo recorrido a velocidad constante entre dos horas. */
export interface Trayecto {
  geometria: Polilinea;
  largo_m: number;
  desde_ms: number;
  hasta_ms: number;
  /** km/h en la calle (sin el ritmo de la persecución): lo que se le muestra al operador. */
  velocidad_kmh?: number;
}

/** Despacho confirmado por el operador: ida, atención y vuelta al inicio de la ronda. */
export interface Mision {
  propuesta_id: string | null;
  incidente_id: string | null;
  destino: Punto;
  ida: Trayecto;
  /** Hasta cuándo atiende en el destino. SIN_FIN_MS si queda en la escena. */
  atiende_hasta_ms: number;
  vuelta: Trayecto;
  /** true: queda en la escena hasta que el operador la libera (la interceptora, #42). */
  en_escena?: boolean;
  /** true: al llegar, el incidente queda resuelto y la unidad sigue su ronda (asignar_patrulla). */
  resuelve?: boolean;
  /** La llamada que resuelve al llegar (puede ser distinta del incidente del orquestador). */
  llamada_id?: string;
  /** true: la liberaron antes de llegar (no cuenta como llegada). */
  liberada_antes?: boolean;
  /** Metros de la ronda donde la retoma al volver (el punto de su ronda más cercano). Sin él, 0. */
  retoma_m?: number;
  /**
   * true: la unidad de contacto va detrás del auto, por su misma calle (src/mundo/contacto.ts).
   * Su ida es la huida real: no se publica (D30), ni su destino ni lo que le falta.
   */
  seguimiento?: boolean;
}

export interface Movil {
  unidad_id: string;
  ronda: Ronda;
  /** Desde cuándo recorre la ronda partiendo en `desfase_m`. */
  ronda_desde_ms: number;
  /** Metros de la ronda donde estaba en `ronda_desde_ms` (separa unidades del mismo sector). */
  desfase_m: number;
  velocidad_kmh: number;
  mision: Mision | null;
}

export type FaseMovil = "ronda" | "ida" | "atencion" | "vuelta";

export interface PosicionMovil {
  fase: FaseMovil;
  lon: number;
  lat: number;
  incidente_id: string | null;
}

const ms = (kmh: number) => kmh / 3.6 / 1000;

// ─── Caminos ─────────────────────────────────────────────────────────────────

/**
 * Camino más rápido por la red entre dos puntos cualesquiera: entra a la red por el tramo más
 * cercano, sigue Dijkstra y sale por el tramo más cercano al destino.
 */
export function caminoEntre(grafo: Grafo, desde: Coordenada, hasta: Coordenada): { geometria: Polilinea; tiempo_s: number } {
  if (distanciaM(desde, hasta) < 1) return { geometria: [desde, hasta], tiempo_s: 0 };
  const arbol = dijkstra(grafo, fuentesDesde(grafo, desde, PESO_UNIDAD), PESO_UNIDAD);
  // Salidas hacia el destino: desde el destino hacia la red y se invierte (aprox. simétrica).
  const salidas = fuentesDesde(grafo, hasta, PESO_UNIDAD);
  let mejor: { geometria: Polilinea; tiempo_s: number } | null = null;
  for (const s of salidas) {
    const c = camino(arbol, s.nodo);
    if (!c) continue;
    const t = c.tiempo_s + s.costo_s;
    if (!mejor || t < mejor.tiempo_s) {
      mejor = { geometria: sinRepetidos([...c.geometria, ...[...s.geometria].reverse()]), tiempo_s: t };
    }
  }
  const directo = { geometria: [desde, hasta], tiempo_s: distanciaM(desde, hasta) / (30 / 3.6) };
  // Lejos de la red troncal (las patrullas del resto de Santiago), el camino por la red da una
  // vuelta absurda por el oriente: mejor la línea recta. Solo pasa si Mapbox no respondió.
  if (mejor && largoM(mejor.geometria) > 1.6 * distanciaM(desde, hasta) + 1_500) return directo;
  return mejor ?? directo;
}

/** Ronda cerrada que pasa por los nodos en orden y vuelve al primero. */
export function armarRonda(grafo: Grafo, puntos: string[]): Ronda {
  const coords = puntos.map((id) => {
    const n = grafo.nodos.get(id);
    if (!n) throw new Error(`Nodo de ronda desconocido: ${id}`);
    return n.coord;
  });
  if (coords.length < 2) throw new Error("Una ronda necesita al menos dos puntos");
  const partes: Polilinea[] = [];
  for (let i = 0; i < coords.length; i++) {
    partes.push(caminoEntre(grafo, coords[i], coords[(i + 1) % coords.length]).geometria);
  }
  const geometria = sinRepetidos(partes.flat());
  return { puntos, geometria, largo_m: largoM(geometria) };
}

// ─── Posición en función del tiempo ──────────────────────────────────────────

function enRonda(m: Movil, desde_ms: number, desfase_m: number, t: number): Coordenada {
  const { largo_m, geometria } = m.ronda;
  if (largo_m <= 0) return geometria[0];
  const recorrido = desfase_m + Math.max(0, t - desde_ms) * ms(m.velocidad_kmh);
  return puntoALo(geometria, ((recorrido % largo_m) + largo_m) % largo_m);
}

function enTrayecto(tr: Trayecto, t: number): Coordenada {
  const dur = tr.hasta_ms - tr.desde_ms;
  const f = dur <= 0 ? 1 : Math.min(1, Math.max(0, (t - tr.desde_ms) / dur));
  return puntoALo(tr.geometria, f * tr.largo_m);
}

/** Dónde está el móvil y qué hace a la hora `t` (ms). Misma hora, misma posición. */
export function posicionMovil(m: Movil, t: number): PosicionMovil {
  const mi = m.mision;
  let fase: FaseMovil = "ronda";
  let p: Coordenada;
  if (!mi || t < mi.ida.desde_ms) {
    p = enRonda(m, m.ronda_desde_ms, m.desfase_m, t);
  } else if (t < mi.ida.hasta_ms) {
    fase = "ida";
    p = enTrayecto(mi.ida, t);
  } else if (t < mi.atiende_hasta_ms) {
    fase = "atencion";
    p = mi.ida.geometria[mi.ida.geometria.length - 1];
  } else if (t < mi.vuelta.hasta_ms) {
    fase = "vuelta";
    p = enTrayecto(mi.vuelta, t);
  } else {
    // De vuelta en su ronda: la retoma desde donde volvió a entrar.
    p = enRonda(m, mi.vuelta.hasta_ms, mi.retoma_m ?? 0, t);
  }
  return { fase, lon: p[0], lat: p[1], incidente_id: fase === "ronda" ? null : mi?.incidente_id ?? null };
}

/**
 * km/h del móvil a la hora `t`, en la calle (sin el ritmo de la persecución): en ronda, su ritmo
 * de patrullaje; yendo o volviendo, el de su trayecto (en emergencia, con baliza); atendiendo, 0.
 */
export function velocidadMovil(m: Movil, t: number): number {
  const fase = posicionMovil(m, t).fase;
  const mi = m.mision;
  if (fase === "atencion") return 0;
  if (!mi || fase === "ronda") return m.velocidad_kmh;
  const tr = fase === "ida" ? mi.ida : mi.vuelta;
  if (tr.velocidad_kmh != null) return tr.velocidad_kmh;
  const dur_s = (tr.hasta_ms - tr.desde_ms) / 1000;
  return dur_s > 0 ? Math.round((tr.largo_m / dur_s) * 3.6) : 0;
}

/** Lo que le falta de la ida a la hora `t`: por calles, desde la posición actual. Null si no va ni atiende. */
export function idaRestante(m: Movil, t: number): { fase: "ida" | "atencion"; ruta: Polilinea; llega_ms: number } | null {
  const mi = m.mision;
  if (!mi) return null;
  const fase = posicionMovil(m, t).fase;
  if (fase === "atencion") return { fase, ruta: [], llega_ms: mi.ida.hasta_ms };
  if (fase !== "ida") return null;
  const { ida } = mi;
  const dur = ida.hasta_ms - ida.desde_ms;
  const f = dur <= 0 ? 1 : Math.min(1, Math.max(0, (t - ida.desde_ms) / dur));
  return { fase, ruta: recortar(ida.geometria, f * ida.largo_m, ida.largo_m), llega_ms: ida.hasta_ms };
}

// ─── Eventos ─────────────────────────────────────────────────────────────────

/**
 * Un camino por calle ya calculado afuera (Mapbox): la línea y cuánto tarda. Sin él, se usa la
 * red de la demo, que no cubre toda la ciudad (fuera de ella queda en línea recta).
 */
export interface CaminoCalle {
  geometria: Polilinea;
  tiempo_s: number;
}

function trayecto(grafo: Grafo, desde: Coordenada, hasta: Coordenada, desde_ms: number, calle?: CaminoCalle | null): Trayecto {
  const c = cortarAlLlegar(calle && calle.geometria.length > 1 ? calle : caminoEntre(grafo, desde, hasta), hasta);
  const largo_m = largoM(c.geometria);
  const velocidad_kmh = c.tiempo_s > 0 ? Math.round((largo_m / c.tiempo_s) * 3.6) : 0;
  return { geometria: c.geometria, largo_m, desde_ms, hasta_ms: desde_ms + Math.round(c.tiempo_s * 1000), velocidad_kmh };
}

/** La misma ida, en el tiempo de una unidad en emergencia (PARAMETROS_MUNDO.factor_ida_emergencia). */
function enEmergencia(t: Trayecto, factor = PARAMETROS_MUNDO.factor_ida_emergencia / (CONFIG.criminal.ritmo ?? 1)): Trayecto {
  const velocidad_kmh = t.velocidad_kmh != null ? Math.round(t.velocidad_kmh / PARAMETROS_MUNDO.factor_ida_emergencia) : undefined;
  return { ...t, hasta_ms: t.desde_ms + Math.round((t.hasta_ms - t.desde_ms) * factor), ...(velocidad_kmh != null ? { velocidad_kmh } : {}) };
}

/**
 * La unidad se detiene en cuanto pasa por su destino. El camino por calle (Mapbox) puede pasar
 * por el punto y seguir hasta un retorno para entrar por la otra pista: en el mapa la patrulla
 * pasaba por el punto de corte y se alejaba, y llegaba minutos después de su ETA. El tiempo se
 * recorta en la misma proporción que el largo.
 */
export function cortarAlLlegar(c: CaminoCalle, hasta: Coordenada, radio_m = PARAMETROS_MUNDO.llegada_m): CaminoCalle {
  const g = c.geometria;
  const total = largoM(g);
  if (g.length < 3 || total <= 0) return c;
  let acumulado = 0;
  for (let i = 1; i < g.length - 1; i++) {
    acumulado += distanciaM(g[i - 1], g[i]);
    if (distanciaM(g[i], hasta) > radio_m) continue;
    return { geometria: [...g.slice(0, i + 1), hasta], tiempo_s: c.tiempo_s * Math.min(1, (acumulado + distanciaM(g[i], hasta)) / total) };
  }
  return c;
}

/** El punto de la ronda más cercano a `p` (dónde vuelve a entrar) y sus metros en la ronda. */
export function puntoDeRetoma(m: Movil, p: Coordenada): { punto: Coordenada; metros: number } {
  const r = proyectar(m.ronda.geometria, p);
  return { punto: r.punto, metros: r.metros };
}

/**
 * La unidad de contacto pasa a ir detrás del auto (src/mundo/contacto.ts): su ida es el trayecto
 * que le arma el mundo (la línea del auto, unos metros atrás, a su velocidad). Al final de la
 * línea espera sin fin; el final de la persecución la devuelve a su ronda (volverARonda).
 */
export function seguirAuto(m: Movil, t: number, ida: Trayecto, datos: { incidente_id: string; propuesta_id: string | null }): Movil {
  const base = asentar(m, t);
  const fin = ida.geometria[ida.geometria.length - 1];
  return {
    ...base,
    mision: {
      propuesta_id: datos.propuesta_id,
      incidente_id: datos.incidente_id,
      destino: { lat: fin[1], lon: fin[0] },
      ida,
      atiende_hasta_ms: SIN_FIN_MS,
      vuelta: sinVuelta(fin),
      retoma_m: puntoDeRetoma(base, fin).metros,
      seguimiento: true,
    },
  };
}

/** Deja la misión terminada fuera: la ronda sigue desde donde la retomó. */
export function asentar(m: Movil, t: number): Movil {
  if (!m.mision || t < m.mision.vuelta.hasta_ms) return m;
  return { ...m, ronda_desde_ms: m.mision.vuelta.hasta_ms, desfase_m: m.mision.retoma_m ?? 0, mision: null };
}

/**
 * La unidad llegó al destino de una misión que resuelve el incidente (y no la liberaron antes).
 * Devuelve el incidente y la hora de llegada, o null.
 */
export function llegada(m: Movil, t: number): { incidente_id: string; llamada_id: string | null; llego_ms: number } | null {
  const mi = m.mision;
  if (!mi?.resuelve || !mi.incidente_id || mi.liberada_antes || t < mi.ida.hasta_ms) return null;
  return { incidente_id: mi.incidente_id, llamada_id: mi.llamada_id ?? null, llego_ms: mi.ida.hasta_ms };
}

export interface DatosMision {
  destino: Punto;
  propuesta_id?: string | null;
  incidente_id?: string | null;
  atencion_min?: number;
  /** true: atención sin fin; no vuelve sola (la interceptora, #42). */
  quedarse?: boolean;
  /** true: al llegar resuelve el incidente y sigue su ronda sin quedarse a atender. */
  resuelve?: boolean;
  /** La llamada que resuelve al llegar. */
  llamada_id?: string | null;
  /** Caminos por calle ya calculados (Mapbox): ida al destino y vuelta al punto de retoma. */
  calles?: { ida?: CaminoCalle | null; vuelta?: CaminoCalle | null };
}

/** Vuelta pendiente de una unidad en escena: no empieza hasta que el operador la libera. */
function sinVuelta(destino: Coordenada): Trayecto {
  return { geometria: [destino, destino], largo_m: 0, desde_ms: SIN_FIN_MS, hasta_ms: SIN_FIN_MS };
}

/**
 * Despacho confirmado a la hora `t`: sale de donde esté (en ronda o en otra misión), va por
 * calles al destino, atiende y vuelve al inicio de su ronda. Con `quedarse`, atiende sin fin:
 * la vuelta se arma solo cuando el operador la libera. Solo se llama tras la confirmación del
 * operador (el agente propone, la persona decide).
 */
export function asignarMision(grafo: Grafo, m: Movil, t: number, datos: DatosMision): Movil {
  const base = asentar(m, t);
  const aqui = posicionMovil(base, t);
  const destino: Coordenada = [datos.destino.lon, datos.destino.lat];
  const conCalle = !!datos.calles?.ida && datos.calles.ida.geometria.length > 1;
  const idaNormal = trayecto(grafo, [aqui.lon, aqui.lat], destino, t, datos.calles?.ida);
  // A un incidente, en emergencia (con el camino de Mapbox; el del grafo ya trae su factor).
  const ida = datos.incidente_id && conCalle ? enEmergencia(idaNormal) : idaNormal;
  const quedarse = datos.quedarse === true;
  const resuelve = datos.resuelve === true && !quedarse;
  // Si resuelve, no se queda: al llegar sigue su ronda.
  const atencion_min = resuelve ? 0 : (datos.atencion_min ?? PARAMETROS_MUNDO.atencion_min);
  const atiende_hasta_ms = quedarse ? SIN_FIN_MS : ida.hasta_ms + Math.round(atencion_min * 60_000);
  // Vuelve al punto de su ronda más cercano al destino, no al inicio: sigue patrullando desde ahí.
  const retoma = puntoDeRetoma(base, destino);
  const vuelta = quedarse ? sinVuelta(destino) : trayecto(grafo, destino, retoma.punto, atiende_hasta_ms, datos.calles?.vuelta);
  // Solo importa de `t` en adelante: si ya iba a otra misión, esta la reemplaza.
  return {
    ...base,
    mision: {
      propuesta_id: datos.propuesta_id ?? null,
      incidente_id: datos.incidente_id ?? null,
      destino: datos.destino,
      ida,
      atiende_hasta_ms,
      vuelta,
      ...(quedarse ? { en_escena: true } : { retoma_m: retoma.metros }),
      ...(resuelve ? { resuelve: true, ...(datos.llamada_id ? { llamada_id: datos.llamada_id } : {}) } : {}),
    },
  };
}

/**
 * El operador libera la unidad antes de tiempo: vuelve desde donde está al punto de su ronda más
 * cercano. `calle`: el camino de vuelta ya calculado (Mapbox), hacia `puntoDeRetoma`.
 */
export function liberar(grafo: Grafo, m: Movil, t: number, calle?: CaminoCalle | null): Movil {
  const base = asentar(m, t);
  const mi = base.mision;
  if (!mi || t < mi.ida.desde_ms) return base;
  const aqui = posicionMovil(base, t);
  if (aqui.fase === "vuelta") return base;
  const retoma = puntoDeRetoma(base, [aqui.lon, aqui.lat]);
  const vuelta = trayecto(grafo, [aqui.lon, aqui.lat], retoma.punto, t, calle);
  return {
    ...base,
    mision: {
      ...mi,
      ida: { ...mi.ida, hasta_ms: Math.min(mi.ida.hasta_ms, t) },
      atiende_hasta_ms: t,
      vuelta,
      en_escena: false,
      retoma_m: retoma.metros,
      ...(t < mi.ida.hasta_ms ? { liberada_antes: true } : {}),
    },
  };
}

/**
 * La unidad queda en la escena (la que capturó el auto, #42): termina la ida si va en camino y
 * atiende sin fin. Solo el operador la saca (`liberar`). Si ya vuelve o está en ronda, no cambia.
 */
export function quedarseEnEscena(m: Movil, t: number): Movil {
  const base = asentar(m, t);
  const mi = base.mision;
  if (!mi || mi.en_escena) return base;
  const fase = posicionMovil(base, t).fase;
  if (fase !== "ida" && fase !== "atencion") return base;
  const destino = mi.ida.geometria[mi.ida.geometria.length - 1];
  return { ...base, mision: { ...mi, atiende_hasta_ms: SIN_FIN_MS, vuelta: sinVuelta(destino), en_escena: true } };
}

/**
 * Regreso automático (sin aprobación, #42): al capturar o al escapar, las unidades con misión
 * en ese incidente vuelven a su ronda desde donde están. Una unidad en escena no vuelve sola,
 * salvo con `incluye_escena` (escape: no hay escena que cuidar). Nunca manda la unidad a un
 * punto nuevo: solo de vuelta a su ronda. `volvio` dice si hay que avisar en la bitácora.
 */
export function liberarAutomatico(
  grafo: Grafo,
  m: Movil,
  t: number,
  op: { incidente_id: string | null; incluye_escena?: boolean },
  calle?: CaminoCalle | null,
): { movil: Movil; volvio: boolean } {
  const base = asentar(m, t);
  const mi = base.mision;
  if (!mi || (op.incidente_id !== null && mi.incidente_id !== op.incidente_id)) return { movil: base, volvio: false };
  if (mi.en_escena && !op.incluye_escena) return { movil: base, volvio: false };
  const fase = posicionMovil(base, t).fase;
  if (fase !== "ida" && fase !== "atencion") return { movil: base, volvio: false };
  return { movil: liberar(grafo, base, t, calle), volvio: true };
}

/** Próxima hora (ms) en que cambia la fase del móvil después de `t`. Null si sigue en ronda. */
export function proximoCambio(m: Movil, t: number): number | null {
  const mi = m.mision;
  if (!mi) return null;
  for (const h of [mi.ida.desde_ms, mi.ida.hasta_ms, mi.atiende_hasta_ms, mi.vuelta.hasta_ms]) {
    // En escena: la atención no tiene fin; no hay alarma que agendar.
    if (h >= SIN_FIN_MS) return null;
    if (h > t) return h;
  }
  return null;
}
