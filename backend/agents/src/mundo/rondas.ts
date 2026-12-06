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
import { distanciaM, largoM, puntoALo, recortar, sinRepetidos } from "../../../shared/tactico/geo";
import { camino, dijkstra, fuentesDesde, type Grafo, type Peso } from "../../../shared/tactico/red";

export const PARAMETROS_MUNDO = {
  /** Velocidad de patrullaje, km/h. Simulado. */
  velocidad_ronda_kmh: 25,
  /** Minutos que la unidad queda atendiendo en el destino antes de volver. Simulado. */
  atencion_min: 10,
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
  return mejor ?? { geometria: [desde, hasta], tiempo_s: distanciaM(desde, hasta) / (30 / 3.6) };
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
    // De vuelta en el inicio de la ronda: la retoma desde el metro 0.
    p = enRonda(m, mi.vuelta.hasta_ms, 0, t);
  }
  return { fase, lon: p[0], lat: p[1], incidente_id: fase === "ronda" ? null : mi?.incidente_id ?? null };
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

function trayecto(grafo: Grafo, desde: Coordenada, hasta: Coordenada, desde_ms: number): Trayecto {
  const c = caminoEntre(grafo, desde, hasta);
  return { geometria: c.geometria, largo_m: largoM(c.geometria), desde_ms, hasta_ms: desde_ms + Math.round(c.tiempo_s * 1000) };
}

/** Deja la misión terminada fuera: la ronda sigue desde donde la retomó. */
export function asentar(m: Movil, t: number): Movil {
  if (!m.mision || t < m.mision.vuelta.hasta_ms) return m;
  return { ...m, ronda_desde_ms: m.mision.vuelta.hasta_ms, desfase_m: 0, mision: null };
}

export interface DatosMision {
  destino: Punto;
  propuesta_id?: string | null;
  incidente_id?: string | null;
  atencion_min?: number;
  /** true: atención sin fin; no vuelve sola (la interceptora, #42). */
  quedarse?: boolean;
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
  const ida = trayecto(grafo, [aqui.lon, aqui.lat], destino, t);
  const quedarse = datos.quedarse === true;
  const atiende_hasta_ms = quedarse
    ? SIN_FIN_MS
    : ida.hasta_ms + Math.round((datos.atencion_min ?? PARAMETROS_MUNDO.atencion_min) * 60_000);
  const vuelta = quedarse ? sinVuelta(destino) : trayecto(grafo, destino, base.ronda.geometria[0], atiende_hasta_ms);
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
      ...(quedarse ? { en_escena: true } : {}),
    },
  };
}

/** El operador libera la unidad antes de tiempo: vuelve desde donde está. */
export function liberar(grafo: Grafo, m: Movil, t: number): Movil {
  const base = asentar(m, t);
  const mi = base.mision;
  if (!mi || t < mi.ida.desde_ms) return base;
  const aqui = posicionMovil(base, t);
  if (aqui.fase === "vuelta") return base;
  const vuelta = trayecto(grafo, [aqui.lon, aqui.lat], base.ronda.geometria[0], t);
  return {
    ...base,
    mision: { ...mi, ida: { ...mi.ida, hasta_ms: Math.min(mi.ida.hasta_ms, t) }, atiende_hasta_ms: t, vuelta, en_escena: false },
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
): { movil: Movil; volvio: boolean } {
  const base = asentar(m, t);
  const mi = base.mision;
  if (!mi || (op.incidente_id !== null && mi.incidente_id !== op.incidente_id)) return { movil: base, volvio: false };
  if (mi.en_escena && !op.incluye_escena) return { movil: base, volvio: false };
  const fase = posicionMovil(base, t).fase;
  if (fase !== "ida" && fase !== "atencion") return { movil: base, volvio: false };
  return { movil: liberar(grafo, base, t), volvio: true };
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
