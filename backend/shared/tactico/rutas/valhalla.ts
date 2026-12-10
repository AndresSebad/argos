// Rutas por calle con Valhalla (OpenStreetMap) corriendo en local: solo para desarrollo, sin costo
// ni límites. Se levanta con `make rutas-local` (infra/valhalla) y se activa con la variable
// RUTAS_VALHALLA_URL (por ejemplo http://localhost:8002) en el .dev.vars de argos-agents o argos-mcp.
//
// Traduce cada petición a la API de Valhalla y su respuesta a la forma de Mapbox, para que el
// cliente (cliente.ts) la lea igual que a las grabadas:
// - ruta y alternativas → POST /route        → { routes: [{ geometry, distance, duration }] }
// - isócronas           → POST /isochrone    → FeatureCollection con properties.contour (minutos)
// - matriz              → POST /sources_to_targets → { durations, distances }
// Nunca lanza: si Valhalla no responde o no encuentra ruta, devuelve un error que el cliente pasa
// al respaldo (la ruta grabada o la estimada).

import type { Coordenada, Polilinea } from "../tipos";
import type { Peticion } from "./clave";

/** Fuente que se cita cuando la ruta sale de Valhalla. */
export const FUENTE_VALHALLA = "Rutas por calle calculadas con Valhalla sobre © OpenStreetMap";

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export type CrudoValhalla = { ok: true; respuesta: unknown } | { ok: false; mensaje: string };

/** Polilínea codificada de Valhalla (precisión 6) → [lon, lat]. */
export function decodificarPolilinea(texto: string, precision = 6): Polilinea {
  const factor = 10 ** precision;
  const salida: Polilinea = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const siguiente = () => {
    let resultado = 0;
    let corrimiento = 0;
    let b: number;
    do {
      b = texto.charCodeAt(i++) - 63;
      resultado |= (b & 0x1f) << corrimiento;
      corrimiento += 5;
    } while (b >= 0x20 && i < texto.length);
    return resultado & 1 ? ~(resultado >> 1) : resultado >> 1;
  };
  while (i < texto.length) {
    lat += siguiente();
    lon += siguiente();
    salida.push([lon / factor, lat / factor]);
  }
  return salida;
}

const punto = (c: Coordenada) => ({ lon: c[0], lat: c[1] });

/** El cuerpo de la petición a Valhalla y su ruta. */
export function peticionValhalla(p: Peticion): { ruta: string; cuerpo: Record<string, unknown> } {
  switch (p.tipo) {
    case "ruta":
    case "alternativas":
      return {
        ruta: "/route",
        cuerpo: {
          locations: [punto(p.origen), punto(p.destino)],
          costing: "auto",
          units: "kilometers",
          directions_type: "none",
          ...(p.tipo === "alternativas" ? { alternates: 2 } : {}),
        },
      };
    case "isocronas":
      return {
        ruta: "/isochrone",
        cuerpo: {
          locations: [punto(p.origen)],
          costing: "auto",
          contours: p.minutos.map((time) => ({ time })),
          polygons: true,
          denoise: 1,
        },
      };
    case "matriz":
      return {
        ruta: "/sources_to_targets",
        cuerpo: {
          sources: p.origenes.map(punto),
          targets: p.destinos.map(punto),
          costing: "auto",
          units: "kilometers",
        },
      };
  }
}

interface ViajeValhalla {
  legs?: { shape?: string }[];
  summary?: { length?: number; time?: number };
}

/** Un viaje de Valhalla → una ruta con la forma de Mapbox (metros y segundos). */
function rutaMapbox(trip: ViajeValhalla | undefined) {
  if (!trip?.legs?.length || typeof trip.summary?.length !== "number" || typeof trip.summary?.time !== "number") return null;
  const coordinates = trip.legs.flatMap((l, i) => {
    const linea = l.shape ? decodificarPolilinea(l.shape) : [];
    return i === 0 ? linea : linea.slice(1);
  });
  if (coordinates.length < 2) return null;
  return { geometry: { type: "LineString", coordinates }, distance: trip.summary.length * 1000, duration: trip.summary.time };
}

/** El anillo exterior más grande de un MultiPolygon. */
function mayorPoligono(multi: number[][][][]): number[][][] {
  let mejor = multi[0] ?? [];
  for (const p of multi) if ((p[0]?.length ?? 0) > (mejor[0]?.length ?? 0)) mejor = p;
  return mejor;
}

/** La respuesta de Valhalla con la forma de la de Mapbox. Null si no se puede leer. */
export function aMapbox(p: Peticion, r: unknown): unknown | null {
  const x = r as Record<string, unknown> | null;
  if (!x || typeof x !== "object") return null;
  switch (p.tipo) {
    case "ruta":
    case "alternativas": {
      const viajes = [x.trip as ViajeValhalla | undefined, ...((x.alternates as { trip?: ViajeValhalla }[] | undefined) ?? []).map((a) => a.trip)];
      const routes = viajes.map(rutaMapbox).filter((v) => v !== null);
      if (!routes.length) return null;
      return { routes: p.tipo === "ruta" ? routes.slice(0, 1) : routes };
    }
    case "isocronas": {
      const features = ((x.features as { properties?: { contour?: number }; geometry?: { type?: string; coordinates?: unknown } }[]) ?? []).map((f) => {
        const g = f.geometry;
        const geometry = g?.type === "MultiPolygon" ? { type: "Polygon", coordinates: mayorPoligono(g.coordinates as number[][][][]) } : g;
        return { type: "Feature", properties: { contour: Number(f.properties?.contour) }, geometry };
      });
      return { type: "FeatureCollection", features };
    }
    case "matriz": {
      const m = x.sources_to_targets as unknown;
      // Formato clásico (verbose): una fila por origen con { time, distance } por destino.
      if (Array.isArray(m)) {
        const filas = m as ({ time?: number | null; distance?: number | null } | null)[][];
        return {
          durations: filas.map((f) => f.map((c) => (typeof c?.time === "number" ? c.time : null))),
          distances: filas.map((f) => f.map((c) => (typeof c?.distance === "number" ? c.distance * 1000 : null))),
        };
      }
      // Formato conciso (verbose: false): { durations, distances } en segundos y kilómetros.
      const c = m as { durations?: (number | null)[][]; distances?: (number | null)[][] } | undefined;
      if (!c?.durations) return null;
      return { durations: c.durations, distances: c.distances?.map((f) => f.map((v) => (typeof v === "number" ? v * 1000 : null))) };
    }
  }
}

/** Pide a Valhalla y traduce. Nunca lanza. */
export async function pedirValhalla(url: string, p: Peticion, f: FetchLike = fetch as unknown as FetchLike): Promise<CrudoValhalla> {
  const { ruta, cuerpo } = peticionValhalla(p);
  try {
    const res = await f(`${url.replace(/\/+$/, "")}${ruta}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const motivo = (json as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
      return { ok: false, mensaje: `Valhalla no dio ruta: ${motivo}.` };
    }
    const respuesta = aMapbox(p, json);
    return respuesta ? { ok: true, respuesta } : { ok: false, mensaje: "Valhalla respondió en un formato inesperado." };
  } catch (e) {
    return { ok: false, mensaje: `Valhalla no responde en ${url} (${e instanceof Error ? e.message : String(e)}).` };
  }
}
