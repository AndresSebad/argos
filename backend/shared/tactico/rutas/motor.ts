// Motor de rutas de huida (issues #18 y #19, D26). Puro y determinista: sin Math.random ni reloj.
//
// rutasProbables: del origen del incidente a cada salida (acceso a autopista o límite comunal)
// a ≤ radio, por calle con el cliente de rutas (D20: fixtures por defecto). Quita las casi
// iguales, puntúa cada una (escape + dirección + historial, pesos D26) y pasa a probabilidades
// con softmax.
// actualizar: cada señal con lugar y hora mueve las probabilidades según qué tan cerca queda
// de donde estaría el auto en cada ruta a esa hora (σ D26). Un eco (repost) no cuenta.
//
// Las rutas calzan con RutaPredicha (la usan límites y el plan): se agregan campos.

import { avistamientos, msDe, normalizarEntrada } from "../avistamientos";
import { comunaDe, nombreComuna } from "../comunas";
import { diferenciaAngular, distanciaALinea, distanciaM, largoM, proyectar, puntoALo, recortar, redondearCoord, rumbo, rumboDeDireccion } from "../geo";
import { conParametros, PARAMETROS, type CambiosParametros, type Parametros } from "../parametros";
import type { Camino, Grafo } from "../red";
import { ARCHIVO_SALIDAS, type Salida, type TipoSalida } from "../salidas/index";
import { grafoEmpaquetado, RED } from "../tiempos";
import { NODOS_TRONCAL } from "../troncal";
import type { CodigoComuna, Coordenada, DireccionHuida, EntradaMotor, Origen, Polilinea, RutaProbable } from "../tipos";
import { crearClienteRutas, FUENTE_RUTAS, type ClienteRutas, type RutaCalle } from "./cliente";

// ─── Parámetros ──────────────────────────────────────────────────────────────

/** Parámetros propios del motor de rutas. Los de D26 (pesos, σ, radio) están en parametros.ts. */
export interface ParametrosRutas {
  /** escape = exp(−minutos / escape_min). */
  escape_min: number;
  /** Largo del primer tramo con que se mide el rumbo de la ruta, metros. */
  primer_tramo_m: number;
  /** Dos rutas son casi iguales si comparten más que esta fracción del trazado (queda la más corta). */
  solape_max: number;
  /** Un punto de una ruta está "sobre" otra si queda a menos de esto, metros. */
  solape_m: number;
  /** Rutas que se devuelven: entre min_rutas y max_rutas. */
  min_rutas: number;
  max_rutas: number;
  /** Sobre min_rutas, una ruta con menos probabilidad que esto no se devuelve. */
  prob_min_ruta: number;
  /** Un hecho cuenta para el historial si queda a menos de esto de la ruta, metros. */
  historial_m: number;
  /** Días hacia atrás de los hechos del historial. */
  historial_dias: number;
  /** Temperatura del softmax (1 = softmax simple). */
  temperatura: number;
  /** El auto que huye va a la velocidad de Mapbox (driving, sin tráfico) × este factor. */
  factor_velocidad: number;
  /** Un punto clave de la red a menos de esto de la ruta queda en camino.nodos, metros. */
  nodo_en_ruta_m: number;
  /** Con fixtures, si falta el origen exacto, se usa el punto clave más cercano a menos de esto. */
  ajuste_origen_m: number;
  /**
   * Margen de velocidad del auto al ubicarlo a la hora de una señal: puede ir entre
   * velocidad × margen_velocidad[0] y velocidad × margen_velocidad[1]. [1, 1] = un solo punto.
   */
  margen_velocidad: readonly [number, number];
  /** Una señal es compatible si queda a ≤ esto × σ de alguna ruta. */
  sigmas_compatible: number;
  /** Confianza de una señal que no la trae. */
  confianza_por_defecto: number;
}

export const PARAMETROS_RUTAS: ParametrosRutas = {
  escape_min: 4,
  primer_tramo_m: 500,
  solape_max: 0.8,
  solape_m: 40,
  min_rutas: 3,
  max_rutas: 5,
  prob_min_ruta: 0.05,
  historial_m: 300,
  historial_dias: 30,
  temperatura: 1,
  factor_velocidad: 1,
  nodo_en_ruta_m: 80,
  ajuste_origen_m: 300,
  margen_velocidad: [0.7, 1.4],
  sigmas_compatible: 3,
  confianza_por_defecto: 0.5,
};

// ─── Tipos ───────────────────────────────────────────────────────────────────

/** Un hecho del historial (tabla `hechos` de D1). El motor no lee D1: llegan como argumento. */
export interface HechoHistorial {
  lat: number;
  lon: number;
  /** Fecha ISO del hecho. */
  ocurrio_en: string;
  /** Tipo de delito. Si el incidente y el hecho traen tipo, deben ser iguales. */
  tipo?: string | null;
  simulado?: boolean;
}

/** Forma simple del incidente: origen, hora y dirección reportada. */
export interface IncidenteRutas {
  id?: string;
  origen: { lat: number; lon: number };
  /** Hora ISO en que el auto estaba en el origen. */
  hora: string;
  direccion?: DireccionHuida | null;
  tipo?: string | null;
  /** Señal que dio el origen (la llamada). */
  senal_id?: string | null;
  simulada?: boolean;
}

export interface OpcionesRutas {
  /** Cliente de rutas (D20). Por defecto, fixtures: sin red. */
  cliente?: ClienteRutas;
  /** Cambios a D26 (pesos, sigma_m, radio_candidatas_m). */
  parametros?: CambiosParametros;
  /** Cambios a los parámetros propios del motor de rutas. */
  ajustes?: Partial<ParametrosRutas>;
  /** Hechos del historial (D1). Sin ellos, el término historial vale 0. */
  hechos?: HechoHistorial[];
  /** Salidas candidatas. Por defecto, las de salidas.json. */
  salidas?: Salida[];
  /** Grafo de la red troncal (para camino.nodos y tiempos). Por defecto, el empaquetado. */
  grafo?: Grafo;
}

/** Valor de cada término y lo que aporta (valor × peso D26). */
export interface TerminosRuta {
  escape: number;
  direccion: number;
  historial: number;
}

export interface SalidaDeRuta {
  id: string;
  nombre: string;
  tipo: TipoSalida;
  lat: number;
  lon: number;
  comuna: string;
  comuna_vecina: string | null;
}

/** Lo que límites (D19) y el plan leen de una ruta: el camino por calle con sus tiempos. */
export interface RutaPredicha {
  id: string;
  /** Salida donde termina la ruta. */
  destino: string;
  nombre_destino: string;
  /** El camino, con tiempo_s real del auto desde el origen. */
  camino: Camino;
  /** Segundos del auto desde el origen hasta cada punto clave de la red que pasa. */
  tiempos: Map<string, number>;
  probabilidad: number;
  senales: string[];
  puntaje: number;
  /** 0 a 1: qué tanto calza con la dirección reportada (0,5 si no se sabe). */
  alineacion: number;
}

/** Una ruta probable. Calza con RutaPredicha (límites y el plan la usan). */
export interface RutaHuida extends RutaPredicha {
  /** "R1", "R2"... por probabilidad inicial. */
  id: string;
  /** Igual a `linea` (forma de RutaProbable y RutaIntercepcion). */
  polilinea: Polilinea;
  /** Segundos del auto desde el origen hasta cada vértice de la línea (RutaIntercepcion). */
  tiempos_s: number[];
  /** Nombre para los textos: "hacia <salida>". */
  nombre: string;
  salida: SalidaDeRuta;
  /** Trazado por calle, del origen a la salida. [lon, lat]. */
  linea: Polilinea;
  metros: number;
  /** Segundos del auto hasta la salida (Mapbox × factor_velocidad). */
  segundos: number;
  /** Minutos hasta la salida (autopista u otra comuna), con un decimal. Lo que mide el escape. */
  minutos: number;
  /** Rumbo de los primeros metros, grados. */
  rumbo_inicial: number;
  /** Hechos parecidos a ≤ historial_m de la ruta. */
  hechos_cerca: number;
  terminos: TerminosRuta;
  aportes: TerminosRuta;
  /** Probabilidad de la primera estimación (solo con la llamada). */
  probabilidad_inicial: number;
  /** Probabilidad sin redondear (para seguir actualizando sin acumular error). */
  probabilidad_exacta: number;
  /** Hora ISO en que el auto estaba en el origen. */
  hora_origen: string;
  explicacion: string;
  fuente: string;
}

export interface SupuestosRutas {
  pesos: { escape: number; direccion: number; historial: number };
  sigma_m: number;
  radio_candidatas_m: number;
  velocidad: { fuente: string; factor: number; media_kmh: number | null; margen: readonly [number, number] };
  escape_min: number;
  primer_tramo_m: number;
  solape_max: number;
  historial: { radio_m: number; dias: number; hechos: number };
  rutas: { min: number; max: number; prob_min: number; temperatura: number };
  proveedor_rutas: string;
  fuente_rutas: string;
  origen: { lat: number; lon: number; hora: string; ajustado_a: string | null; distancia_ajuste_m: number };
  direccion: DireccionHuida | null;
  salidas_en_radio: number;
  candidatas: number;
  quitadas_por_solape: { ruta: string; igual_a: string }[];
  sin_ruta: number;
  origen_datos: { calles: Origen; salidas: Origen; hechos: Origen | "sin_datos"; incidente: Origen };
  avisos: string[];
}

export interface ResultadoRutas {
  incidente_id: string | null;
  rutas: RutaHuida[];
  supuestos: SupuestosRutas;
  /** Historial de actualizaciones (vacío al inicio). */
  historial: CambioRutas[];
}

/** Lo que actualizar lee de una señal (la Senal de hack-agents calza). */
export interface SenalRutas {
  id: string;
  lat: number | null;
  lon: number | null;
  ocurrio_en: string | null;
  recibida_en?: string | null;
  /** 0 a 1. Sin ella, confianza_por_defecto. */
  confianza?: number | null;
  /** "x", "llamada", "camara", "unidad"... para la explicación. */
  fuente?: string | null;
  puerta?: string | null;
  /** ID de la señal original. Si no es la misma señal, es un eco (repost). */
  fuente_raiz?: string | null;
  /** Marca explícita de eco. */
  eco_de?: string | null;
  extracto?: string | null;
}

export type EstadoCambio = "aplicada" | "eco" | "no_compatible" | "sin_lugar";

export interface CambioRuta {
  ruta: string;
  /** Distancia de la señal a donde estaría el auto en esta ruta a esa hora, metros. */
  distancia_m: number;
  /** Factor de verosimilitud: confianza × exp(−d²/2σ²) + (1 − confianza). */
  factor: number;
  antes: number;
  despues: number;
}

export interface CambioRutas {
  senal_id: string;
  hora: string | null;
  estado: EstadoCambio;
  confianza: number;
  /** Huella del texto (para detectar el mismo texto repetido). */
  huella: string | null;
  rutas: CambioRuta[];
  explicacion: string;
}

export interface ResultadoActualizar {
  rutas: RutaHuida[];
  cambio: CambioRutas;
  historial: CambioRutas[];
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

const una = (x: number) => Math.round(x * 10) / 10;
const coma = (x: number) => String(x).replace(".", ",");
const pct = (x: number) => `${Math.round(x * 100)} %`;
const minutosTexto = (s: number) => `${coma(una(s / 60))} min`;
const metrosTexto = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${coma(una(m / 1000))} km`);
/** "21:06" de una hora ISO, sin convertir zona: lo que dice la señal. */
const horaCorta = (iso: string | null | undefined) => (iso ? (/T(\d{2}:\d{2})/.exec(iso)?.[1] ?? iso) : "hora desconocida");

const HACIA: Record<string, string> = {
  norte: "hacia el norte",
  sur: "hacia el sur",
  oriente: "hacia el oriente",
  poniente: "hacia el poniente",
  nororiente: "hacia el nororiente",
  norponiente: "hacia el norponiente",
  suroriente: "hacia el suroriente",
  surponiente: "hacia el surponiente",
};

function normalizarTexto(t: string): string {
  return t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/^rt\s*:?\s*/, "")
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** FNV-1a de 32 bits en hexadecimal. */
function huellaDe(t: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Puntos de la línea cada `paso` metros, con su distancia desde el inicio. */
function muestrear(linea: Polilinea, paso = 25): { p: Coordenada; m: number }[] {
  const largo = largoM(linea);
  const n = Math.max(1, Math.ceil(largo / paso));
  const salida: { p: Coordenada; m: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const m = (largo * i) / n;
    salida.push({ p: puntoALo(linea, m), m });
  }
  return salida;
}

/** Puntos de una línea cada ~20 m, indexados por celda para medir solapes rápido. */
interface LineaIndexada {
  puntos: Coordenada[];
  celdas: Map<string, Coordenada[]>;
  celda_m: number;
}

const M_POR_GRADO = 111_320;

function celdaDe(p: Coordenada, celda_m: number): [number, number] {
  return [Math.floor((p[0] * M_POR_GRADO * Math.cos((p[1] * Math.PI) / 180)) / celda_m), Math.floor((p[1] * M_POR_GRADO) / celda_m)];
}

function indexar(linea: Polilinea, celda_m: number): LineaIndexada {
  const puntos = muestrear(linea, 20).map((x) => x.p);
  const celdas = new Map<string, Coordenada[]>();
  for (const p of puntos) {
    const [i, j] = celdaDe(p, celda_m);
    const k = `${i}|${j}`;
    const lista = celdas.get(k);
    if (lista) lista.push(p);
    else celdas.set(k, [p]);
  }
  return { puntos, celdas, celda_m };
}

function cerca(p: Coordenada, b: LineaIndexada, umbral: number): boolean {
  const [i, j] = celdaDe(p, b.celda_m);
  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      for (const q of b.celdas.get(`${i + di}|${j + dj}`) ?? []) if (distanciaM(p, q) <= umbral) return true;
    }
  }
  return false;
}

function fraccionIndexada(a: LineaIndexada, b: LineaIndexada, umbral: number): number {
  if (!a.puntos.length) return 0;
  let n = 0;
  for (const p of a.puntos) if (cerca(p, b, umbral)) n += 1;
  return n / a.puntos.length;
}

/** Fracción del trazado de `a` que va sobre `b` (a ≤ `umbral` metros, con muestras cada 20 m). */
export function fraccionSobre(a: Polilinea, b: Polilinea, umbral = PARAMETROS_RUTAS.solape_m): number {
  const celda = Math.max(umbral, 20);
  return fraccionIndexada(indexar(a, celda), indexar(b, celda), umbral);
}

/** Probabilidades redondeadas a milésimas que suman exactamente 1 (mayor resto). */
function redondearSuma1(valores: number[]): number[] {
  const suma = valores.reduce((s, x) => s + x, 0) || 1;
  const milesimas = valores.map((x) => (x / suma) * 1000);
  const base = milesimas.map(Math.floor);
  let falta = 1000 - base.reduce((s, x) => s + x, 0);
  const orden = milesimas.map((x, i) => ({ i, resto: x - Math.floor(x) })).sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const o of orden) {
    if (falta <= 0) break;
    base[o.i] += 1;
    falta -= 1;
  }
  return base.map((x) => x / 1000);
}

/** Normaliza pesos a probabilidades que suman 1 (exactas y redondeadas). */
export function normalizarProbabilidades(rutas: RutaHuida[], exactas: number[]): RutaHuida[] {
  const suma = exactas.reduce((s, x) => s + x, 0) || 1;
  const norm = exactas.map((x) => x / suma);
  const redondas = redondearSuma1(norm);
  return rutas.map((r, i) => ({ ...r, probabilidad_exacta: norm[i], probabilidad: redondas[i] }));
}

// ─── Origen ──────────────────────────────────────────────────────────────────

interface OrigenRutas {
  id: string | null;
  coord: Coordenada;
  hora: string;
  direccion: DireccionHuida | null;
  tipo: string | null;
  senal_id: string | null;
  simulada: boolean;
}

function esSimple(x: EntradaMotor | IncidenteRutas): x is IncidenteRutas {
  return "origen" in x && typeof (x as IncidenteRutas).origen === "object";
}

/** Origen del incidente: el primer lugar conocido (la llamada) con su hora y la dirección reportada. */
export function origenDe(entrada: EntradaMotor | IncidenteRutas): OrigenRutas | null {
  if (esSimple(entrada)) {
    return {
      id: entrada.id ?? null,
      coord: [entrada.origen.lon, entrada.origen.lat],
      hora: entrada.hora,
      direccion: entrada.direccion && entrada.direccion !== "desconocido" ? entrada.direccion : null,
      tipo: entrada.tipo ?? null,
      senal_id: entrada.senal_id ?? null,
      simulada: entrada.simulada ?? false,
    };
  }
  const datos = normalizarEntrada(entrada);
  if (!datos) return null;
  const vistos = avistamientos(datos);
  const primero = vistos[0];
  if (!primero) return null;
  const dir = primero.direccion && primero.direccion !== "desconocido" ? primero.direccion : datos.incidente.huida?.direccion;
  return {
    id: datos.incidente.id,
    coord: primero.coord,
    hora: primero.hora,
    direccion: dir && dir !== "desconocido" ? dir : null,
    tipo: null,
    senal_id: primero.senal_id,
    simulada: datos.incidente.simulada,
  };
}

/** Puntos clave de la red cerca de un punto (los orígenes que tienen fixtures grabadas). */
function puntosClaveCerca(p: Coordenada, max_m: number): { id: string; coord: Coordenada; d: number }[] {
  const lista = [
    ...NODOS_TRONCAL.map((n) => ({ id: n.id, coord: n.coord })),
    ...RED.nodos.map((n) => ({ id: n.id, coord: n.coord })),
  ];
  return lista
    .map((x) => ({ ...x, d: distanciaM(p, x.coord) }))
    .filter((x) => x.d <= max_m)
    .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
}

/** Salidas a ≤ radio del origen, por distancia y luego por id. */
export function salidasEnRadio(origen: Coordenada, radio_m: number, salidas: Salida[] = ARCHIVO_SALIDAS.salidas): Salida[] {
  return salidas
    .map((s) => ({ s, d: distanciaM(origen, [s.lon, s.lat]) }))
    .filter((x) => x.d <= radio_m && x.d > 30)
    .sort((a, b) => a.d - b.d || (a.s.id < b.s.id ? -1 : 1))
    .map((x) => x.s);
}

// ─── Puntaje ─────────────────────────────────────────────────────────────────

function hechosCerca(linea: Polilinea, hechos: HechoHistorial[], tipo: string | null, hasta: string, p: ParametrosRutas): number {
  const fin = msDe(hasta);
  const desde = fin === null ? null : fin - p.historial_dias * 86_400_000;
  let n = 0;
  for (const h of hechos) {
    const t = msDe(h.ocurrio_en);
    if (fin !== null && (t === null || t > fin || t < desde!)) continue;
    if (tipo && h.tipo && h.tipo !== tipo) continue;
    if (distanciaALinea(linea, [h.lon, h.lat]) <= p.historial_m) n += 1;
  }
  return n;
}

function explicar(r: { salida: Salida; minutos: number; terminos: TerminosRuta; hechos_cerca: number }, direccion: DireccionHuida | null): string {
  const partes: string[] = [`Llega a ${r.salida.nombre} en ${coma(r.minutos)} min`];
  if (direccion) {
    const d = r.terminos.direccion;
    const frase = HACIA[direccion] ?? direccion;
    partes.push(d >= 0.7 ? `coincide con «${frase}»` : d >= 0 ? `se aparta de «${frase}»` : `va en contra de «${frase}»`);
  } else partes.push("sin dirección reportada");
  if (r.hechos_cerca) partes.push(`${r.hechos_cerca} hecho${r.hechos_cerca === 1 ? "" : "s"} parecido${r.hechos_cerca === 1 ? "" : "s"} cerca en 30 días`);
  return `${partes.join(", ")}.`;
}

/** Nodos de la red troncal que la ruta pasa (a ≤ umbral), en orden, con el tiempo del auto. */
function nodosEnRuta(grafo: Grafo, linea: Polilinea, segundos: number, umbral: number): { nodos: string[]; tiempos: Map<string, number> } {
  const largo = largoM(linea) || 1;
  const lista: { id: string; m: number }[] = [];
  for (const [id, n] of grafo.nodos) {
    const q = proyectar(linea, n.coord);
    if (q.distancia <= umbral) lista.push({ id, m: q.metros });
  }
  lista.sort((a, b) => a.m - b.m || (a.id < b.id ? -1 : 1));
  const tiempos = new Map<string, number>();
  for (const x of lista) tiempos.set(x.id, (x.m / largo) * segundos);
  return { nodos: lista.map((x) => x.id), tiempos };
}

// ─── rutasProbables (#18) ────────────────────────────────────────────────────

/** La ruta más rápida y sus alternativas (si el cliente las da) del origen a una salida. */
async function pedirRutas(
  cliente: ClienteRutas,
  desde: Coordenada,
  s: Salida,
): Promise<{ ok: true; rutas: RutaCalle[] } | { ok: false; codigo: string; mensaje: string }> {
  const destino: Coordenada = [s.lon, s.lat];
  if (cliente.alternativas) {
    const r = await cliente.alternativas(desde, destino);
    return r.ok ? { ok: true, rutas: r.rutas } : r;
  }
  const r = await cliente.ruta(desde, destino);
  return r.ok ? { ok: true, rutas: [r] } : r;
}

interface Candidata {
  salida: Salida;
  /** 0 = la más rápida; 1 y 2 = alternativas de Mapbox. */
  alternativa: number;
  ruta: RutaCalle;
  segundos: number;
  rumbo_inicial: number;
  hechos: number;
  terminos: TerminosRuta;
  aportes: TerminosRuta;
  puntaje: number;
}

/**
 * Rutas de huida más probables desde el origen del incidente (#18).
 * @param incidente El incidente o expediente de hack-agents, o { origen, hora, direccion }.
 */
export async function rutasProbables(incidente: EntradaMotor | IncidenteRutas, opciones: OpcionesRutas = {}): Promise<ResultadoRutas> {
  const p = opciones.parametros ? conParametros(opciones.parametros) : PARAMETROS;
  const a: ParametrosRutas = { ...PARAMETROS_RUTAS, ...opciones.ajustes };
  const cliente = opciones.cliente ?? crearClienteRutas();
  const hechos = opciones.hechos ?? [];
  const avisos: string[] = [];
  const origen = origenDe(incidente);

  const supuestos = (o: OrigenRutas | null, extra: Partial<SupuestosRutas> = {}): SupuestosRutas => ({
    pesos: { ...p.pesos },
    sigma_m: p.sigma_m,
    radio_candidatas_m: p.radio_candidatas_m,
    velocidad: { fuente: `Mapbox driving, sin tráfico en vivo (${FUENTE_RUTAS})`, factor: a.factor_velocidad, media_kmh: null, margen: a.margen_velocidad },
    escape_min: a.escape_min,
    primer_tramo_m: a.primer_tramo_m,
    solape_max: a.solape_max,
    historial: { radio_m: a.historial_m, dias: a.historial_dias, hechos: hechos.length },
    rutas: { min: a.min_rutas, max: a.max_rutas, prob_min: a.prob_min_ruta, temperatura: a.temperatura },
    proveedor_rutas: cliente.proveedor,
    fuente_rutas: FUENTE_RUTAS,
    origen: o
      ? { lat: o.coord[1], lon: o.coord[0], hora: o.hora, ajustado_a: null, distancia_ajuste_m: 0 }
      : { lat: 0, lon: 0, hora: "", ajustado_a: null, distancia_ajuste_m: 0 },
    direccion: o?.direccion ?? null,
    salidas_en_radio: 0,
    candidatas: 0,
    quitadas_por_solape: [],
    sin_ruta: 0,
    origen_datos: {
      calles: "real",
      salidas: "real",
      hechos: hechos.length ? (hechos.some((h) => h.simulado) ? "simulado" : "real") : "sin_datos",
      incidente: o?.simulada ? "simulado" : "real",
    },
    avisos,
    ...extra,
  });

  if (!origen) {
    avisos.push("El incidente no trae un lugar de origen: no hay rutas.");
    return { incidente_id: null, rutas: [], supuestos: supuestos(null), historial: [] };
  }

  const salidas = salidasEnRadio(origen.coord, p.radio_candidatas_m, opciones.salidas);

  // Origen: el exacto o, con fixtures sin ese origen, el punto clave más cercano.
  let desde = origen.coord;
  let ajuste: { id: string; d: number } | null = null;
  if (salidas.length && cliente.proveedor !== "mapbox") {
    const prueba = await pedirRutas(cliente, desde, salidas[0]);
    if (!prueba.ok && prueba.codigo === "sin_fixture") {
      for (const c of puntosClaveCerca(origen.coord, a.ajuste_origen_m)) {
        const r = await pedirRutas(cliente, c.coord, salidas[0]);
        if (r.ok) {
          desde = c.coord;
          ajuste = { id: c.id, d: c.d };
          avisos.push(`Sin rutas grabadas desde el punto exacto: se usa el punto clave ${c.id}, a ${Math.round(c.d)} m.`);
          break;
        }
      }
    }
  }

  // Candidatas: una ruta por calle a cada salida.
  const candidatas: Candidata[] = [];
  let sinRuta = 0;
  const errores = new Set<string>();
  for (const s of salidas) {
    const resp = await pedirRutas(cliente, desde, s);
    if (!resp.ok) {
      sinRuta += 1;
      errores.add(resp.mensaje);
      continue;
    }
    resp.rutas.forEach((r, k) => {
    const segundos = r.segundos / a.factor_velocidad;
    const largo = largoM(r.linea);
    const rumboIni = rumbo(r.linea[0], puntoALo(r.linea, Math.min(a.primer_tramo_m, largo)));
    const objetivo = rumboDeDireccion(origen.direccion);
    const terminos: TerminosRuta = {
      escape: Math.exp(-segundos / 60 / a.escape_min),
      direccion: objetivo === null ? 0 : Math.cos((diferenciaAngular(rumboIni, objetivo) * Math.PI) / 180),
      historial: hechosCerca(r.linea, hechos, origen.tipo, origen.hora, a),
    };
    candidatas.push({ salida: s, alternativa: k, ruta: r, segundos, rumbo_inicial: rumboIni, hechos: terminos.historial, terminos, aportes: terminos, puntaje: 0 });
    });
  }
  if (sinRuta) avisos.push(`${sinRuta} salida(s) sin ruta: ${[...errores].slice(0, 2).join(" ")}`);

  // Historial normalizado (0 a 1) y puntaje.
  const maxHechos = Math.max(0, ...candidatas.map((c) => c.hechos));
  for (const c of candidatas) {
    c.terminos = { ...c.terminos, historial: maxHechos > 0 ? c.hechos / maxHechos : 0 };
    c.aportes = {
      escape: p.pesos.escape * c.terminos.escape,
      direccion: p.pesos.direccion * c.terminos.direccion,
      historial: p.pesos.historial * c.terminos.historial,
    };
    c.puntaje = c.aportes.escape + c.aportes.direccion + c.aportes.historial;
  }

  // Quitar las casi iguales: queda la más corta.
  const porLargo = [...candidatas].sort((x, y) => x.segundos - y.segundos || (x.salida.id < y.salida.id ? -1 : 1) || x.alternativa - y.alternativa);
  const celda = Math.max(a.solape_m, 20);
  const indices = new Map(porLargo.map((c) => [c, indexar(c.ruta.linea, celda)]));
  const quedan: Candidata[] = [];
  const quitadas: { ruta: string; igual_a: string }[] = [];
  for (const c of porLargo) {
    const ic = indices.get(c)!;
    const igual = quedan.find((q) => {
      const iq = indices.get(q)!;
      // Largos muy distintos no pueden compartir más del umbral de los dos trazados.
      if (Math.min(ic.puntos.length, iq.puntos.length) / Math.max(ic.puntos.length, iq.puntos.length) <= a.solape_max) return false;
      return fraccionIndexada(ic, iq, a.solape_m) > a.solape_max && fraccionIndexada(iq, ic, a.solape_m) > a.solape_max;
    });
    if (igual) quitadas.push({ ruta: c.salida.id, igual_a: igual.salida.id });
    else quedan.push(c);
  }

  // Softmax y las mejores.
  quedan.sort((x, y) => y.puntaje - x.puntaje || x.segundos - y.segundos || (x.salida.id < y.salida.id ? -1 : 1));
  const max = quedan.length ? quedan[0].puntaje : 0;
  const pesosSoft = quedan.map((c) => Math.exp((c.puntaje - max) / a.temperatura));
  const sumaSoft = pesosSoft.reduce((s, x) => s + x, 0) || 1;
  const elegidas: { c: Candidata; w: number }[] = [];
  quedan.forEach((c, i) => {
    const prob = pesosSoft[i] / sumaSoft;
    if (elegidas.length < a.min_rutas || (elegidas.length < a.max_rutas && prob >= a.prob_min_ruta)) elegidas.push({ c, w: pesosSoft[i] });
  });

  const grafo = opciones.grafo ?? grafoEmpaquetado();
  let rutas: RutaHuida[] = elegidas.map(({ c }, i) => {
    const id = `R${i + 1}`;
    const { nodos, tiempos } = nodosEnRuta(grafo, c.ruta.linea, c.segundos, a.nodo_en_ruta_m);
    const minutos = una(c.segundos / 60);
    const salida: SalidaDeRuta = {
      id: c.salida.id,
      nombre: c.salida.nombre,
      tipo: c.salida.tipo,
      lat: c.salida.lat,
      lon: c.salida.lon,
      comuna: c.salida.comuna,
      comuna_vecina: c.salida.comuna_vecina ?? null,
    };
    const r: RutaHuida = {
      id,
      destino: c.salida.id,
      nombre_destino: c.salida.nombre,
      camino: { nodos, aristas: [], geometria: c.ruta.linea, tiempo_s: c.segundos, distancia_m: c.ruta.metros },
      tiempos,
      probabilidad: 0,
      senales: origen.senal_id ? [origen.senal_id] : [],
      puntaje: Math.round(c.puntaje * 1000) / 1000,
      alineacion: (c.terminos.direccion + 1) / 2,
      salida,
      polilinea: c.ruta.linea,
      tiempos_s: tiemposPorVertice(c.ruta.linea, c.segundos),
      nombre: `hacia ${c.salida.nombre}`,
      linea: c.ruta.linea,
      metros: Math.round(c.ruta.metros),
      segundos: Math.round(c.segundos),
      minutos,
      rumbo_inicial: Math.round(c.rumbo_inicial),
      hechos_cerca: c.hechos,
      terminos: redondearTerminos(c.terminos),
      aportes: redondearTerminos(c.aportes),
      probabilidad_inicial: 0,
      probabilidad_exacta: 0,
      hora_origen: origen.hora,
      explicacion: explicar({ salida: c.salida, minutos, terminos: c.terminos, hechos_cerca: c.hechos }, origen.direccion),
      fuente: FUENTE_RUTAS,
    };
    return r;
  });
  rutas = normalizarProbabilidades(
    rutas,
    elegidas.map((x) => x.w),
  ).map((r) => ({ ...r, probabilidad_inicial: r.probabilidad }));

  const velocidades = rutas.filter((r) => r.segundos > 0).map((r) => (r.metros / r.segundos) * 3.6);
  if (!rutas.length) avisos.push(salidas.length ? "Ninguna salida tiene ruta por calle desde el origen." : "No hay salidas a menos del radio de candidatas.");
  if (!hechos.length) avisos.push("Sin hechos del historial: el término historial vale 0 en todas las rutas.");
  if (!origen.direccion) avisos.push("Sin dirección reportada: el término dirección vale 0 en todas las rutas.");

  return {
    incidente_id: origen.id,
    rutas,
    supuestos: supuestos(origen, {
      origen: {
        lat: origen.coord[1],
        lon: origen.coord[0],
        hora: origen.hora,
        ajustado_a: ajuste?.id ?? null,
        distancia_ajuste_m: ajuste ? Math.round(ajuste.d) : 0,
      },
      velocidad: {
        fuente: `Mapbox driving, sin tráfico en vivo (${FUENTE_RUTAS})`,
        factor: a.factor_velocidad,
        media_kmh: velocidades.length ? una(velocidades.reduce((s, x) => s + x, 0) / velocidades.length) : null,
        margen: a.margen_velocidad,
      },
      salidas_en_radio: salidas.length,
      candidatas: candidatas.length,
      quitadas_por_solape: quitadas,
      sin_ruta: sinRuta,
    }),
    historial: [],
  };
}

/** Segundos desde el inicio hasta cada vértice, a velocidad pareja. */
function tiemposPorVertice(linea: Polilinea, segundos: number): number[] {
  const largo = largoM(linea) || 1;
  let m = 0;
  return linea.map((c, i) => {
    if (i > 0) m += distanciaM(linea[i - 1], c);
    return Math.round((m / largo) * segundos * 10) / 10;
  });
}

function redondearTerminos(t: TerminosRuta): TerminosRuta {
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { escape: r(t.escape), direccion: r(t.direccion), historial: r(t.historial) };
}

// ─── actualizar (#19) ────────────────────────────────────────────────────────

/**
 * Dónde estaría el auto en la ruta a esa hora: el tramo entre la velocidad × margen mínimo y
 * × margen máximo (al final de la ruta, en la salida), y el punto a la velocidad de la ruta.
 */
export function posicionEnRuta(
  r: RutaHuida,
  hora: string,
  margen: readonly [number, number] = PARAMETROS_RUTAS.margen_velocidad,
): { punto: Coordenada; tramo: Polilinea; desde_m: number; hasta_m: number } {
  const largo = largoM(r.linea);
  const t0 = msDe(r.hora_origen);
  const t = msDe(hora);
  const s = t0 === null || t === null ? 0 : Math.max(0, (t - t0) / 1000);
  const v = r.segundos > 0 ? largo / r.segundos : 0;
  const en = (f: number) => Math.min(largo, v * f * s);
  const desde_m = en(Math.min(margen[0], margen[1]));
  const hasta_m = en(Math.max(margen[0], margen[1]));
  const tramo = hasta_m - desde_m < 1 ? [puntoALo(r.linea, desde_m)] : recortar(r.linea, desde_m, hasta_m);
  return { punto: puntoALo(r.linea, en(1)), tramo, desde_m, hasta_m };
}

function quienDice(s: SenalRutas): string {
  const f = (s.fuente ?? s.puerta ?? "").toLowerCase();
  if (f === "x" || f === "redes" || f === "twitter") return "El post";
  if (f === "llamada" || f === "telefono") return "La llamada";
  if (f === "camara" || f === "cámara" || f === "camaras") return "La cámara";
  if (f === "unidad" || f === "terreno" || f === "patrulla" || f === "radio") return "El avistamiento en terreno";
  return "La señal";
}

/** Fuentes que observan por sí mismas (una patrulla, una cámara): no repiten a otra señal. */
const OBSERVACION_DIRECTA = new Set(["terreno", "unidad", "patrulla", "radio", "camara", "cámara", "camaras"]);

/**
 * Raíz que marca un eco. En una observación directa, `fuente_raiz` solo agrupa la señal con su
 * incidente (el mundo vivo usa el id del crimen): no la vuelve un repost. Ahí cuenta solo `eco_de`.
 */
export function raizDeEco(s: Pick<SenalRutas, "id" | "fuente" | "puerta" | "fuente_raiz" | "eco_de">): string | null {
  if (s.eco_de && s.eco_de !== s.id) return s.eco_de;
  const f = (s.fuente ?? s.puerta ?? "").toLowerCase();
  if (s.fuente_raiz && s.fuente_raiz !== s.id && !OBSERVACION_DIRECTA.has(f)) return s.fuente_raiz;
  return null;
}

/** Eco de otra señal: eco_de, fuente_raiz distinta de la propia (salvo observación directa) o el mismo texto ya aplicado. */
function ecoDe(s: SenalRutas, historial: CambioRutas[], huella: string | null): string | null {
  const raiz = raizDeEco(s);
  if (raiz) return raiz;
  if (huella) {
    const igual = historial.find((c) => c.huella === huella && c.senal_id !== s.id && c.estado === "aplicada");
    if (igual) return igual.senal_id;
  }
  return null;
}

/**
 * Mueve las probabilidades con una señal (#19). p ← p × (c·exp(−d²/2σ²) + 1 − c), normalizado.
 * No cambia nada si la señal es un eco, no tiene lugar u hora, o queda a más de 3σ de todas.
 */
export function actualizar(
  rutas: RutaHuida[],
  senal: SenalRutas,
  opciones: { historial?: CambioRutas[]; parametros?: CambiosParametros; ajustes?: Partial<ParametrosRutas> } = {},
): ResultadoActualizar {
  const p: Parametros = opciones.parametros ? conParametros(opciones.parametros) : PARAMETROS;
  const a: ParametrosRutas = { ...PARAMETROS_RUTAS, ...opciones.ajustes };
  const historial = opciones.historial ?? [];
  const hora = senal.ocurrio_en ?? senal.recibida_en ?? null;
  const confianza = Math.min(1, Math.max(0, senal.confianza ?? a.confianza_por_defecto));
  const huella = senal.extracto ? huellaDe(normalizarTexto(senal.extracto)) : null;
  const quien = quienDice(senal);
  const cuando = `de las ${horaCorta(hora)}`;
  const sinCambio = (estado: EstadoCambio, explicacion: string, filas: CambioRuta[] = []): ResultadoActualizar => {
    const cambio: CambioRutas = { senal_id: senal.id, hora, estado, confianza, huella, rutas: filas, explicacion };
    return { rutas, cambio, historial: [...historial, cambio] };
  };

  const eco = ecoDe(senal, historial, huella);
  if (eco) {
    return sinCambio("eco", `${quien} ${cuando} repite ${eco} (eco de la misma fuente): no cambia las probabilidades.`);
  }
  if (senal.lat === null || senal.lon === null || !hora || !rutas.length) {
    return sinCambio("sin_lugar", `${quien} ${cuando} no trae lugar u hora: no cambia las probabilidades.`);
  }

  const punto: Coordenada = [senal.lon, senal.lat];
  const sigma = p.sigma_m;
  const filas: CambioRuta[] = rutas.map((r) => {
    const d = distanciaALinea(posicionEnRuta(r, hora, a.margen_velocidad).tramo, punto);
    const factor = confianza * Math.exp(-(d * d) / (2 * sigma * sigma)) + (1 - confianza);
    return { ruta: r.id, distancia_m: Math.round(d), factor: Math.round(factor * 1000) / 1000, antes: r.probabilidad, despues: r.probabilidad };
  });
  const distancias = (lista: CambioRuta[]) =>
    [...lista]
      .sort((x, y) => x.distancia_m - y.distancia_m || (x.ruta < y.ruta ? -1 : 1))
      .slice(0, 2)
      .map((f) => `a ${metrosTexto(f.distancia_m)} de ${f.ruta}`)
      .join(" y ");

  const limite = a.sigmas_compatible * sigma;
  if (filas.every((f) => f.distancia_m > limite)) {
    return sinCambio(
      "no_compatible",
      `${quien} ${cuando} queda ${distancias(filas)}: más de ${a.sigmas_compatible}σ (${metrosTexto(limite)}) de todas. No compatible: no cambia nada.`,
      filas,
    );
  }

  const exactas = rutas.map((r, i) => {
    const d = filas[i].distancia_m;
    return r.probabilidad_exacta * (confianza * Math.exp(-(d * d) / (2 * sigma * sigma)) + (1 - confianza));
  });
  const nuevas = normalizarProbabilidades(rutas, exactas).map((r, i) =>
    filas[i].distancia_m <= sigma && !r.senales.includes(senal.id) ? { ...r, senales: [...r.senales, senal.id] } : r,
  );
  nuevas.forEach((r, i) => (filas[i].despues = r.probabilidad));

  const primera = [...nuevas].sort((x, y) => y.probabilidad_exacta - x.probabilidad_exacta || (x.id < y.id ? -1 : 1))[0];
  const fila = filas.find((f) => f.ruta === primera.id)!;
  const explicacion = `${quien} ${cuando} queda ${distancias(filas)}. ${primera.id} pasa de ${pct(fila.antes)} a ${pct(fila.despues)}.`;
  const cambio: CambioRutas = { senal_id: senal.id, hora, estado: "aplicada", confianza, huella, rutas: filas, explicacion };
  return { rutas: nuevas, cambio, historial: [...historial, cambio] };
}

/** Aplica varias señales en orden de hora (las sin hora, al final). */
export function actualizarCon(
  rutas: RutaHuida[],
  senales: SenalRutas[],
  opciones: { historial?: CambioRutas[]; parametros?: CambiosParametros; ajustes?: Partial<ParametrosRutas> } = {},
): ResultadoActualizar {
  const orden = senales
    .map((s, i) => ({ s, i, t: msDe(s.ocurrio_en ?? s.recibida_en ?? null) ?? Infinity }))
    .sort((x, y) => x.t - y.t || x.i - y.i);
  let estado: ResultadoActualizar = { rutas, cambio: null as unknown as CambioRutas, historial: opciones.historial ?? [] };
  for (const { s } of orden) estado = actualizar(estado.rutas, s, { ...opciones, historial: estado.historial });
  return estado;
}

// ─── Salidas para tools y paneles ────────────────────────────────────────────

/** RutaHuida → RutaProbable del contrato (Prediccion.rutas). */
export function aRutaProbable(r: RutaHuida): RutaProbable {
  return { id: r.id, polilinea: r.linea, probabilidad: r.probabilidad, duracion_s: r.segundos, senales: r.senales };
}

/** La ruta como JSON plano (sin Map ni camino): para structuredContent. */
export function rutaJSON(r: RutaHuida) {
  return {
    id: r.id,
    salida: r.salida,
    linea: r.linea.map(redondearCoord),
    metros: r.metros,
    minutos: r.minutos,
    probabilidad: r.probabilidad,
    probabilidad_inicial: r.probabilidad_inicial,
    terminos: r.terminos,
    aportes: r.aportes,
    hechos_cerca: r.hechos_cerca,
    senales: r.senales,
    explicacion: r.explicacion,
    fuente: r.fuente,
  };
}

/** Comuna de la salida de la ruta (para la regla D19). */
export function comunaDeSalida(r: RutaHuida): CodigoComuna | null {
  return comunaDe([r.salida.lon, r.salida.lat]);
}
