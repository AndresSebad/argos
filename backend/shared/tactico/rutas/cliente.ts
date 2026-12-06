// Cliente de rutas (D20, issue #16): una sola interfaz para rutas, isócronas y matrices de
// tiempo por calle. Tres proveedores detrás de la misma interfaz:
// - "fixtures" (por defecto): lee respuestas de Mapbox grabadas en fixtures/rutas. Sin red.
// - "mapbox": llama a la API de Mapbox con el token que se le da.
// - "grabar": llama a Mapbox y entrega cada respuesta a `guardar` (lo usa bun run rutas:grabar).
// - "mixto": primero la fixture; si no hay y existe el token, Mapbox, con caché en memoria. Lo
//   usa el mundo vivo: el crimen puede ser en cualquier esquina.
// OSRM puede sumarse como otro Transporte. Nunca lanza: si falta una fixture o Mapbox falla,
// devuelve { ok: false } con un mensaje que el modelo puede leer.

import type { Coordenada, Poligono, Polilinea } from "../tipos";
import { FIXTURES_RUTAS } from "../fixtures/rutas/index";
import { canonica, claveDe, describir, type Peticion, type Perfil } from "./clave";

export { claveDe, canonica, describir, type Peticion, type Perfil } from "./clave";

/** Fuente que se cita en cada salida que usa rutas de Mapbox. */
export const FUENTE_RUTAS = "© Mapbox, © OpenStreetMap";

export type ProveedorRutas = "mapbox" | "fixtures" | "grabar" | "mixto";

/** Límites de la API de Mapbox (perfil driving). */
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

export type CodigoErrorRutas = "sin_fixture" | "sin_token" | "mapbox" | "red" | "peticion_invalida";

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
  pedir(p: Peticion): Promise<Crudo>;
}

const error = (proveedor: ProveedorRutas, codigo: CodigoErrorRutas, mensaje: string, clave: string | null): ErrorRutas => ({
  ok: false,
  codigo,
  mensaje,
  proveedor,
  clave,
});

const coords = (lista: Coordenada[]) => lista.map((c) => `${c[0]},${c[1]}`).join(";");

/** URL de Mapbox para una petición (sin el token). */
export function urlMapbox(p: Peticion, base = "https://api.mapbox.com"): string {
  const q = canonica(p);
  switch (q.tipo) {
    case "ruta":
      return `${base}/directions/v5/mapbox/${q.perfil}/${coords([q.origen, q.destino])}?geometries=geojson&overview=full&alternatives=false&steps=false`;
    case "alternativas":
      return `${base}/directions/v5/mapbox/${q.perfil}/${coords([q.origen, q.destino])}?geometries=geojson&overview=full&alternatives=true&steps=false`;
    case "isocronas":
      return `${base}/isochrone/v1/mapbox/${q.perfil}/${coords([q.origen])}?contours_minutes=${q.minutos.join(",")}&polygons=true&denoise=1`;
    case "matriz": {
      const n = q.origenes.length;
      const fuentes = q.origenes.map((_, i) => i).join(";");
      const destinos = q.destinos.map((_, j) => n + j).join(";");
      return `${base}/directions-matrix/v1/mapbox/${q.perfil}/${coords([...q.origenes, ...q.destinos])}?sources=${fuentes}&destinations=${destinos}&annotations=duration,distance`;
    }
  }
}

export interface OpcionesMapbox {
  /** Token público de Mapbox (pk.). Se pasa por parámetro: nunca escrito en el código. */
  token: string | undefined;
  /** fetch a usar (en pruebas, uno simulado). */
  fetch?: typeof fetch;
  base?: string;
  proveedor?: ProveedorRutas;
}

/** Transporte que llama a Mapbox. */
export function transporteMapbox(o: OpcionesMapbox): Transporte {
  const proveedor = o.proveedor ?? "mapbox";
  const f = o.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return {
    proveedor,
    async pedir(p) {
      const clave = claveDe(p);
      if (!o.token) return error(proveedor, "sin_token", "Falta MAPBOX_TOKEN: no se pueden pedir rutas a Mapbox.", clave);
      let r: Response;
      try {
        r = await f(`${urlMapbox(p, o.base)}&access_token=${encodeURIComponent(o.token)}`);
      } catch (e) {
        return error(proveedor, "red", `Mapbox no respondió (${describir(p)}): ${e instanceof Error ? e.message : String(e)}.`, clave);
      }
      let cuerpo: unknown = null;
      try {
        cuerpo = await r.json();
      } catch {
        cuerpo = null;
      }
      const msg = (cuerpo as { message?: string; code?: string } | null)?.message ?? (cuerpo as { code?: string } | null)?.code ?? "";
      if (!r.ok) {
        const pista = r.status === 401 || r.status === 403 ? " Revisa MAPBOX_TOKEN." : r.status === 429 ? " Límite de peticiones." : "";
        return error(proveedor, "mapbox", `Mapbox respondió ${r.status} (${describir(p)})${msg ? `: ${msg}` : ""}.${pista}`, clave);
      }
      const code = (cuerpo as { code?: string } | null)?.code;
      if (p.tipo !== "isocronas" && code !== "Ok") {
        return error(proveedor, "mapbox", `Mapbox no encontró ${describir(p)} (código ${code ?? "desconocido"}).`, clave);
      }
      if (cuerpo && typeof cuerpo === "object" && "uuid" in cuerpo) delete (cuerpo as { uuid?: unknown }).uuid;
      return { ok: true, respuesta: cuerpo };
    },
  };
}

/** Busca la fixture de una petición. Síncrono: sirve para armar el grafo empaquetado. */
export function leerFixture(p: Peticion, fixtures: Record<string, FixtureRuta> = FIXTURES_RUTAS): Crudo {
  const clave = claveDe(p);
  const f = fixtures[clave];
  if (!f) {
    return error(
      "fixtures",
      "sin_fixture",
      `No hay fixture para la ${describir(p)} (clave ${clave}). Grábala con bun run rutas:grabar o usa RUTAS_PROVEEDOR=mapbox.`,
      clave,
    );
  }
  return { ok: true, respuesta: f.respuesta };
}

/** Transporte que lee las fixtures empaquetadas (o las que se le den). Sin red. */
export function transporteFixtures(fixtures: Record<string, FixtureRuta> = FIXTURES_RUTAS): Transporte {
  return { proveedor: "fixtures", pedir: async (p) => leerFixture(p, fixtures) };
}

/** Respuestas de Mapbox del proveedor mixto, por clave. Vive lo que vive el aislado. */
const CACHE_MIXTO = new Map<string, unknown>();
/** Tope de la caché en memoria (las más viejas salen primero). */
const MAX_CACHE_MIXTO = 2000;

/**
 * Transporte mixto: la fixture si existe; si no, Mapbox (con token) y guarda la respuesta en
 * memoria. Sin token se comporta como fixtures (devuelve sin_fixture).
 */
export function transporteMixto(o: OpcionesMapbox & { fixtures?: Record<string, FixtureRuta> }): Transporte {
  const mapbox = transporteMapbox({ ...o, proveedor: "mixto" });
  return {
    proveedor: "mixto",
    async pedir(p) {
      const f = leerFixture(p, o.fixtures);
      if (f.ok) return f;
      if (!o.token) return { ...f, proveedor: "mixto" };
      const clave = claveDe(p);
      if (CACHE_MIXTO.has(clave)) return { ok: true, respuesta: CACHE_MIXTO.get(clave) };
      const r = await mapbox.pedir(p);
      if (r.ok) {
        if (CACHE_MIXTO.size >= MAX_CACHE_MIXTO) CACHE_MIXTO.delete(CACHE_MIXTO.keys().next().value!);
        CACHE_MIXTO.set(clave, r.respuesta);
      }
      return r;
    },
  };
}

/** Transporte que llama a Mapbox y entrega cada respuesta buena a `guardar`. */
export function transporteGrabar(o: OpcionesMapbox & { guardar: (f: FixtureRuta) => void | Promise<void> }): Transporte {
  const mapbox = transporteMapbox({ ...o, proveedor: "grabar" });
  return {
    proveedor: "grabar",
    async pedir(p) {
      const r = await mapbox.pedir(p);
      if (r.ok) await o.guardar({ clave: claveDe(p), peticion: canonica(p), grabado_en: new Date().toISOString(), respuesta: r.respuesta });
      return r;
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
  const malaRespuesta = (q: Peticion) =>
    error(p, "mapbox", `La respuesta de Mapbox para la ${describir(q)} no tiene el formato esperado.`, claveDe(q));
  return {
    proveedor: p,

    async ruta(origen, destino) {
      if (!valida(origen) || !valida(destino)) return error(p, "peticion_invalida", "Coordenadas inválidas: se esperan [lon, lat].", null);
      const q = peticionRuta(origen, destino);
      const r = await t.pedir(q);
      if (!r.ok) return r;
      const ruta = leerRuta(r.respuesta);
      return ruta ? { ok: true, proveedor: p, fuente: FUENTE_RUTAS, claves: [claveDe(q)], ...ruta } : malaRespuesta(q);
    },

    async alternativas(origen, destino) {
      if (!valida(origen) || !valida(destino)) return error(p, "peticion_invalida", "Coordenadas inválidas: se esperan [lon, lat].", null);
      const q: Peticion = { tipo: "alternativas", perfil: "driving", origen, destino };
      const r = await t.pedir(q);
      if (!r.ok) return r;
      const rutas = leerRutas(r.respuesta);
      return rutas.length ? { ok: true, proveedor: p, fuente: FUENTE_RUTAS, claves: [claveDe(q)], rutas } : malaRespuesta(q);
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
      return { ok: true, proveedor: p, fuente: FUENTE_RUTAS, claves, isocronas };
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
      return { ok: true, proveedor: p, fuente: FUENTE_RUTAS, claves, segundos, metros };
    },
  };
}

export interface OpcionesCliente {
  /** RUTAS_PROVEEDOR: "mapbox", "mixto" o "fixtures". Cualquier otro valor (o nada) usa "fixtures". */
  proveedor?: string | null;
  /** MAPBOX_TOKEN (para "mapbox", "mixto" y "grabar"). */
  token?: string;
  fetch?: typeof fetch;
  /** Fixtures a leer en vez de las empaquetadas (pruebas). */
  fixtures?: Record<string, FixtureRuta>;
  /** Solo "grabar": dónde guardar cada respuesta. */
  guardar?: (f: FixtureRuta) => void | Promise<void>;
}

/** Elige el proveedor. Por defecto "fixtures": la demo nunca depende de la red. */
export function elegirProveedor(valor: string | null | undefined): ProveedorRutas {
  const v = (valor ?? "").trim().toLowerCase();
  return v === "mapbox" ? "mapbox" : v === "grabar" ? "grabar" : v === "mixto" ? "mixto" : "fixtures";
}

/** Cliente de rutas según RUTAS_PROVEEDOR. "grabar" exige `guardar`. */
export function crearClienteRutas(o: OpcionesCliente = {}): ClienteRutas {
  const proveedor = elegirProveedor(o.proveedor);
  if (proveedor === "mapbox") return clienteSobre(transporteMapbox({ token: o.token, fetch: o.fetch }));
  if (proveedor === "mixto") return clienteSobre(transporteMixto({ token: o.token, fetch: o.fetch, fixtures: o.fixtures }));
  if (proveedor === "grabar") {
    if (!o.guardar) throw new Error("RUTAS_PROVEEDOR=grabar necesita una función guardar (solo en el script rutas:grabar).");
    return clienteSobre(transporteGrabar({ token: o.token, fetch: o.fetch, guardar: o.guardar }));
  }
  return clienteSobre(transporteFixtures(o.fixtures));
}
