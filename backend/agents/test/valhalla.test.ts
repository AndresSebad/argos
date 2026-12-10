// Proveedor Valhalla (solo en local): traduce peticiones y respuestas a la forma de Mapbox y, si
// Valhalla no responde, cae al respaldo sin romper. Sin red: fetch falso.
import { describe, expect, it } from "vitest";
import {
  aMapbox,
  crearClienteRutas,
  decodificarPolilinea,
  peticionValhalla,
  type Coordenada,
  type FetchLike,
  type FixtureRuta,
} from "../../shared/tactico";

const A: Coordenada = [-70.5701, -33.4105];
const B: Coordenada = [-70.5502, -33.3987];

/** Codifica [lon, lat] como polilínea de precisión 6 (la inversa de decodificarPolilinea). */
function codificar(linea: Coordenada[]): string {
  let salida = "";
  let pLat = 0;
  let pLon = 0;
  const uno = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1;
    while (x >= 0x20) {
      salida += String.fromCharCode((0x20 | (x & 0x1f)) + 63);
      x >>= 5;
    }
    salida += String.fromCharCode(x + 63);
  };
  for (const [lon, lat] of linea) {
    const la = Math.round(lat * 1e6);
    const lo = Math.round(lon * 1e6);
    uno(la - pLat);
    uno(lo - pLon);
    pLat = la;
    pLon = lo;
  }
  return salida;
}

const viaje = (linea: Coordenada[], km: number, s: number) => ({ legs: [{ shape: codificar(linea) }], summary: { length: km, time: s } });

/** fetch falso: responde según la ruta de Valhalla y anota las peticiones. */
function falso(respuestas: Record<string, unknown>, pedidas: string[] = []): FetchLike {
  return async (url) => {
    const ruta = new URL(url).pathname;
    pedidas.push(ruta);
    const r = respuestas[ruta];
    return { ok: r !== undefined, status: r === undefined ? 400 : 200, json: async () => r ?? { error: "No path could be found" } };
  };
}

describe("traducción de Valhalla a la forma de Mapbox", () => {
  it("decodifica la polilínea de precisión 6", () => {
    const linea: Coordenada[] = [A, [-70.56, -33.405], B];
    const d = decodificarPolilinea(codificar(linea));
    expect(d).toHaveLength(3);
    d.forEach((c, i) => {
      expect(c[0]).toBeCloseTo(linea[i][0], 6);
      expect(c[1]).toBeCloseTo(linea[i][1], 6);
    });
  });

  it("pide la ruta en auto, sin indicaciones, y las alternativas con alternates", () => {
    const r = peticionValhalla({ tipo: "ruta", perfil: "driving", origen: A, destino: B });
    expect(r.ruta).toBe("/route");
    expect(r.cuerpo).toMatchObject({ costing: "auto", locations: [{ lon: A[0], lat: A[1] }, { lon: B[0], lat: B[1] }] });
    expect(peticionValhalla({ tipo: "alternativas", perfil: "driving", origen: A, destino: B }).cuerpo).toMatchObject({ alternates: 2 });
  });

  it("ruta: kilómetros a metros y la línea como GeoJSON", () => {
    const m = aMapbox({ tipo: "ruta", perfil: "driving", origen: A, destino: B }, { trip: viaje([A, B], 2.5, 300) }) as {
      routes: { distance: number; duration: number; geometry: { coordinates: Coordenada[] } }[];
    };
    expect(m.routes[0].distance).toBe(2500);
    expect(m.routes[0].duration).toBe(300);
    expect(m.routes[0].geometry.coordinates).toHaveLength(2);
  });

  it("matriz en los dos formatos de Valhalla", () => {
    const p = { tipo: "matriz" as const, perfil: "driving" as const, origenes: [A], destinos: [A, B] };
    const verbose = aMapbox(p, { sources_to_targets: [[{ time: 0, distance: 0 }, { time: 120, distance: 1.2 }]] });
    expect(verbose).toEqual({ durations: [[0, 120]], distances: [[0, 1200]] });
    const conciso = aMapbox(p, { sources_to_targets: { durations: [[0, 120]], distances: [[0, 1.2]] } });
    expect(conciso).toEqual({ durations: [[0, 120]], distances: [[0, 1200]] });
  });

  it("isócronas: un MultiPolygon queda como su polígono más grande", () => {
    const chico = [[[0, 0], [1, 0], [0, 0]]];
    const grande = [[[0, 0], [2, 0], [2, 2], [0, 0]]];
    const m = aMapbox(
      { tipo: "isocronas", perfil: "driving", origen: A, minutos: [5] },
      { features: [{ properties: { contour: 5 }, geometry: { type: "MultiPolygon", coordinates: [chico, grande] } }] },
    ) as { features: { geometry: { type: string; coordinates: unknown } }[] };
    expect(m.features[0].geometry).toEqual({ type: "Polygon", coordinates: grande });
  });
});

describe("cliente con Valhalla", () => {
  it("lo que no está grabado sale de Valhalla, con su fuente, y queda en caché", async () => {
    const pedidas: string[] = [];
    const c = crearClienteRutas({
      proveedor: "estimado",
      valhalla_url: "http://localhost:8002",
      fixtures: {},
      fetch: falso({ "/route": { trip: viaje([A, [-70.56, -33.41], B], 3, 360) } }, pedidas),
    });
    const r = await c.ruta(A, B);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proveedor).toBe("valhalla");
    expect(r.fuente).toMatch(/OpenStreetMap/);
    expect(r.linea).toHaveLength(3);
    expect(r.metros).toBe(3000);
    await c.ruta(A, B);
    expect(pedidas).toEqual(["/route"]);
  });

  it("la ruta grabada manda: no se le pide a Valhalla", async () => {
    const grabada = { routes: [{ geometry: { coordinates: [A, B] }, distance: 10, duration: 1 }] };
    const fixtures: Record<string, FixtureRuta> = {};
    const { claveDe } = await import("../../shared/tactico");
    const p = { tipo: "ruta" as const, perfil: "driving" as const, origen: A, destino: B };
    fixtures[claveDe(p)] = { clave: claveDe(p), peticion: p, grabado_en: "2026-12-01", respuesta: grabada };
    const pedidas: string[] = [];
    const c = crearClienteRutas({ proveedor: "estimado", valhalla_url: "http://x", fixtures, fetch: falso({}, pedidas) });
    const r = await c.ruta(A, B);
    expect(r.ok && r.metros).toBe(10);
    expect(pedidas).toEqual([]);
  });

  it("si Valhalla no responde: con estimado, la inventada; con fixtures, un error legible", async () => {
    const caido: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    const estimado = crearClienteRutas({ proveedor: "estimado", valhalla_url: "http://localhost:8002", fixtures: {}, fetch: caido });
    const r = await estimado.ruta(A, B);
    expect(r.ok).toBe(true);
    const grabadas = crearClienteRutas({ proveedor: "fixtures", valhalla_url: "http://localhost:8002", fixtures: {}, fetch: caido });
    const e = await grabadas.ruta(A, B);
    expect(e.ok).toBe(false);
    if (!e.ok) {
      expect(e.codigo).toBe("red");
      expect(e.mensaje).toMatch(/Valhalla no responde/);
    }
  });

  it("sin URL, el cliente no cambia (producción)", async () => {
    const c = crearClienteRutas({ proveedor: "estimado", fixtures: {} });
    expect(c.proveedor).toBe("estimado");
  });
});
