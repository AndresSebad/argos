// Red de calles del plan táctico: grafo dirigido de puntos clave, tiempos de viaje y Dijkstra.
// Puro: recibe la red y la matriz ya cargadas (ver tiempos.ts para cargarlas desde R2).

import type { CodigoComuna, Coordenada, Polilinea } from "../contrato";
import { comunaDe } from "./comunas";
import { distanciaM, largoM, proyectar, recortar, rumbo, sinRepetidos } from "./geo";
import { PARAMETROS } from "./parametros";
import type { TipoVia } from "./troncal";

// ─── Formato de los archivos (data/matriz) ───────────────────────────────────

export interface NodoRed {
  id: string;
  nombre: string;
  coord: Coordenada;
  comuna: CodigoComuna | null;
}

export interface AristaRed {
  desde: string;
  hasta: string;
  via: string;
  tipo: TipoVia;
  /** Forma del tramo desde → hasta (OSRM route). Null: línea recta. */
  geometria: Polilinea | null;
  /** Largo del tramo desde → hasta, metros (OSRM). Null: haversine × tortuosidad. */
  distancia_m: number | null;
}

/** data/matriz/red.json */
export interface ArchivoRed {
  version: number;
  fuente: string;
  generado_en: string;
  nodos: NodoRed[];
  aristas: AristaRed[];
}

/** data/matriz/tiempos.json, y su copia en R2 (CONFIG.tactico.clave_matriz). */
export interface MatrizTiempos {
  version: number;
  fuente: string;
  generado_en: string;
  /** IDs de los nodos, en el orden de filas y columnas. */
  nodos: string[];
  /** Segundos de i a j en condiciones normales. Null si OSRM no encontró ruta. */
  duraciones_s: (number | null)[][];
  distancias_m: (number | null)[][];
}

// ─── Grafo ───────────────────────────────────────────────────────────────────

export interface AristaDirigida {
  desde: string;
  hasta: string;
  via: string;
  tipo: TipoVia;
  geometria: Polilinea;
  distancia_m: number;
  /** Segundos de una unidad en emergencia. */
  t_unidad_s: number;
}

export interface Grafo {
  nodos: Map<string, NodoRed>;
  salidas: Map<string, AristaDirigida[]>;
  /** Una por tramo (sentido desde → hasta del archivo): para ubicar puntos en la red. */
  tramos: AristaDirigida[];
  /** Texto para citar de dónde salen los tiempos (POR DEFINIR D20). */
  fuente_tiempos: string;
}

const kmh = (v: number) => v / 3.6;

/** Arma el grafo. Sin matriz usa el respaldo: haversine × tortuosidad y velocidad por vía. */
export function construirGrafo(red: ArchivoRed, matriz: MatrizTiempos | null): Grafo {
  const nodos = new Map(red.nodos.map((n) => [n.id, { ...n, comuna: n.comuna ?? comunaDe(n.coord) }]));
  const indice = new Map((matriz?.nodos ?? []).map((id, i) => [id, i]));
  const salidas = new Map<string, AristaDirigida[]>();
  const tramos: AristaDirigida[] = [];
  let conMatriz = 0;
  let total = 0;

  const sentido = (a: NodoRed, b: NodoRed, base: AristaRed, geometria: Polilinea): AristaDirigida => {
    const i = indice.get(a.id);
    const j = indice.get(b.id);
    const durMatriz = i !== undefined && j !== undefined ? matriz?.duraciones_s[i]?.[j] ?? null : null;
    const distMatriz = i !== undefined && j !== undefined ? matriz?.distancias_m[i]?.[j] ?? null : null;
    const recta = distanciaM(a.coord, b.coord);
    const distBase = base.distancia_m ?? recta * PARAMETROS.tortuosidad;
    let distancia = distMatriz !== null && distMatriz > 0 ? Math.min(distMatriz, distBase) : distBase;
    total += 1;
    let t: number;
    if (durMatriz !== null && durMatriz > 0 && distMatriz !== null && distMatriz > 0) {
      conMatriz += 1;
      t = durMatriz * (distancia / distMatriz) * PARAMETROS.factor_unidad_emergencia;
    } else {
      t = distancia / kmh(PARAMETROS.velocidad_via_kmh[base.tipo]);
    }
    // Un rodeo de la matriz (vía de un sentido, calzada contraria) se acota.
    const maximo = Math.max(recta * PARAMETROS.max_tortuosidad, 50);
    if (distancia > maximo) {
      t *= maximo / distancia;
      distancia = maximo;
    }
    const forma = largoM(geometria) > maximo * 1.05 ? [a.coord, b.coord] : geometria;
    return { desde: a.id, hasta: b.id, via: base.via, tipo: base.tipo, geometria: forma, distancia_m: distancia, t_unidad_s: t };
  };

  for (const arista of red.aristas) {
    const a = nodos.get(arista.desde);
    const b = nodos.get(arista.hasta);
    if (!a || !b) continue;
    const ida = sinRepetidos(arista.geometria && arista.geometria.length >= 2 ? arista.geometria : [a.coord, b.coord]);
    const vuelta = [...ida].reverse();
    const ab = sentido(a, b, arista, ida);
    const ba = sentido(b, a, arista, vuelta);
    tramos.push(ab);
    for (const d of [ab, ba]) {
      const lista = salidas.get(d.desde) ?? [];
      lista.push(d);
      salidas.set(d.desde, lista);
    }
  }

  const fuente_tiempos =
    matriz && conMatriz > 0
      ? `Matriz de tiempos ${matriz.fuente}, generada ${matriz.generado_en.slice(0, 10)} (${conMatriz}/${total} tramos). POR DEFINIR D20`
      : `Estimación sin matriz: línea recta × ${PARAMETROS.tortuosidad} y velocidad por tipo de vía. POR DEFINIR D20`;
  return { nodos, salidas, tramos, fuente_tiempos };
}

/** Segundos del auto que huye en un tramo, a `velocidad_kmh` ajustada por tipo de vía. */
export function tiempoAuto(arista: Pick<AristaDirigida, "distancia_m" | "tipo">, velocidad_kmh: number): number {
  return arista.distancia_m / kmh(velocidad_kmh * PARAMETROS.factor_via_auto[arista.tipo]);
}

// ─── Ubicar un punto en la red ───────────────────────────────────────────────

/** Punto de partida de Dijkstra: un nodo, cuánto cuesta llegar a él y por dónde. */
export interface Fuente {
  nodo: string;
  costo_s: number;
  /** Desde el punto original hasta el nodo. */
  geometria: Polilinea;
  distancia_m: number;
  /** Nodo del otro extremo del tramo: volver a él sería dar la vuelta. Null si no aplica. */
  previo: string | null;
  /** Rumbo del tramo en el sentido de esta fuente. Null si no aplica. */
  sentido: number | null;
}

/** Segundos de una arista. `t` es el tiempo acumulado al salir de ella (0 en las fuentes). */
export type Peso = (a: AristaDirigida, t?: number) => number;

/**
 * Fuentes para salir de un punto: los dos extremos del tramo más cercano (con el costo de la
 * parte del tramo) o, si el punto está lejos de la red, el nodo más cercano.
 */
export function fuentesDesde(grafo: Grafo, punto: Coordenada, peso: Peso): Fuente[] {
  const vAcceso = kmh(PARAMETROS.velocidad_acceso_kmh);
  let mejor: { tramo: AristaDirigida; metros: number; distancia: number; proyectado: Coordenada } | null = null;
  for (const tramo of grafo.tramos) {
    const p = proyectar(tramo.geometria, punto);
    if (!mejor || p.distancia < mejor.distancia) mejor = { tramo, metros: p.metros, distancia: p.distancia, proyectado: p.punto };
  }

  if (!mejor || mejor.distancia > PARAMETROS.max_acceso_m) {
    let cercano: NodoRed | null = null;
    let dMin = Infinity;
    for (const n of grafo.nodos.values()) {
      const d = distanciaM(punto, n.coord);
      if (d < dMin) {
        dMin = d;
        cercano = n;
      }
    }
    if (!cercano) return [];
    const d = dMin * PARAMETROS.tortuosidad;
    return [{ nodo: cercano.id, costo_s: d / vAcceso, geometria: [punto, cercano.coord], distancia_m: d, previo: null, sentido: null }];
  }

  const { tramo, metros, distancia, proyectado } = mejor;
  const largo = largoM(tramo.geometria);
  const f = largo > 0 ? metros / largo : 0;
  const acceso = (distancia * PARAMETROS.tortuosidad) / vAcceso;
  const vuelta = grafo.salidas.get(tramo.hasta)?.find((a) => a.hasta === tramo.desde) ?? tramo;
  const haciaHasta = recortar(tramo.geometria, metros, largo);
  const haciaDesde = [...recortar(tramo.geometria, 0, metros)].reverse();
  return [
    {
      nodo: tramo.hasta,
      costo_s: acceso + (1 - f) * peso(tramo, 0),
      geometria: sinRepetidos([punto, proyectado, ...haciaHasta]),
      distancia_m: distancia + (1 - f) * tramo.distancia_m,
      previo: tramo.desde,
      sentido: rumbo(tramo.geometria[0], tramo.geometria[tramo.geometria.length - 1]),
    },
    {
      nodo: tramo.desde,
      costo_s: acceso + f * peso(vuelta, 0),
      geometria: sinRepetidos([punto, proyectado, ...haciaDesde]),
      distancia_m: distancia + f * vuelta.distancia_m,
      previo: tramo.hasta,
      sentido: rumbo(tramo.geometria[tramo.geometria.length - 1], tramo.geometria[0]),
    },
  ];
}

// ─── Dijkstra ────────────────────────────────────────────────────────────────

export interface ArbolCaminos {
  fuentes: Fuente[];
  /** Segundos desde el punto de partida hasta cada nodo alcanzado. */
  tiempo: Map<string, number>;
  /** Metros desde el punto de partida. */
  distancia: Map<string, number>;
  /** Cómo se llegó a cada nodo: la arista anterior, o la fuente (índice) si es un nodo de partida. */
  previo: Map<string, AristaDirigida | number>;
}

/** Caminos más rápidos desde las fuentes. `limite_s` corta la búsqueda. */
export function dijkstra(grafo: Grafo, fuentes: Fuente[], peso: Peso, limite_s = Infinity): ArbolCaminos {
  const tiempo = new Map<string, number>();
  const distancia = new Map<string, number>();
  const previo = new Map<string, AristaDirigida | number>();
  const cola: [number, string][] = [];
  const empujar = (t: number, id: string) => {
    cola.push([t, id]);
    // Orden estable: por tiempo y luego por id (resultados deterministas).
    cola.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));
  };
  fuentes.forEach((f, i) => {
    if (f.costo_s < (tiempo.get(f.nodo) ?? Infinity)) {
      tiempo.set(f.nodo, f.costo_s);
      distancia.set(f.nodo, f.distancia_m);
      previo.set(f.nodo, i);
      empujar(f.costo_s, f.nodo);
    }
  });
  const listos = new Set<string>();
  while (cola.length) {
    const [t, id] = cola.shift()!;
    if (listos.has(id) || t > limite_s) continue;
    listos.add(id);
    for (const a of grafo.salidas.get(id) ?? []) {
      const nt = t + peso(a, t);
      if (nt < (tiempo.get(a.hasta) ?? Infinity)) {
        tiempo.set(a.hasta, nt);
        distancia.set(a.hasta, (distancia.get(id) ?? 0) + a.distancia_m);
        previo.set(a.hasta, a);
        empujar(nt, a.hasta);
      }
    }
  }
  // Los nodos tocados que quedan sobre el límite se conservan: sirven para cortar tramos.
  return { fuentes, tiempo, distancia, previo };
}

export interface Camino {
  /** Nodos en orden, desde el nodo de partida. */
  nodos: string[];
  aristas: AristaDirigida[];
  /** Desde el punto original (incluye el acceso a la red). */
  geometria: Polilinea;
  tiempo_s: number;
  distancia_m: number;
}

/** Camino desde el punto de partida hasta `destino`. Null si no se alcanzó. */
export function camino(arbol: ArbolCaminos, destino: string): Camino | null {
  if (!arbol.tiempo.has(destino)) return null;
  const aristas: AristaDirigida[] = [];
  let actual = destino;
  let fuente: Fuente | null = null;
  for (let guardia = 0; guardia < 10000; guardia++) {
    const p = arbol.previo.get(actual);
    if (p === undefined) return null;
    if (typeof p === "number") {
      fuente = arbol.fuentes[p];
      break;
    }
    aristas.unshift(p);
    actual = p.desde;
  }
  if (!fuente) return null;
  const nodos = [fuente.nodo, ...aristas.map((a) => a.hasta)];
  const geometria = sinRepetidos([...fuente.geometria, ...aristas.flatMap((a) => a.geometria)]);
  return {
    nodos,
    aristas,
    geometria,
    tiempo_s: arbol.tiempo.get(destino)!,
    distancia_m: arbol.distancia.get(destino) ?? largoM(geometria),
  };
}

// ─── Caminos sin dar la vuelta ───────────────────────────────────────────────

interface Estado {
  nodo: string;
  tiempo: number;
  distancia: number;
  /** Arista con que se llegó. Null en una fuente. */
  arista: AristaDirigida | null;
  anterior: string | null;
  fuente: number | null;
}

export interface ArbolSinVuelta {
  fuentes: Fuente[];
  /** Mejor estado (clave "nodo|previo") de cada nodo. */
  mejor: Map<string, string>;
  estados: Map<string, Estado>;
}

/**
 * Dijkstra sobre estados (nodo, de dónde viene) que prohíbe volver por el mismo tramo. Sirve
 * para las rutas de huida: un auto que huye no da la vuelta en U en la avenida.
 */
export function dijkstraSinVuelta(grafo: Grafo, fuentes: Fuente[], peso: Peso, limite_s = Infinity): ArbolSinVuelta {
  const estados = new Map<string, Estado>();
  const cola: [number, string][] = [];
  const empujar = (t: number, k: string) => {
    cola.push([t, k]);
    cola.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));
  };
  fuentes.forEach((f, i) => {
    const k = `${f.nodo}|${f.previo ?? ""}`;
    if (f.costo_s < (estados.get(k)?.tiempo ?? Infinity)) {
      estados.set(k, { nodo: f.nodo, tiempo: f.costo_s, distancia: f.distancia_m, arista: null, anterior: null, fuente: i });
      empujar(f.costo_s, k);
    }
  });
  const listos = new Set<string>();
  const mejor = new Map<string, string>();
  while (cola.length) {
    const [t, k] = cola.shift()!;
    if (listos.has(k) || t > limite_s) continue;
    listos.add(k);
    const e = estados.get(k)!;
    const previo = e.arista?.desde ?? fuentes[e.fuente ?? -1]?.previo ?? null;
    if (!mejor.has(e.nodo)) mejor.set(e.nodo, k);
    for (const a of grafo.salidas.get(e.nodo) ?? []) {
      if (a.hasta === previo) continue;
      const nk = `${a.hasta}|${e.nodo}`;
      const nt = t + peso(a, t);
      if (nt < (estados.get(nk)?.tiempo ?? Infinity)) {
        estados.set(nk, { nodo: a.hasta, tiempo: nt, distancia: e.distancia + a.distancia_m, arista: a, anterior: k, fuente: null });
        empujar(nt, nk);
      }
    }
  }
  return { fuentes, mejor, estados };
}

/** Camino hasta `destino` en un árbol sin vuelta. `tiempo_s` es el del árbol (con su peso). */
export function caminoSinVuelta(arbol: ArbolSinVuelta, destino: string): Camino | null {
  let k = arbol.mejor.get(destino);
  if (!k) return null;
  const final = arbol.estados.get(k)!;
  const aristas: AristaDirigida[] = [];
  let fuente: Fuente | null = null;
  for (let guardia = 0; guardia < 10000 && k; guardia++) {
    const e: Estado = arbol.estados.get(k)!;
    if (e.arista) aristas.unshift(e.arista);
    if (e.fuente !== null) {
      fuente = arbol.fuentes[e.fuente];
      break;
    }
    k = e.anterior ?? undefined;
  }
  if (!fuente) return null;
  const geometria = sinRepetidos([...fuente.geometria, ...aristas.flatMap((a) => a.geometria)]);
  return {
    nodos: [fuente.nodo, ...aristas.map((a) => a.hasta)],
    aristas,
    geometria,
    tiempo_s: final.tiempo,
    distancia_m: final.distancia,
  };
}
