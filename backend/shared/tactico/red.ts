// Red de calles del plan táctico: grafo dirigido de puntos clave, tiempos de viaje y Dijkstra.
// Puro: recibe la red y las rutas de cada tramo ya medidas (ver tiempos.ts para pedirlas al
// cliente de rutas). Sin ruta para un tramo, el último recurso es la línea recta, y se dice.

import { comunaDe } from "./comunas";
import { distanciaM, largoM, proyectar, recortar, rumbo, sinRepetidos } from "./geo";
import { PARAMETROS, type Parametros } from "./parametros";
import type { CodigoComuna, Coordenada, Polilinea } from "./tipos";
import type { TipoVia } from "./troncal";

// ─── Formato de la red (datos/red.json) ──────────────────────────────────────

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
}

/** datos/red.json: puntos clave y tramos de la red troncal. */
export interface ArchivoRed {
  version: number;
  fuente: string;
  generado_en: string;
  nodos: NodoRed[];
  aristas: AristaRed[];
}

/** Ruta por calle de un tramo dirigido, medida con el cliente de rutas. */
export interface TramoMedido {
  linea: Polilinea;
  metros: number;
  segundos: number;
}

/** Clave de un tramo dirigido: "desde>hasta". */
export const claveTramo = (desde: string, hasta: string) => `${desde}>${hasta}`;

/** Cómo se midieron los tramos: para la fuente y los supuestos. */
export interface MedicionRed {
  /** Tramos dirigidos medidos, por claveTramo. Los que faltan van en línea recta. */
  tramos: Map<string, TramoMedido>;
  /** "mapbox", "fixtures", "grabar" o "ninguno". */
  proveedor: string;
  /** Fuente para citar ("© Mapbox, © OpenStreetMap"). */
  fuente: string;
  /** Errores del cliente de rutas (sin repetir). */
  errores: string[];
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
  /** true si el tramo va en línea recta (sin ruta): último recurso. */
  linea_recta: boolean;
}

export interface Grafo {
  nodos: Map<string, NodoRed>;
  salidas: Map<string, AristaDirigida[]>;
  /** Una por tramo (sentido desde → hasta del archivo): para ubicar puntos en la red. */
  tramos: AristaDirigida[];
  /** Texto para citar de dónde salen los tiempos (D20). */
  fuente_tiempos: string;
  /** Proveedor de rutas con que se midió ("fixtures", "mapbox", "ninguno"). */
  proveedor: string;
  /** Tramos dirigidos con ruta / total / en línea recta / acotados por rodeo. */
  conteo: { con_ruta: number; total: number; linea_recta: number; acotados: number };
  /** Avisos sobre los datos, para los supuestos. */
  avisos: string[];
  parametros: Parametros;
}

const kmh = (v: number) => v / 3.6;

/**
 * Arma el grafo. Cada tramo dirigido usa su ruta medida (metros, segundos y trazado); si no
 * tiene, va en línea recta × tortuosidad con velocidad por tipo de vía (último recurso).
 */
export function construirGrafo(red: ArchivoRed, medicion: MedicionRed | null, p: Parametros = PARAMETROS): Grafo {
  const nodos = new Map(red.nodos.map((n) => [n.id, { ...n, comuna: n.comuna ?? comunaDe(n.coord) }]));
  const salidas = new Map<string, AristaDirigida[]>();
  const tramos: AristaDirigida[] = [];
  const conteo = { con_ruta: 0, total: 0, linea_recta: 0, acotados: 0 };

  const sentido = (a: NodoRed, b: NodoRed, base: AristaRed): AristaDirigida => {
    const medido = medicion?.tramos.get(claveTramo(a.id, b.id)) ?? null;
    const recta = distanciaM(a.coord, b.coord);
    conteo.total += 1;
    let distancia: number;
    let t: number;
    let geometria: Polilinea;
    let linea_recta = false;
    if (medido && medido.metros > 0 && medido.segundos > 0) {
      conteo.con_ruta += 1;
      distancia = medido.metros;
      t = medido.segundos * p.factor_unidad_emergencia;
      geometria = sinRepetidos([a.coord, ...medido.linea, b.coord]);
    } else {
      conteo.linea_recta += 1;
      linea_recta = true;
      distancia = recta * p.tortuosidad;
      t = distancia / kmh(p.velocidad_via_kmh[base.tipo]);
      geometria = [a.coord, b.coord];
    }
    // Un rodeo de la ruta (vía de un sentido, calzada contraria) se acota.
    const maximo = Math.max(recta * p.max_tortuosidad, 50);
    if (distancia > maximo) {
      t *= maximo / distancia;
      distancia = maximo;
      conteo.acotados += 1;
    }
    const forma = largoM(geometria) > maximo * 1.05 ? [a.coord, b.coord] : geometria;
    return { desde: a.id, hasta: b.id, via: base.via, tipo: base.tipo, geometria: forma, distancia_m: distancia, t_unidad_s: t, linea_recta };
  };

  for (const arista of red.aristas) {
    const a = nodos.get(arista.desde);
    const b = nodos.get(arista.hasta);
    if (!a || !b) continue;
    const ab = sentido(a, b, arista);
    const ba = sentido(b, a, arista);
    tramos.push(ab);
    for (const d of [ab, ba]) {
      const lista = salidas.get(d.desde) ?? [];
      lista.push(d);
      salidas.set(d.desde, lista);
    }
  }

  const avisos: string[] = [...(medicion?.errores ?? [])];
  if (conteo.linea_recta > 0) {
    avisos.push(
      `${conteo.linea_recta} de ${conteo.total} tramos sin ruta: van en línea recta × ${p.tortuosidad} con velocidad por tipo de vía (último recurso).`,
    );
  }
  if (conteo.acotados > 0) {
    avisos.push(
      `${conteo.acotados} de ${conteo.total} tramos con rodeo de la ruta (vía de un sentido o autopista sin salida cercana): su largo se acota a ${p.max_tortuosidad} × la línea recta y se dibujan rectos.`,
    );
  }
  const fuente_tiempos =
    medicion && conteo.con_ruta > 0
      ? `Rutas por calle ${medicion.fuente} (${medicion.proveedor}): ${conteo.con_ruta}/${conteo.total} tramos.${
          conteo.linea_recta ? ` ${conteo.linea_recta} en línea recta (último recurso).` : ""
        }`
      : `Sin rutas por calle: línea recta × ${p.tortuosidad} y velocidad por tipo de vía (último recurso).`;
  return {
    nodos,
    salidas,
    tramos,
    fuente_tiempos,
    proveedor: medicion && conteo.con_ruta > 0 ? medicion.proveedor : "linea_recta",
    conteo,
    avisos,
    parametros: p,
  };
}

/** Segundos del auto que huye en un tramo, a `velocidad_kmh` ajustada por tipo de vía. */
export function tiempoAuto(arista: Pick<AristaDirigida, "distancia_m" | "tipo">, velocidad_kmh: number, p: Parametros = PARAMETROS): number {
  return arista.distancia_m / kmh(velocidad_kmh * p.factor_via_auto[arista.tipo]);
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
  const p = grafo.parametros;
  const vAcceso = kmh(p.velocidad_acceso_kmh);
  let mejor: { tramo: AristaDirigida; metros: number; distancia: number; proyectado: Coordenada } | null = null;
  for (const tramo of grafo.tramos) {
    const p = proyectar(tramo.geometria, punto);
    if (!mejor || p.distancia < mejor.distancia) mejor = { tramo, metros: p.metros, distancia: p.distancia, proyectado: p.punto };
  }

  if (!mejor || mejor.distancia > p.max_acceso_m) {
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
    const d = dMin * p.tortuosidad;
    return [{ nodo: cercano.id, costo_s: d / vAcceso, geometria: [punto, cercano.coord], distancia_m: d, previo: null, sentido: null }];
  }

  const { tramo, metros, distancia, proyectado } = mejor;
  const largo = largoM(tramo.geometria);
  const f = largo > 0 ? metros / largo : 0;
  const acceso = (distancia * p.tortuosidad) / vAcceso;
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
