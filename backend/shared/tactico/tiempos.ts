// Tiempos de viaje del plan táctico (D20): todo sale del cliente de rutas (rutas/cliente.ts).
// - Trazado y tiempo de cada tramo de la red troncal: ruta(desde, hasta), en los dos sentidos.
// - ETA de cada unidad a cada punto clave: matriz([unidad], puntos).
// Por defecto se leen las fixtures grabadas (sin red). Sin ruta para un tramo, el tramo va en
// línea recta: último recurso, contado en los supuestos.

import redEmpaquetada from "./datos/red.json";
import { PARAMETROS, type Parametros } from "./parametros";
import { construirGrafo, claveTramo, type ArchivoRed, type Grafo, type MedicionRed, type TramoMedido } from "./red";
import { FUENTE_RUTAS, leerFixture, leerRuta, peticionRuta, type ClienteRutas, type FixtureRuta } from "./rutas/cliente";
import type { Coordenada, UnidadMotor } from "./tipos";

/** La red troncal empaquetada (etapa 1). */
export const RED: ArchivoRed = redEmpaquetada as unknown as ArchivoRed;

/** Tramos dirigidos de la red: los dos sentidos de cada arista. */
export function tramosDirigidos(red: ArchivoRed = RED): { desde: string; hasta: string; origen: Coordenada; destino: Coordenada }[] {
  const nodos = new Map(red.nodos.map((n) => [n.id, n]));
  const salida: { desde: string; hasta: string; origen: Coordenada; destino: Coordenada }[] = [];
  for (const a of red.aristas) {
    const x = nodos.get(a.desde);
    const y = nodos.get(a.hasta);
    if (!x || !y) continue;
    salida.push({ desde: x.id, hasta: y.id, origen: x.coord, destino: y.coord });
    salida.push({ desde: y.id, hasta: x.id, origen: y.coord, destino: x.coord });
  }
  return salida;
}

/** Mide cada tramo dirigido con el cliente de rutas. Los que fallan quedan fuera (línea recta). */
export async function medirRed(cliente: ClienteRutas, red: ArchivoRed = RED): Promise<MedicionRed> {
  const tramos = new Map<string, TramoMedido>();
  const errores = new Set<string>();
  const lista = tramosDirigidos(red);
  const respuestas = await Promise.all(lista.map((t) => cliente.ruta(t.origen, t.destino)));
  respuestas.forEach((r, i) => {
    const t = lista[i];
    if (r.ok) tramos.set(claveTramo(t.desde, t.hasta), { linea: r.linea, metros: r.metros, segundos: r.segundos });
    else errores.add(r.codigo === "sin_fixture" ? "Faltan fixtures de algunos tramos: graba con bun run rutas:grabar." : r.mensaje);
  });
  return { tramos, proveedor: cliente.proveedor, fuente: FUENTE_RUTAS, errores: [...errores] };
}

/** Lo mismo que medirRed con fixtures, pero síncrono (para el grafo por defecto). */
export function medirRedConFixtures(red: ArchivoRed = RED, fixtures?: Record<string, FixtureRuta>): MedicionRed {
  const tramos = new Map<string, TramoMedido>();
  let faltan = 0;
  for (const t of tramosDirigidos(red)) {
    const r = leerFixture(peticionRuta(t.origen, t.destino), fixtures);
    const ruta = r.ok ? leerRuta(r.respuesta) : null;
    if (ruta) tramos.set(claveTramo(t.desde, t.hasta), ruta);
    else faltan += 1;
  }
  const errores = faltan ? [`Faltan fixtures de ${faltan} tramos: graba con bun run rutas:grabar.`] : [];
  return { tramos, proveedor: "fixtures", fuente: FUENTE_RUTAS, errores };
}

let grafoFixtures: Grafo | null = null;

/** Grafo con la red y las rutas grabadas (fixtures). Se arma una vez por aislado. Sin red. */
export function grafoEmpaquetado(): Grafo {
  grafoFixtures ??= construirGrafo(RED, medirRedConFixtures());
  return grafoFixtures;
}

/** Grafo sin rutas: todos los tramos en línea recta (último recurso). Para pruebas y comparar. */
export function grafoSinRutas(p: Parametros = PARAMETROS): Grafo {
  return construirGrafo(RED, null, p);
}

const cacheGrafos = new WeakMap<ClienteRutas, { grafo: Grafo; cargado: number; parametros: Parametros; red: ArchivoRed }>();
/** Un grafo medido con Mapbox en vivo se reusa este tiempo. Con fixtures, siempre. */
const VIGENCIA_MS = 10 * 60 * 1000;

/**
 * Grafo medido con el cliente de rutas (~80 rutas, una por tramo y sentido). Se guarda por
 * cliente: con fixtures para siempre, con Mapbox 10 minutos.
 */
export async function cargarGrafo(
  cliente: ClienteRutas,
  opciones: { red?: ArchivoRed; parametros?: Parametros; ahora_ms?: number } = {},
): Promise<Grafo> {
  const p = opciones.parametros ?? PARAMETROS;
  const red = opciones.red ?? RED;
  const ahora = opciones.ahora_ms ?? Date.now();
  const previo = cacheGrafos.get(cliente);
  if (previo && previo.red === red && previo.parametros === p && (cliente.proveedor === "fixtures" || cliente.proveedor === "mixto" || ahora - previo.cargado < VIGENCIA_MS)) {
    return previo.grafo;
  }
  const grafo = construirGrafo(red, await medirRed(cliente, red), p);
  cacheGrafos.set(cliente, { grafo, cargado: ahora, parametros: p, red });
  return grafo;
}

// ─── ETAs de las unidades ────────────────────────────────────────────────────

/** Segundos de cada unidad (en emergencia) a cada punto clave, por la matriz de rutas. */
export interface EtasUnidades {
  /** unidad → (nodo → segundos). Una unidad sin matriz no está. */
  porUnidad: Map<string, Map<string, number>>;
  /** Unidades con matriz / pedidas. */
  con_matriz: number;
  total: number;
  /** Errores del cliente (sin repetir). */
  errores: string[];
  fuente: string;
}

/**
 * ETA de cada unidad a todos los puntos clave del grafo. Una petición de matriz por unidad
 * (las fixtures no dependen de qué otras unidades hay). Los segundos ya traen el factor de
 * emergencia. Una unidad sin matriz usa el grafo (acceso a la red + tramos).
 */
export async function etasUnidades(cliente: ClienteRutas, unidades: UnidadMotor[], grafo: Grafo): Promise<EtasUnidades> {
  const ids = [...grafo.nodos.keys()].sort();
  const destinos = ids.map((id) => grafo.nodos.get(id)!.coord);
  const porUnidad = new Map<string, Map<string, number>>();
  const errores = new Set<string>();
  const lista = [...unidades].sort((a, b) => (a.id < b.id ? -1 : 1));
  const respuestas = await Promise.all(lista.map((u) => cliente.matriz([[u.lon, u.lat]], destinos)));
  respuestas.forEach((r, k) => {
    if (!r.ok) {
      errores.add(r.codigo === "sin_fixture" ? "Faltan fixtures de la matriz de algunas unidades: su ETA sale de la red troncal." : r.mensaje);
      return;
    }
    const fila = new Map<string, number>();
    r.segundos[0].forEach((s, j) => {
      if (s !== null && s >= 0) fila.set(ids[j], s * grafo.parametros.factor_unidad_emergencia);
    });
    porUnidad.set(lista[k].id, fila);
  });
  return { porUnidad, con_matriz: porUnidad.size, total: lista.length, errores: [...errores], fuente: FUENTE_RUTAS };
}
