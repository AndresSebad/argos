// Cliente de rutas (D20, issue #16): una sola interfaz para rutas, isócronas y matrices de
// tiempo por calle. Argos no llama a ningún servicio de mapas para esto (cuesta por llamada).
// Tres proveedores detrás de la misma interfaz:
// - "fixtures" (por defecto): solo las respuestas grabadas en fixtures/rutas.
// - "estimado": la grabada si existe; si no, una inventada (./estimadas). Lo usa el mundo vivo: el
//   crimen puede ser en cualquier esquina.
// - "valhalla" (solo en local): la grabada si existe; si no, Valhalla sobre OpenStreetMap
//   (./valhalla, RUTAS_VALHALLA_URL); si no responde, el respaldo (estimada o nada).
// Nunca lanza: si algo falta, devuelve { ok: false } con un mensaje que el modelo puede leer.

import type { Coordenada, Poligono, Polilinea } from "../tipos";
import { FIXTURES_RUTAS } from "../fixtures/rutas/index";
import { claveDe, describir, type Peticion, type Perfil } from "./clave";
import { estimar } from "./estimadas";
import { FUENTE_VALHALLA, pedirValhalla, type FetchLike } from "./valhalla";

export { claveDe, canonica, describir, type Peticion, type Perfil } from "./clave";

/** Fuente que se cita en cada salida que usa rutas. Las grabadas son de Mapbox y piden atribución. */
export const FUENTE_RUTAS = "Rutas estimadas por Argos (las grabadas: © Mapbox, © OpenStreetMap)";

export type ProveedorRutas = "fixtures" | "estimado" | "valhalla";

/** Tamaño de cada petición: el de Mapbox, con el que se grabaron las fixtures. */
export const LIMITES_MAPBOX = {
  /** Coordenadas por petición de la Matrix API. */
  matriz_coordenadas: 25,
  /** Contornos por petición de la Isochrone API. */
  isocronas_contornos: 4,
  /** Minutos máximos de un contorno. */
  isocronas_max_min: 60,
} as const;

// ─── Respuestas ──────────────────────────────────────────────────────────────

export interface RutaCalle {
  /** Trazado por calle, [lon, lat]. */
  linea: Polilinea;
  metros: number;
  segundos: number;
}

export interface IsocronaCalle {
  minutos: number;
  poligono: Poligono;
}

export interface MatrizCalle {
  /** segundos[i][j]: del origen i al destino j. Null si no hay ruta. */
  segundos: (number | null)[][];
  metros: (number | null)[][];
}

export type CodigoErrorRutas = "sin_fixture" | "formato" | "peticion_invalida" | "red";

export interface ErrorRutas {
  ok: false;
  codigo: CodigoErrorRutas;
  /** Frase corta que el modelo puede leer y citar. */
  mensaje: string;
  proveedor: ProveedorRutas;
  /** Clave de la petición que falló (nombre de la fixture). */
  clave: string | null;
}

export type Respuesta<T> = ({ ok: true; proveedor: ProveedorRutas; fuente: string; claves: string[] } & T) | ErrorRutas;

export interface ClienteRutas {
  proveedor: ProveedorRutas;
  /** Ruta por calle de origen a destino: línea, metros y segundos. */
  ruta(origen: Coordenada, destino: Coordenada): Promise<Respuesta<RutaCalle>>;
  /**
   * La ruta más rápida y las alternativas de Mapbox (hasta 3, la primera es la más rápida).
   * Opcional: un cliente sin este método solo da la ruta más rápida.
   */
  alternativas?(origen: Coordenada, destino: Coordenada): Promise<Respuesta<{ rutas: RutaCalle[] }>>;
  /** Un polígono por minuto pedido (en el mismo orden). */
  isocronas(origen: Coordenada, minutos: number[]): Promise<Respuesta<{ isocronas: IsocronaCalle[] }>>;
  /** Segundos y metros de cada origen a cada destino. Parte la petición según los límites de Mapbox. */
  matriz(origenes: Coordenada[], destinos: Coordenada[]): Promise<Respuesta<MatrizCalle>>;
}

// ─── Transporte: de una petición a la respuesta cruda de Mapbox ─────────────

/** Una respuesta de Mapbox guardada como fixture. */
export interface FixtureRuta {
  clave: string;
  peticion: Peticion;
  grabado_en: string;
  /** Respuesta de Mapbox tal como llegó (sin uuid). */
  respuesta: unknown;
}

type Crudo = { ok: true; respuesta: unknown } | ErrorRutas;

export interface Transporte {
  proveedor: ProveedorRutas;
  /** Fuente que se cita. Por defecto, FUENTE_RUTAS. */
  fuente?: string;
  pedir(p: Peticion): Promise<Crudo>;
}

const error = (proveedor: ProveedorRutas, codigo: CodigoErrorRutas, mensaje: string, clave: string | null): ErrorRutas => ({
  ok: false,
  codigo,
  mensaje,
  proveedor,
  clave,
});

/** Busca la fixture de una petición. Síncrono: sirve para armar el grafo empaquetado. */
export function leerFixture(p: Peticion, fixtures: Record<string, FixtureRuta> = FIXTURES_RUTAS): Crudo {
  const clave = claveDe(p);
  const f = fixtures[clave];
  if (!f) {
    return error(
      "fixtures",
      "sin_fixture",
      `No hay una ruta grabada para la ${describir(p)} (clave ${clave}).`,
      clave,
    );
  }
  return { ok: true, respuesta: f.respuesta };
}

/** Transporte que lee las fixtures empaquetadas (o las que se le den). Sin red. */
export function transporteFixtures(fixtures: Record<string, FixtureRuta> = FIXTURES_RUTAS): Transporte {
  return { proveedor: "fixtures", pedir: async (p) => leerFixture(p, fixtures) };
}

/** La grabada si existe; si no, una inventada. Sin red. */
export function transporteEstimado(fixtures: Record<string, FixtureRuta> = FIXTURES_RUTAS): Transporte {
  return {
    proveedor: "estimado",
    async pedir(p) {
      const f = leerFixture(p, fixtures);
      return f.ok ? f : { ok: true, respuesta: estimar(p, claveDe(p)) };
    },
  };
}

/** Respuestas de Valhalla que se guardan en memoria (las más nuevas). */
const MAX_CACHE_VALHALLA = 5000;

/**
 * La grabada si existe; si no, Valhalla en `url` (con caché en memoria); si Valhalla no responde o
 * no encuentra ruta, el respaldo (o el error). Solo para correr en local.
 */
export function transporteValhalla(
  url: string,
  o: { respaldo?: Transporte | null; fixtures?: Record<string, FixtureRuta>; fetch?: FetchLike } = {},
): Transporte {
  const cache = new Map<string, unknown>();
  let avisado = false;
  return {
    proveedor: "valhalla",
    fuente: `${FUENTE_VALHALLA} (las grabadas: © Mapbox, © OpenStreetMap)`,
    async pedir(p) {
      const f = leerFixture(p, o.fixtures);
      if (f.ok) return f;
      const clave = claveDe(p);
      if (cache.has(clave)) return { ok: true, respuesta: cache.get(clave) };
      const v = await pedirValhalla(url, p, o.fetch);
      if (v.ok) {
        if (cache.size >= MAX_CACHE_VALHALLA) cache.delete(cache.keys().next().value as string);
        cache.set(clave, v.respuesta);
        return v;
      }
      if (!avisado) {
        avisado = true;
        console.warn(`[rutas] ${v.mensaje} Se usa el respaldo.`);
      }
      return o.respaldo ? o.respaldo.pedir(p) : error("valhalla", "red", v.mensaje, clave);
    },
  };
}

// ─── Lectura de las respuestas de Mapbox ─────────────────────────────────────

/** Directions → ruta. Null si la respuesta no trae una ruta. */
export function leerRuta(respuesta: unknown): RutaCalle | null {
  const ruta = (respuesta as { routes?: { geometry?: { coordinates?: Polilinea }; distance?: number; duration?: number }[] })?.routes?.[0];
  const linea = ruta?.geometry?.coordinates;
  if (!ruta || !Array.isArray(linea) || linea.length < 2 || typeof ruta.distance !== "number" || typeof ruta.duration !== "number") return null;
  return { linea, metros: ruta.distance, segundos: ruta.duration };
}

/** Directions con alternativas → todas las rutas válidas, en el orden de Mapbox. */
export function leerRutas(respuesta: unknown): RutaCalle[] {
  const rutas = (respuesta as { routes?: unknown[] })?.routes ?? [];
  return rutas.map((r) => leerRuta({ routes: [r] })).filter((r): r is RutaCalle => r !== null);
}

/** Isochrone → un polígono por minuto pedido, en el orden pedido. Null si falta alguno. */
export function leerIsocronas(respuesta: unknown, minutos: number[]): IsocronaCalle[] | null {
  const features =
    (respuesta as { features?: { properties?: { contour?: number }; geometry?: { type?: string; coordinates?: unknown } }[] })?.features ?? [];
  const salida: IsocronaCalle[] = [];
  for (const m of minutos) {
    const f = features.find((x) => x.properties?.contour === m);
    const g = f?.geometry;
    if (!g || !Array.isArray(g.coordinates)) return null;
    // Con polygons=true llega Polygon; si el contorno no cierra, LineString: se cierra a mano.
    const poligono: Poligono =
      g.type === "Polygon" ? (g.coordinates as Poligono) : g.type === "LineString" ? [[...(g.coordinates as Polilinea), (g.coordinates as Polilinea)[0]]] : [];
    if (!poligono.length) return null;
    salida.push({ minutos: m, poligono });
  }
  return salida;
}

/** Matrix → segundos y metros. Null si las dimensiones no calzan. */
export function leerMatriz(respuesta: unknown, filas: number, columnas: number): MatrizCalle | null {
  const r = respuesta as { durations?: (number | null)[][]; distances?: (number | null)[][] };
  const ok = (m: unknown): m is (number | null)[][] =>
    Array.isArray(m) && m.length === filas && m.every((f) => Array.isArray(f) && f.length === columnas);
  if (!ok(r?.durations)) return null;
  return { segundos: r.durations, metros: ok(r.distances) ? r.distances : r.durations.map((f) => f.map(() => null)) };
}

// ─── Peticiones ──────────────────────────────────────────────────────────────

export const peticionRuta = (origen: Coordenada, destino: Coordenada, perfil: Perfil = "driving"): Peticion => ({
  tipo: "ruta",
  perfil,
  origen,
  destino,
});

/** Las isócronas en grupos de hasta 4 contornos, en orden creciente. */
export function peticionesIsocronas(origen: Coordenada, minutos: number[], perfil: Perfil = "driving"): Peticion[] {
  const orden = [...new Set(minutos)].sort((a, b) => a - b);
  const salida: Peticion[] = [];
  for (let i = 0; i < orden.length; i += LIMITES_MAPBOX.isocronas_contornos) {
    salida.push({ tipo: "isocronas", perfil, origen, minutos: orden.slice(i, i + LIMITES_MAPBOX.isocronas_contornos) });
  }
  return salida;
}

/**
 * La matriz partida en bloques que caben en una petición (25 coordenadas). Cada bloque dice
 * desde qué fila y columna va.
 */
export function bloquesMatriz(
  origenes: Coordenada[],
  destinos: Coordenada[],
  perfil: Perfil = "driving",
): { peticion: Peticion & { tipo: "matriz" }; fila: number; columna: number }[] {
  const max = LIMITES_MAPBOX.matriz_coordenadas;
  const porOrigen = Math.max(1, Math.min(origenes.length, Math.floor(max / 2)));
  const salida: { peticion: Peticion & { tipo: "matriz" }; fila: number; columna: number }[] = [];
  for (let i = 0; i < origenes.length; i += porOrigen) {
    const o = origenes.slice(i, i + porOrigen);
    const porDestino = max - o.length;
    for (let j = 0; j < destinos.length; j += porDestino) {
      salida.push({ peticion: { tipo: "matriz", perfil, origenes: o, destinos: destinos.slice(j, j + porDestino) }, fila: i, columna: j });
    }
  }
  return salida;
}

// ─── Cliente ─────────────────────────────────────────────────────────────────

const valida = (c: Coordenada) =>
  Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;

/** Cliente de rutas sobre un transporte. */
export function clienteSobre(t: Transporte): ClienteRutas {
  const p = t.proveedor;
  const fuente = t.fuente ?? FUENTE_RUTAS;
  const malaRespuesta = (q: Peticion) =>
    error(p, "formato", `La respuesta para la ${describir(q)} no tiene el formato esperado.`, claveDe(q));
  return {
    proveedor: p,

    async ruta(origen, destino) {
      if (!valida(origen) || !valida(destino)) return error(p, "peticion_invalida", "Coordenadas inválidas: se esperan [lon, lat].", null);
      const q = peticionRuta(origen, destino);
      const r = await t.pedir(q);
      if (!r.ok) return r;
      const ruta = leerRuta(r.respuesta);
      return ruta ? { ok: true, proveedor: p, fuente, claves: [claveDe(q)], ...ruta } : malaRespuesta(q);
    },

    async alternativas(origen, destino) {
      if (!valida(origen) || !valida(destino)) return error(p, "peticion_invalida", "Coordenadas inválidas: se esperan [lon, lat].", null);
      const q: Peticion = { tipo: "alternativas", perfil: "driving", origen, destino };
      const r = await t.pedir(q);
      if (!r.ok) return r;
      const rutas = leerRutas(r.respuesta);
      return rutas.length ? { ok: true, proveedor: p, fuente, claves: [claveDe(q)], rutas } : malaRespuesta(q);
    },

    async isocronas(origen, minutos) {
      if (!valida(origen)) return error(p, "peticion_invalida", "Coordenadas inválidas: se esperan [lon, lat].", null);
      const fuera = minutos.filter((m) => !Number.isInteger(m) || m < 1 || m > LIMITES_MAPBOX.isocronas_max_min);
      if (!minutos.length || fuera.length) {
        return error(p, "peticion_invalida", `Minutos inválidos (${fuera.join(", ") || "ninguno"}): enteros de 1 a 60.`, null);
      }
      const todas: IsocronaCalle[] = [];
      const claves: string[] = [];
      for (const q of peticionesIsocronas(origen, minutos)) {
        const r = await t.pedir(q);
        if (!r.ok) return r;
        const lista = leerIsocronas(r.respuesta, (q as Peticion & { tipo: "isocronas" }).minutos);
        if (!lista) return malaRespuesta(q);
        todas.push(...lista);
        claves.push(claveDe(q));
      }
      const isocronas = minutos.map((m) => todas.find((x) => x.minutos === m)!);
      return { ok: true, proveedor: p, fuente, claves, isocronas };
    },

    async matriz(origenes, destinos) {
      if (!origenes.length || !destinos.length || ![...origenes, ...destinos].every(valida)) {
        return error(p, "peticion_invalida", "La matriz necesita al menos un origen y un destino [lon, lat].", null);
      }
      const segundos = origenes.map(() => destinos.map((): number | null => null));
      const metros = origenes.map(() => destinos.map((): number | null => null));
      const claves: string[] = [];
      for (const b of bloquesMatriz(origenes, destinos)) {
        const r = await t.pedir(b.peticion);
        if (!r.ok) return r;
        const m = leerMatriz(r.respuesta, b.peticion.origenes.length, b.peticion.destinos.length);
        if (!m) return malaRespuesta(b.peticion);
        m.segundos.forEach((fila, i) => fila.forEach((v, j) => (segundos[b.fila + i][b.columna + j] = v)));
        m.metros.forEach((fila, i) => fila.forEach((v, j) => (metros[b.fila + i][b.columna + j] = v)));
        claves.push(claveDe(b.peticion));
      }
      return { ok: true, proveedor: p, fuente, claves, segundos, metros };
    },
  };
}

export interface OpcionesCliente {
  /** "estimado" o "fixtures". Cualquier otro valor (o nada) usa "fixtures". */
  proveedor?: string | null;
  /** Fixtures a leer en vez de las empaquetadas (pruebas). */
  fixtures?: Record<string, FixtureRuta>;
  /**
   * URL de Valhalla en local (RUTAS_VALHALLA_URL). Con ella, lo que no está grabado sale de
   * Valhalla y el `proveedor` pedido queda de respaldo si Valhalla no responde.
   */
  valhalla_url?: string | null;
  /** fetch a usar con Valhalla (pruebas). */
  fetch?: FetchLike;
}

/** Cliente de rutas según el proveedor. */
export function crearClienteRutas(o: OpcionesCliente = {}): ClienteRutas {
  const estimado = (o.proveedor ?? "").trim().toLowerCase() === "estimado";
  const base = estimado ? transporteEstimado(o.fixtures) : transporteFixtures(o.fixtures);
  const url = o.valhalla_url?.trim();
  if (!url) return clienteSobre(base);
  return clienteSobre(transporteValhalla(url, { respaldo: estimado ? base : null, fixtures: o.fixtures, fetch: o.fetch }));
}
