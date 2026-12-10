// El criminal simulado del mundo vivo (D30, #39). Puro y determinista: misma semilla, misma ruta.
//
// 1. ajustarDesvio: la ruta más probable del motor queda en ≤ 1 − desvio_minimo. Así el
//    criminal no siempre hace lo que predice el motor.
// 2. sortear: elige una ruta con un PRNG con semilla (mulberry32).
// 3. trazarHuida: en cada cruce donde otra ruta se separa, puede cambiarse a ella
//    (prob_cambio_en_cruce, mismo PRNG).
// 4. posicionCriminal: dónde va el auto, como función del tiempo. Sin reloj ni proceso.
// 5. revisarCriminal: quién lo ve (avistamiento) y si terminó (atrapado o escapado).
//
// La ruta sorteada es la verdad: vive solo en MundoAgent. Nunca va al motor, al incidente ni
// al panel.

import { CONFIG } from "../config";
import type { Coordenada, Polilinea, Unidad } from "../contrato";
import { distanciaM, largoM, proyectar, puntoALo } from "../../../shared/tactico/geo";
import { entornoDe, nombreEntorno, probabilidadDetencion, resultadoIntento, textoIntento, type IntentoDetencion } from "./detencion";
import { revisarEvento, type EventoHuida } from "./eventos";

export type ParametrosCriminal = typeof CONFIG.criminal;

/** Lo mínimo de una ruta del motor (RutaHuida calza). */
export interface RutaSorteable {
  id: string;
  probabilidad: number;
  polilinea: Polilinea;
  /** Segundos del auto de punta a punta según el motor (Mapbox). Sin ella, velocidad_auto_kmh. */
  duracion_s?: number;
  /** Lo mismo con el nombre de RutaHuida del motor. */
  segundos?: number;
}

/** La huida que eligió el criminal. La verdad del mundo vivo. */
export interface HuidaCriminal {
  /** Ruta del motor con la que partió. */
  ruta_inicial: string;
  /** Ruta por la que termina (otra si se cambió en un cruce). */
  ruta_final: string;
  /** Metros desde el origen donde se cambió de ruta. Null si no se cambió. */
  cambio_en_m: number | null;
  /** Trazado por calle, del origen al final. [lon, lat]. */
  linea: Polilinea;
  largo_m: number;
  /** Probabilidades ajustadas con que se sorteó (por id de ruta). */
  probabilidades: Record<string, number>;
  semilla: number;
  /**
   * km/h del auto: el ritmo que el motor le estima a la ruta con que partió (largo / duración).
   * Así el auto llega a cada punto cuando el plan dice. Ausente: velocidad_auto_kmh.
   */
  velocidad_kmh?: number;
}

// ─── Azar con semilla ───────────────────────────────────────────────────────

/** PRNG mulberry32: números en [0, 1). Misma semilla, misma secuencia. */
export function mulberry32(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash entero estable de un texto (FNV-1a). */
export function hashTexto(texto: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Semilla del sorteo: la de CONFIG si hay, si no el hash del ID del crimen. */
export function semillaDe(crimenId: string, fija: number | null = CONFIG.criminal.semilla): number {
  return fija ?? hashTexto(crimenId);
}

// ─── Sorteo ─────────────────────────────────────────────────────────────────

/**
 * D30: la más probable queda en ≤ 1 − desvio. El exceso se reparte entre las otras según su
 * peso. Con una sola ruta no hay a dónde repartir: queda igual.
 */
export function ajustarDesvio(probs: readonly number[], desvio = CONFIG.criminal.desvio_minimo): number[] {
  const total = probs.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return probs.map(() => 1 / Math.max(1, probs.length));
  const p = probs.map((x) => Math.max(0, x) / total);
  if (p.length < 2) return p;
  const tope = 1 - desvio;
  const i = p.indexOf(Math.max(...p));
  if (p[i] <= tope) return p;
  const exceso = p[i] - tope;
  const resto = 1 - p[i];
  return p.map((x, k) => {
    if (k === i) return tope;
    // Sin peso en las otras: el exceso se reparte en partes iguales.
    return resto > 0 ? x + (exceso * x) / resto : exceso / (p.length - 1);
  });
}

/** Índice sorteado según `probs` (suman 1) con el número `u` en [0, 1). */
export function elegir(probs: readonly number[], u: number): number {
  let acumulado = 0;
  for (let i = 0; i < probs.length; i++) {
    acumulado += probs[i];
    if (u < acumulado) return i;
  }
  return probs.length - 1;
}

/** Sortea una ruta: índice según las probabilidades ajustadas y el PRNG con semilla. */
export function sortear(probs: readonly number[], semilla: number, desvio = CONFIG.criminal.desvio_minimo): number {
  return elegir(ajustarDesvio(probs, desvio), mulberry32(semilla)());
}

/** Metros desde el inicio donde `b` se separa de `a` (fin del tramo común). 0 si no comparten. */
export function separacionM(a: Polilinea, b: Polilinea, umbral_m = 30): number {
  const largo = largoM(a);
  const paso = 20;
  let comun = 0;
  for (let m = 0; m <= largo; m += paso) {
    if (proyectar(b, puntoALo(a, m)).distancia > umbral_m) break;
    comun = m;
  }
  return comun;
}

/**
 * La huida completa: sortea la ruta inicial y, en cada cruce donde otra ruta se separa, se
 * cambia a ella con `prob_cambio_en_cruce`. A lo más un cambio. Mismo PRNG: misma semilla,
 * misma huida.
 */
export function trazarHuida(
  rutas: readonly RutaSorteable[],
  semilla: number,
  p: Pick<ParametrosCriminal, "desvio_minimo" | "prob_cambio_en_cruce"> & Partial<ParametrosCriminal> = CONFIG.criminal,
): HuidaCriminal | null {
  const validas = rutas.filter((r) => r.polilinea.length >= 2);
  if (!validas.length) return null;
  const rng = mulberry32(semilla);
  const ajustadas = ajustarDesvio(validas.map((r) => r.probabilidad), p.desvio_minimo);
  const inicial = validas[elegir(ajustadas, rng())];
  let linea = inicial.polilinea;
  let final = inicial;
  let cambio_en_m: number | null = null;

  // Cruces: donde cada otra ruta se separa de la elegida, en orden de recorrido.
  const cruces = validas
    .filter((r) => r !== inicial)
    .map((r) => ({ r, m: separacionM(inicial.polilinea, r.polilinea) }))
    .filter((x) => x.m > 0)
    .sort((a, b) => a.m - b.m || (a.r.id < b.r.id ? -1 : 1));
  for (const c of cruces) {
    if (rng() >= p.prob_cambio_en_cruce) continue;
    const corte = proyectar(c.r.polilinea, puntoALo(inicial.polilinea, c.m)).metros;
    const antes = recorte(inicial.polilinea, 0, c.m);
    const despues = recorte(c.r.polilinea, corte, largoM(c.r.polilinea));
    linea = [...antes, ...despues.slice(1)];
    final = c.r;
    cambio_en_m = Math.round(c.m);
    break;
  }

  const probabilidades: Record<string, number> = {};
  validas.forEach((r, i) => (probabilidades[r.id] = Math.round(ajustadas[i] * 1000) / 1000));
  const velocidad_kmh = velocidadDeRuta(inicial, p);
  return {
    ruta_inicial: inicial.id,
    ruta_final: final.id,
    cambio_en_m,
    linea,
    largo_m: Math.round(largoM(linea)),
    probabilidades,
    semilla,
    ...(velocidad_kmh !== null ? { velocidad_kmh } : {}),
  };
}

/** km/h de la ruta según su duración, dentro de [velocidad_min_kmh, velocidad_max_kmh]. Null sin duración o con la opción apagada. */
function velocidadDeRuta(r: RutaSorteable, p: Partial<ParametrosCriminal>): number | null {
  const q = { ...CONFIG.criminal, ...p };
  const segundos = r.duracion_s ?? r.segundos;
  if (!q.velocidad_desde_ruta || !segundos || segundos <= 0) return null;
  const kmh = (largoM(r.polilinea) / segundos) * 3.6;
  return Math.round(Math.min(q.velocidad_max_kmh, Math.max(q.velocidad_min_kmh, kmh)) * 10) / 10;
}

/** Velocidad con que se mueve el auto de esta huida. */
export function velocidadDe(huida: Pick<HuidaCriminal, "velocidad_kmh">, p: Pick<ParametrosCriminal, "velocidad_auto_kmh"> = CONFIG.criminal): number {
  return (huida.velocidad_kmh ?? p.velocidad_auto_kmh) * (CONFIG.criminal.ritmo ?? 1);
}

/** Parte de la línea entre dos metros (incluye los extremos). */
function recorte(linea: Polilinea, desde: number, hasta: number): Polilinea {
  const salida: Polilinea = [puntoALo(linea, desde)];
  let acumulado = 0;
  for (let i = 1; i < linea.length; i++) {
    acumulado += distanciaM(linea[i - 1], linea[i]);
    if (acumulado > desde && acumulado < hasta) salida.push(linea[i]);
  }
  salida.push(puntoALo(linea, hasta));
  return salida;
}

// ─── Posición en el tiempo ──────────────────────────────────────────────────

export interface PosicionCriminal {
  punto: Coordenada;
  /** Metros recorridos desde el origen. */
  recorrido_m: number;
  /** true si ya llegó al final de la ruta. */
  terminada: boolean;
}

/** Dónde va el auto a la hora `t_ms`: velocidad constante sobre la línea desde `inicio_ms`. */
export function posicionCriminal(linea: Polilinea, inicio_ms: number, velocidad_kmh: number, t_ms: number): PosicionCriminal {
  const largo = largoM(linea);
  const s = Math.max(0, t_ms - inicio_ms) / 1000;
  const recorrido = Math.min(largo, (velocidad_kmh / 3.6) * s);
  return { punto: puntoALo(linea, recorrido), recorrido_m: recorrido, terminada: recorrido >= largo };
}

/**
 * El auto en el mundo a la hora `t_ms`, o null si ya terminó (atrapado o escapado): tras el
 * final no se simula ni se expone más (#42).
 */
export function autoEnMundo(
  criminal: { huida: Pick<HuidaCriminal, "linea" | "velocidad_kmh">; inicio_ms: number } | null,
  final: FinalCriminal | null,
  t_ms: number,
): PosicionCriminal | null {
  if (!criminal || final) return null;
  return posicionCriminal(criminal.huida.linea, criminal.inicio_ms, velocidadDe(criminal.huida), t_ms);
}

// ─── Revisión ───────────────────────────────────────────────────────────────

/**
 * Cómo terminó: "corte" (lo encerraron en un punto apostado), un evento de la huida (choque, a pie,
 * panne; src/criminal/eventos.ts) o, en el escape, "fin_ruta", "lejos" o "sin_rastro". `lugar`:
 * donde pasó, [lon, lat].
 */
export type ComoTermino = "corte" | EventoHuida | "fin_ruta" | "lejos" | "sin_rastro";

export type FinalCriminal =
  | { resultado: "atrapado"; unidad: string; central: string; texto: string; probabilidad?: number; como?: ComoTermino; lugar?: Coordenada }
  | { resultado: "escapado"; texto: string; como?: ComoTermino; lugar?: Coordenada };

export interface RevisionCriminal {
  posicion: PosicionCriminal;
  /** Móviles a ≤ radio_avistamiento_m del auto que no lo veían en la revisión anterior. */
  nuevos_avistamientos: { unidad: Unidad; distancia_m: number }[];
  /** Todos los que lo ven ahora (para la próxima revisión). */
  cerca: string[];
  final: FinalCriminal | null;
  /** Intentos de detención fallidos en esta revisión (el auto siguió). */
  intentos: IntentoDetencion[];
}

export interface EntradaRevision {
  huida: Pick<HuidaCriminal, "linea" | "velocidad_kmh">;
  inicio_ms: number;
  t_ms: number;
  unidades: readonly Unidad[];
  /** Móviles que ya lo veían en la revisión anterior. */
  cerca_antes: readonly string[];
  /** Móviles con un despacho confirmado en este incidente (misión). */
  con_mision: ReadonlySet<string>;
  /** Para el azar de cada intento de detención (semilla por crimen y unidad). */
  crimen_id?: string;
  /** Unidades que ya intentaron detenerlo (cada una intenta una vez). */
  intentados?: ReadonlySet<string>;
  /** La unidad de contacto que va detrás, si hay. */
  contacto?: string | null;
  /** Hora de la revisión anterior (para los eventos de la huida). Sin ella, revision_s antes. */
  t_anterior_ms?: number;
}

/**
 * Revisa el auto a la hora `t_ms`:
 * - avistamiento: un móvil a ≤ radio_avistamiento_m;
 * - atrapado: el auto llega al punto donde espera un móvil con misión confirmada. El móvil ya
 *   llegó a su destino (fase "atencion"), ese destino está sobre la ruta del auto
 *   (≤ radio_atrapado_m) y el móvil llegó antes que el auto. No basta con que el móvil esté
 *   sobre la ruta mientras va: tiene que estar en su punto, como se ve en el mapa;
 * - escapado: el auto terminó la ruta, salió del radio de escape o pasaron max_persecucion_s
 *   desde la llamada sin captura y sin una patrulla que llegue a tiempo a un punto de su ruta.
 *
 * La captura se mide en metros sobre la ruta, no por cercanía en una revisión: aunque el auto
 * pase entre dos revisiones (revision_s), la captura no se pierde.
 */
export function revisarCriminal(e: EntradaRevision, p: ParametrosCriminal = CONFIG.criminal): RevisionCriminal {
  const posicion = posicionCriminal(e.huida.linea, e.inicio_ms, velocidadDe(e.huida, p), e.t_ms);
  const antes = new Set(e.cerca_antes);
  const cerca: string[] = [];
  const nuevos: RevisionCriminal["nuevos_avistamientos"] = [];

  for (const u of [...e.unidades].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const pu: Coordenada = [u.lon, u.lat];
    const d = distanciaM(pu, posicion.punto);
    if (d <= p.radio_avistamiento_m) {
      cerca.push(u.id);
      if (!antes.has(u.id)) nuevos.push({ unidad: u, distancia_m: Math.round(d) });
    }
  }
  const intentos: IntentoDetencion[] = [];
  let final: FinalCriminal | null = captura(e, posicion, p, intentos);
  if (!final && !posicion.terminada && p.eventos?.activo) final = eventoDeHuida(e, posicion, p);
  if (!final) {
    const lejos = distanciaM(e.huida.linea[0], posicion.punto) > p.radio_escape_m;
    // El tope de tiempo no corta una captura que ya viene: una patrulla va o espera en un punto
    // de la ruta y llega antes que el auto.
    const sinRastro = (e.t_ms - e.inicio_ms) * (CONFIG.criminal.ritmo ?? 1) >= p.max_persecucion_s * 1000 && !capturaEnCamino(e, posicion, p);
    if (posicion.terminada || lejos || sinRastro) {
      final = {
        resultado: "escapado",
        como: posicion.terminada ? "fin_ruta" : lejos ? "lejos" : "sin_rastro",
        texto: posicion.terminada
          ? "El auto llegó al final de su ruta sin que un móvil lo alcanzara. Escapó."
          : lejos
            ? "El auto salió del radio de búsqueda. Escapó."
            : `Pasaron ${Math.round(p.max_persecucion_s / 60)} min sin que un móvil lo alcanzara: se perdió el rastro. Escapó.`,
      };
    }
  }
  return { posicion, nuevos_avistamientos: nuevos, cerca, final, intentos };
}

/**
 * El móvil que atrapa al auto a la hora de la revisión, o null. De los que esperan en su punto,
 * gana el primero que el auto alcanza en su ruta (empate: el ID menor).
 */
function captura(e: EntradaRevision, posicion: PosicionCriminal, p: ParametrosCriminal, intentos: IntentoDetencion[] = []): FinalCriminal | null {
  if (p.detencion?.activo) return intentoDeDetencion(e, posicion, p, intentos);
  let mejor: { u: Unidad; metros: number } | null = null;
  for (const u of e.unidades) {
    if (!e.con_mision.has(u.id) || u.mision?.fase !== "atencion") continue;
    const enRuta = proyectar(e.huida.linea, [u.lon, u.lat]);
    if (enRuta.distancia > p.radio_atrapado_m) continue;
    // Llegó antes que el auto: a la hora de su llegada, el auto no había pasado su punto.
    const llega_ms = Date.parse(u.mision.llega_en);
    const autoAlLlegar = Number.isFinite(llega_ms) ? posicionCriminal(e.huida.linea, e.inicio_ms, velocidadDe(e.huida, p), llega_ms).recorrido_m : Infinity;
    if (autoAlLlegar > enRuta.metros) continue;
    // El auto ya llegó a su punto.
    if (posicion.recorrido_m < enRuta.metros - p.radio_atrapado_m) continue;
    if (!mejor || enRuta.metros < mejor.metros || (enRuta.metros === mejor.metros && u.id < mejor.u.id)) mejor = { u, metros: enRuta.metros };
  }
  if (!mejor) return null;
  const { u } = mejor;
  return {
    resultado: "atrapado",
    unidad: u.id,
    central: u.central,
    texto: `El auto llegó al punto donde esperaba el móvil ${u.id} y quedó atrapado.`,
  };
}

/**
 * Las patrullas que esperan en su punto de la ruta, llegaron antes que el auto y el auto ya
 * alcanzó: las que pueden intentar detenerlo ahora. En orden de recorrido (empate: ID menor).
 */
function enSuPunto(e: EntradaRevision, posicion: PosicionCriminal, p: ParametrosCriminal): { u: Unidad; metros: number }[] {
  const lista: { u: Unidad; metros: number }[] = [];
  for (const u of e.unidades) {
    if (!e.con_mision.has(u.id) || u.mision?.fase !== "atencion") continue;
    const enRuta = proyectar(e.huida.linea, [u.lon, u.lat]);
    if (enRuta.distancia > p.radio_atrapado_m) continue;
    const llega_ms = Date.parse(u.mision.llega_en);
    const autoAlLlegar = Number.isFinite(llega_ms) ? posicionCriminal(e.huida.linea, e.inicio_ms, velocidadDe(e.huida, p), llega_ms).recorrido_m : Infinity;
    if (autoAlLlegar > enRuta.metros) continue;
    if (posicion.recorrido_m < enRuta.metros - p.radio_atrapado_m) continue;
    lista.push({ u, metros: enRuta.metros });
  }
  return lista.sort((a, b) => a.metros - b.metros || (a.u.id < b.u.id ? -1 : 1));
}

/**
 * Intento de detención (src/criminal/detencion.ts): el auto llega a un punto donde esperan
 * patrullas. Intentan una vez por punto; lo detienen con la probabilidad que dan el encajonamiento,
 * el entorno y la velocidad. Los intentos fallidos van a `intentos` y el auto sigue.
 */
function intentoDeDetencion(e: EntradaRevision, posicion: PosicionCriminal, p: ParametrosCriminal, intentos: IntentoDetencion[]): FinalCriminal | null {
  const d = p.detencion;
  const hechos = new Set(e.intentados ?? []);
  const hora = new Date(e.t_ms).toISOString();
  const kmh = e.huida.velocidad_kmh ?? p.velocidad_auto_kmh;
  const contacto = e.contacto ? e.unidades.find((u) => u.id === e.contacto) : undefined;
  const encajonado =
    !!contacto &&
    distanciaM([contacto.lon, contacto.lat], posicion.punto) <= d.encajonado_m &&
    proyectar(e.huida.linea, [contacto.lon, contacto.lat]).metros <= posicion.recorrido_m + 1;
  const candidatas = enSuPunto(e, posicion, p).filter((x) => !hechos.has(x.u.id));
  for (const c of candidatas) {
    if (hechos.has(c.u.id)) continue;
    const punto: Coordenada = [c.u.lon, c.u.lat];
    const grupo = candidatas.filter((x) => distanciaM([x.u.lon, x.u.lat], punto) <= d.mismo_punto_m);
    for (const g of grupo) hechos.add(g.u.id);
    const entorno = entornoDe(punto, hora, d);
    const prob = probabilidadDetencion({ encajonado, en_el_punto: grupo.length, entorno, velocidad_kmh: kmh }, d);
    const azar = mulberry32(hashTexto(`${e.crimen_id ?? ""}:detencion:${c.u.id}`))();
    const resultado = resultadoIntento(prob, azar, entorno, d);
    const texto = textoIntento({ unidad: c.u.id, resultado, entorno, encajonado, en_el_punto: grupo.length, velocidad_alta: kmh >= d.velocidad_alta_kmh });
    if (resultado === "atrapado") return { resultado: "atrapado", unidad: c.u.id, central: c.u.central, texto, probabilidad: prob, como: "corte", lugar: punto };
    intentos.push({ unidad: c.u.id, central: c.u.central, resultado, probabilidad: prob, punto, entorno, encajonado, en_el_punto: grupo.length, hora, texto });
  }
  return null;
}

/**
 * Evento de la huida (src/criminal/eventos.ts) entre la revisión anterior y esta: choque, a pie o
 * panne. Las unidades del caso son las con misión (y la de contacto): las que presionan y las que
 * llegan tras el evento.
 */
function eventoDeHuida(e: EntradaRevision, posicion: PosicionCriminal, p: ParametrosCriminal): FinalCriminal | null {
  const ritmo = CONFIG.criminal.ritmo ?? 1;
  const desde = e.t_anterior_ms ?? e.t_ms - p.revision_s * 1000;
  const segundos = (Math.max(0, e.t_ms - Math.max(desde, e.inicio_ms)) / 1000) * ritmo;
  const hora = new Date(e.t_ms).toISOString();
  const entorno = entornoDe(posicion.punto, hora, p.detencion);
  const del_caso = e.unidades.filter((u) => e.con_mision.has(u.id) || u.id === e.contacto);
  const azar = mulberry32(hashTexto(`${e.crimen_id ?? ""}:evento:${e.t_ms}`));
  const r = revisarEvento({
    punto: posicion.punto,
    segundos,
    entorno,
    donde: nombreEntorno(entorno),
    velocidad_kmh: e.huida.velocidad_kmh ?? p.velocidad_auto_kmh,
    del_caso,
    azar,
  }, p.eventos);
  if (!r) return null;
  if (r.detenido && r.unidad) {
    return { resultado: "atrapado", unidad: r.unidad.id, central: r.unidad.central, texto: r.texto, probabilidad: r.probabilidad, como: r.evento, lugar: r.punto };
  }
  return { resultado: "escapado", texto: r.texto, como: r.evento, lugar: r.punto };
}

/**
 * true si una patrulla con misión va (o ya espera) a un punto de la ruta del auto que el auto
 * todavía no pasa, y llega antes que él. Es la captura que viene: el tope de tiempo la espera.
 */
function capturaEnCamino(e: EntradaRevision, posicion: PosicionCriminal, p: ParametrosCriminal): boolean {
  const v = velocidadDe(e.huida, p) / 3.6;
  return e.unidades.some((u) => {
    if (!e.con_mision.has(u.id) || !u.mision) return false;
    const destino: Coordenada = [u.mision.destino.lon, u.mision.destino.lat];
    const enRuta = proyectar(e.huida.linea, destino);
    if (enRuta.distancia > p.radio_atrapado_m || enRuta.metros < posicion.recorrido_m) return false;
    const llega_ms = Date.parse(u.mision.llega_en);
    const autoLlega_ms = e.inicio_ms + (enRuta.metros / v) * 1000;
    return Number.isFinite(llega_ms) && llega_ms <= autoLlega_ms;
  });
}
