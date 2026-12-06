// Rutas probables de huida: caminos desde el último punto conocido hasta el horizonte,
// puntuados por dirección, tipo de vía y respaldo de señales. Puro y determinista.
//
// La búsqueda no deja dar la vuelta en U ni salir contra el movimiento del auto. La dirección
// que dicen las señales pesa en el puntaje. Los tiempos que se entregan son los reales.

import type { Avistamiento } from "./avistamientos";
import { diferenciaAngular, largoM, puntoALo, rumbo } from "./geo";
import { PARAMETROS, type Parametros } from "./parametros";
import type { Coordenada, RutaProbable } from "./tipos";
import {
  caminoSinVuelta,
  dijkstra,
  dijkstraSinVuelta,
  fuentesDesde,
  tiempoAuto,
  type ArbolCaminos,
  type Camino,
  type Grafo,
  type Peso,
} from "./red";

export interface RutaPredicha {
  id: string;
  /** Nodo donde termina la ruta (en el horizonte). */
  destino: string;
  /** Nombre del punto donde termina ("Manquehue Norte con Juan XXIII"). */
  nombre_destino: string;
  /** El camino, con tiempo_s real (sin castigo) desde el último avistamiento. */
  camino: Camino;
  /** Segundos reales del auto desde el último avistamiento hasta cada nodo de la ruta. */
  tiempos: Map<string, number>;
  probabilidad: number;
  senales: string[];
  puntaje: number;
  /** 0 a 1: qué tanto calza con la dirección de huida (0,5 si no se sabe). */
  alineacion: number;
}

export interface EntradaRutas {
  grafo: Grafo;
  ultimo: Avistamiento;
  /** Dirección que dicen las señales (rumbo en grados) o null. */
  rumbo_huida: number | null;
  /** Rumbo entre los dos últimos avistamientos, o null. */
  rumbo_movimiento: number | null;
  /** Señal que dijo la dirección (respalda las rutas que la siguen). */
  senal_direccion: string | null;
  velocidad_kmh: number;
  /** Respaldo que decidió Jev: ID de ruta → IDs de señales. */
  respaldo?: Record<string, string[]>;
  parametros?: Parametros;
}

export interface ResultadoRutas {
  rutas: RutaPredicha[];
  /** Árbol real del auto (sin castigo de dirección): lo usa la zona de búsqueda. */
  arbol: ArbolCaminos;
  peso: Peso;
}

const alinear = (r: number, objetivo: number | null) =>
  objetivo === null ? 0.5 : (1 + Math.cos((diferenciaAngular(r, objetivo) * Math.PI) / 180)) / 2;

/** Árbol de caminos real del auto desde un punto, hasta `limite_s`. */
export function arbolAuto(grafo: Grafo, desde: Coordenada, velocidad_kmh: number, limite_s: number, p: Parametros = PARAMETROS) {
  const peso: Peso = (a) => tiempoAuto(a, velocidad_kmh, p);
  return { arbol: dijkstra(grafo, fuentesDesde(grafo, desde, peso), peso, limite_s), peso };
}

export function predecirRutas(e: EntradaRutas): ResultadoRutas {
  const p = e.parametros ?? PARAMETROS;
  const horizonte = p.horizonte_rutas_min * 60;
  const limite = Math.max(horizonte, ...p.isocronas_min.map((m) => m * 60), p.max_minutos_area * 60);
  const { arbol, peso } = arbolAuto(e.grafo, e.ultimo.coord, e.velocidad_kmh, limite, p);

  // Búsqueda dirigida: el camino más rápido sin dar la vuelta en U. La dirección pesa en el
  // puntaje de cada ruta, no en el tiempo (un castigo que depende del tiempo crea rodeos).
  const pesoDirigido = peso;
  const fuentesReales = arbol.fuentes;
  // Con movimiento conocido, el auto no sale en sentido contrario por el mismo tramo.
  let fuentes = fuentesDesde(e.grafo, e.ultimo.coord, pesoDirigido);
  if (e.rumbo_movimiento !== null) {
    const ok = fuentes.filter((f) => f.sentido === null || alinear(f.sentido, e.rumbo_movimiento) >= 0.25);
    if (ok.length) fuentes = ok;
  }
  const dirigido = dijkstraSinVuelta(e.grafo, fuentes, pesoDirigido, limite * 2);

  const candidatas: (RutaPredicha & { claves: Set<string> })[] = [];
  const ids = [...dirigido.mejor.keys()].sort();
  for (const id of ids) {
    const c = caminoSinVuelta(dirigido, id);
    if (!c || new Set(c.nodos).size !== c.nodos.length) continue; // sin vueltas en círculo
    // Tiempos reales a lo largo del camino.
    const inicio = fuentesReales.find((f) => f.nodo === c.nodos[0])?.costo_s ?? 0;
    const tiempos = new Map<string, number>([[c.nodos[0], inicio]]);
    let t = inicio;
    for (const a of c.aristas) {
      t += tiempoAuto(a, e.velocidad_kmh, p);
      tiempos.set(a.hasta, t);
    }
    if (t > horizonte || t < p.ruta_min_s) continue;
    const real: Camino = { ...c, tiempo_s: t };

    const nodo = e.grafo.nodos.get(id)!;
    const largo = largoM(c.geometria);
    const primerTramo = puntoALo(c.geometria, Math.min(300, largo / 2));
    const objetivo = e.rumbo_huida ?? e.rumbo_movimiento;
    const alineacion = 0.6 * alinear(rumbo(e.ultimo.coord, nodo.coord), objetivo) + 0.4 * alinear(rumbo(e.ultimo.coord, primerTramo), objetivo);
    const total = c.aristas.reduce((s, a) => s + a.distancia_m, 0);
    const rapidas = c.aristas.filter((a) => a.tipo !== "calle").reduce((s, a) => s + a.distancia_m, 0);
    const vias = total > 0 ? rapidas / total : 0;
    const rutaId = `ruta-${id}`;
    const respaldo = e.respaldo?.[rutaId] ?? [];
    const puntaje =
      p.peso_direccion * alineacion +
      p.peso_vias_rapidas * vias +
      0.5 * Math.min(1, t / horizonte) +
      p.peso_respaldo * respaldo.length;
    const senales = [e.ultimo.senal_id];
    if (e.senal_direccion && alineacion >= 0.6) senales.push(e.senal_direccion);
    senales.push(...respaldo);
    candidatas.push({
      id: rutaId,
      destino: id,
      nombre_destino: nodo.nombre,
      camino: real,
      tiempos,
      probabilidad: 0,
      senales: [...new Set(senales)],
      puntaje,
      alineacion,
      claves: new Set(c.aristas.map((a) => `${a.desde}>${a.hasta}`)),
    });
  }

  candidatas.sort((a, b) => b.puntaje - a.puntaje || (a.id < b.id ? -1 : 1));
  const elegidas: typeof candidatas = [];
  for (const c of candidatas) {
    if (elegidas.length >= p.max_rutas) break;
    const largo = c.camino.aristas.reduce((s, a) => s + a.distancia_m, 0) || 1;
    const solapa = elegidas.some((x) => {
      const comun = c.camino.aristas
        .filter((a) => x.claves.has(`${a.desde}>${a.hasta}`))
        .reduce((s, a) => s + a.distancia_m, 0);
      return comun / largo > p.solape_max;
    });
    if (!solapa) elegidas.push(c);
  }

  const max = Math.max(...elegidas.map((c) => c.puntaje));
  const pesos = elegidas.map((c) => Math.exp((c.puntaje - max) / p.temperatura));
  const suma = pesos.reduce((s, x) => s + x, 0) || 1;
  const rutas = elegidas.map(({ claves: _claves, ...c }, i) => ({
    ...c,
    probabilidad: Math.round((pesos[i] / suma) * 1000) / 1000,
  }));
  return { rutas, arbol, peso };
}

/** RutaPredicha → RutaProbable de la salida. */
export function aContrato(r: RutaPredicha): RutaProbable {
  return { id: r.id, polilinea: r.camino.geometria, probabilidad: r.probabilidad, senales: r.senales };
}

/** Metros recorridos por el auto en la ruta después de `segundos` desde el avistamiento. */
export function avanceEnRuta(r: RutaPredicha, segundos: number): number {
  const largo = largoM(r.camino.geometria);
  if (r.camino.tiempo_s <= 0) return 0;
  return largo * Math.min(1, Math.max(0, segundos / r.camino.tiempo_s));
}
