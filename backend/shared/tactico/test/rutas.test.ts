// Pruebas del cliente de rutas (D20, issue #16): las tres implementaciones (Mapbox con fetch
// simulado, fixtures y grabar), los errores legibles y que el escenario base corre sin red.

import { describe, expect, it } from "vitest";
import { ESCENARIOS_EMPAQUETADOS } from "../../../agents/data/escenarios/index";
import {
  bloquesMatriz,
  claveDe,
  crearClienteRutas,
  elegirProveedor,
  FUENTE_RUTAS,
  GRABACIONES,
  grafoEmpaquetado,
  peticionRuta,
  planTactico,
  urlMapbox,
  type Coordenada,
  type EscenarioGrabable,
  type FixtureRuta,
  type UnidadMotor,
} from "../index";

const A: Coordenada = [-70.57118, -33.39793];
const B: Coordenada = [-70.58448, -33.40348];

const RESP_RUTA = {
  code: "Ok",
  routes: [{ geometry: { type: "LineString", coordinates: [A, [-70.578, -33.4005], B] }, distance: 1350.5, duration: 140.2 }],
  waypoints: [],
  uuid: "borrar",
};
const RESP_ISO = {
  type: "FeatureCollection",
  features: [5, 2].map((m) => ({
    type: "Feature",
    properties: { contour: m },
    geometry: { type: "Polygon", coordinates: [[A, B, [-70.58, -33.39], A]] },
  })),
};

/** fetch simulado: responde según la API y guarda las URLs pedidas. */
function fetchFalso(responder: (url: string) => { status: number; cuerpo: unknown }) {
  const urls: string[] = [];
  const f = (async (entrada: RequestInfo | URL) => {
    const url = String(entrada);
    urls.push(url);
    const r = responder(url);
    return new Response(JSON.stringify(r.cuerpo), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, urls };
}

function respuestaMatriz(url: string) {
  const q = new URL(url).searchParams;
  const filas = q.get("sources")!.split(";").length;
  const columnas = q.get("destinations")!.split(";").length;
  return {
    code: "Ok",
    durations: Array.from({ length: filas }, (_, i) => Array.from({ length: columnas }, (_, j) => 60 + i * 10 + j)),
    distances: Array.from({ length: filas }, (_, i) => Array.from({ length: columnas }, (_, j) => 500 + i * 10 + j)),
  };
}

const mapboxBueno = (url: string) =>
  url.includes("/directions/v5/")
    ? { status: 200, cuerpo: structuredClone(RESP_RUTA) }
    : url.includes("/isochrone/")
      ? { status: 200, cuerpo: RESP_ISO }
      : { status: 200, cuerpo: respuestaMatriz(url) };

describe("claves y peticiones", () => {
  it("la clave es estable y no cambia por ruido bajo el metro", () => {
    const c = claveDe(peticionRuta(A, B));
    expect(c).toMatch(/^ruta-[0-9a-f]{16}$/);
    expect(claveDe(peticionRuta([A[0] + 1e-7, A[1]], B))).toBe(c);
    expect(claveDe(peticionRuta(B, A))).not.toBe(c);
  });

  it("arma las URLs de Directions, Isochrone y Matrix sin el token", () => {
    expect(urlMapbox(peticionRuta(A, B))).toContain("/directions/v5/mapbox/driving/-70.57118,-33.39793;-70.58448,-33.40348?geometries=geojson&overview=full");
    expect(urlMapbox({ tipo: "isocronas", perfil: "driving", origen: A, minutos: [2, 5] })).toContain("contours_minutes=2,5&polygons=true");
    const m = urlMapbox({ tipo: "matriz", perfil: "driving", origenes: [A], destinos: [B, A] });
    expect(m).toContain("/directions-matrix/v1/mapbox/driving/");
    expect(m).toContain("sources=0&destinations=1;2&annotations=duration,distance");
    expect(m).not.toContain("access_token");
  });

  it("parte la matriz en bloques de 25 coordenadas como máximo", () => {
    const puntos = Array.from({ length: 31 }, (_, i): Coordenada => [-70.5 - i / 1000, -33.4]);
    const bloques = bloquesMatriz([A], puntos);
    expect(bloques).toHaveLength(2);
    for (const b of bloques) expect(b.peticion.origenes.length + b.peticion.destinos.length).toBeLessThanOrEqual(25);
    expect(bloques.map((b) => b.columna)).toEqual([0, 24]);
  });

  it("RUTAS_PROVEEDOR elige el proveedor; por defecto fixtures", () => {
    expect(elegirProveedor(undefined)).toBe("fixtures");
    expect(elegirProveedor("")).toBe("fixtures");
    expect(elegirProveedor("osrm")).toBe("fixtures");
    expect(elegirProveedor(" Mapbox ")).toBe("mapbox");
    expect(crearClienteRutas().proveedor).toBe("fixtures");
  });
});

describe("proveedor mapbox (fetch simulado)", () => {
  it("ruta: línea, metros, segundos y fuente", async () => {
    const { f, urls } = fetchFalso(mapboxBueno);
    const c = crearClienteRutas({ proveedor: "mapbox", token: "pk.prueba", fetch: f });
    const r = await c.ruta(A, B);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.metros).toBe(1350.5);
    expect(r.segundos).toBe(140.2);
    expect(r.linea).toHaveLength(3);
    expect(r.fuente).toBe(FUENTE_RUTAS);
    expect(r.proveedor).toBe("mapbox");
    expect(urls[0]).toContain("access_token=pk.prueba");
  });

  it("isócronas: un polígono por minuto, en el orden pedido", async () => {
    const { f } = fetchFalso(mapboxBueno);
    const r = await crearClienteRutas({ proveedor: "mapbox", token: "pk.prueba", fetch: f }).isocronas(A, [5, 2]);
    expect(r.ok && r.isocronas.map((x) => x.minutos)).toEqual([5, 2]);
  });

  it("matriz: junta los bloques en una sola tabla", async () => {
    const { f, urls } = fetchFalso(mapboxBueno);
    const destinos = Array.from({ length: 30 }, (_, i): Coordenada => [-70.5 - i / 1000, -33.4]);
    const r = await crearClienteRutas({ proveedor: "mapbox", token: "pk.prueba", fetch: f }).matriz([A], destinos);
    expect(urls).toHaveLength(2);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.segundos[0]).toHaveLength(30);
    expect(r.segundos[0][0]).toBe(60);
    expect(r.segundos[0][24]).toBe(60); // primera columna del segundo bloque
    expect(r.metros[0][29]).toBe(505);
  });

  it("si Mapbox falla, devuelve un error legible y no lanza", async () => {
    const { f } = fetchFalso(() => ({ status: 401, cuerpo: { message: "Not Authorized - Invalid Token" } }));
    const r = await crearClienteRutas({ proveedor: "mapbox", token: "pk.malo", fetch: f }).ruta(A, B);
    expect(r).toMatchObject({ ok: false, codigo: "mapbox", proveedor: "mapbox" });
    expect(!r.ok && r.mensaje).toContain("401");
    expect(!r.ok && r.mensaje).toContain("MAPBOX_TOKEN");

    const caida = (async () => {
      throw new Error("sin conexión");
    }) as unknown as typeof fetch;
    const r2 = await crearClienteRutas({ proveedor: "mapbox", token: "pk.prueba", fetch: caida }).matriz([A], [B]);
    expect(r2).toMatchObject({ ok: false, codigo: "red" });

    const sinRuta = fetchFalso(() => ({ status: 200, cuerpo: { code: "NoRoute", routes: [] } }));
    const r3 = await crearClienteRutas({ proveedor: "mapbox", token: "pk.prueba", fetch: sinRuta.f }).ruta(A, B);
    expect(r3).toMatchObject({ ok: false, codigo: "mapbox" });
  });

  it("sin token no llama a la red", async () => {
    const { f, urls } = fetchFalso(mapboxBueno);
    const r = await crearClienteRutas({ proveedor: "mapbox", fetch: f }).ruta(A, B);
    expect(r).toMatchObject({ ok: false, codigo: "sin_token" });
    expect(urls).toHaveLength(0);
  });

  it("rechaza coordenadas y minutos inválidos sin llamar a la red", async () => {
    const { f, urls } = fetchFalso(mapboxBueno);
    const c = crearClienteRutas({ proveedor: "mapbox", token: "pk.prueba", fetch: f });
    expect(await c.ruta([NaN, 0], B)).toMatchObject({ ok: false, codigo: "peticion_invalida" });
    expect(await c.isocronas(A, [0, 90])).toMatchObject({ ok: false, codigo: "peticion_invalida" });
    expect(urls).toHaveLength(0);
  });
});

describe("proveedor grabar y fixtures", () => {
  it("grabar guarda cada respuesta y fixtures la lee igual, sin red", async () => {
    const guardadas: Record<string, FixtureRuta> = {};
    const { f } = fetchFalso(mapboxBueno);
    const grabar = crearClienteRutas({ proveedor: "grabar", token: "pk.prueba", fetch: f, guardar: (x) => void (guardadas[x.clave] = x) });
    const vivo = await grabar.ruta(A, B);
    await grabar.isocronas(A, [2, 5]);
    await grabar.matriz([A], [B]);
    expect(Object.keys(guardadas)).toHaveLength(3);
    const fx = guardadas[claveDe(peticionRuta(A, B))];
    expect(fx.peticion).toEqual({ tipo: "ruta", perfil: "driving", origen: A, destino: B });
    expect((fx.respuesta as { uuid?: string }).uuid).toBeUndefined();

    const sinRed = crearClienteRutas({ proveedor: "fixtures", fixtures: guardadas });
    const leida = await sinRed.ruta(A, B);
    expect(leida.ok && vivo.ok && leida.metros === vivo.metros && leida.segundos === vivo.segundos).toBe(true);
    expect(leida.ok && leida.proveedor).toBe("fixtures");
    expect((await sinRed.isocronas(A, [2, 5])).ok).toBe(true);
    expect((await sinRed.matriz([A], [B])).ok).toBe(true);
  });

  it("grabar sin función guardar falla al crearse, no a mitad de la demo", () => {
    expect(() => crearClienteRutas({ proveedor: "grabar", token: "pk.prueba" })).toThrow(/guardar/);
  });

  it("si falta una fixture, el error dice cuál y cómo grabarla", async () => {
    const r = await crearClienteRutas({ proveedor: "fixtures", fixtures: {} }).ruta(A, B);
    expect(r).toMatchObject({ ok: false, codigo: "sin_fixture", clave: claveDe(peticionRuta(A, B)) });
    expect(!r.ok && r.mensaje).toContain("bun run rutas:grabar");
  });
});

// Los escenarios del replay; el base (las-condes-vitacura) es el del MCP (#50).
const escenarioBase = ESCENARIOS_EMPAQUETADOS["las-condes-vitacura"];
const escenarioProvidencia = ESCENARIOS_EMPAQUETADOS["providencia-encerrona"];

describe("escenarios sin red (RUTAS_PROVEEDOR=fixtures)", () => {
  const escenarios = [escenarioBase, escenarioProvidencia] as unknown as EscenarioGrabable[];

  /**
   * Orígenes sin grabar (no hubo red para grabarlos). El avistamiento en terreno de la demo
   * (sen_demo_lcv_t1, acceso a Kennedy por Costanera Sur) calza con una ruta: el motor no re-ancla
   * y no pide rutas desde ese punto. La zona desde ahí sale en círculos (respaldo, con aviso)
   * hasta grabar sus isócronas con bun run rutas:grabar.
   */
  const SIN_GRABAR: Record<string, string> = { "las-condes-vitacura": "-70.59825,-33.40791" };

  it("todo lo que se graba para los escenarios está en las fixtures empaquetadas", async () => {
    const cliente = crearClienteRutas({ proveedor: "fixtures" });
    for (const e of escenarios) {
      const origen = SIN_GRABAR[e.id];
      for (const g of GRABACIONES) {
        const errores = await g.correr(cliente, e);
        const faltan = origen ? errores.filter((m) => !m.includes(`de ${origen} a `) && !m.includes(`desde ${origen}`)) : errores;
        expect(faltan, `${e.id}: ${g.nombre}`).toEqual([]);
      }
    }
  });

  it("la red troncal sale entera de Mapbox, sin línea recta", () => {
    const g = grafoEmpaquetado();
    expect(g.conteo.linea_recta).toBe(0);
    expect(g.fuente_tiempos).toContain(FUENTE_RUTAS);
  });

  it("el plan del escenario base se calcula con fixtures, con ETAs de la matriz", async () => {
    const e = escenarioBase as unknown as { unidades: UnidadMotor[]; inicio: string };
    const incidente = {
      id: "inc_prueba",
      version: 1,
      arma: true,
      huida: { direccion: "poniente" as const, lat: -33.39793, lon: -70.57118, hora: e.inicio },
      comuna_actual: "13114",
      senales: [],
      procedencia: {},
      centrales: [],
      actualizado_en: e.inicio,
      simulada: true,
    };
    const r = await planTactico(incidente, e.unidades, null, "2026-12-05T21:05:00-03:00", {
      cliente: crearClienteRutas({ proveedor: "fixtures" }),
    });
    expect(r.prediccion.rutas.length).toBeGreaterThan(0);
    // ETAs a los puntos de las rutas: de la matriz grabada o en línea recta (avisado).
    expect(r.supuestos.etas_total).toBeGreaterThan(0);
    if (r.supuestos.etas_con_matriz < r.supuestos.etas_total) expect(r.supuestos.avisos.join(" ")).toContain("matriz");
    expect(r.supuestos.fuente_rutas).toContain(FUENTE_RUTAS);
    expect(r.centrales_a_sumar.some((c) => c.central === "carabineros")).toBe(true);
    // Determinista: dos corridas, la misma salida.
    const r2 = await planTactico(incidente, e.unidades, null, "2026-12-05T21:05:00-03:00", {
      cliente: crearClienteRutas({ proveedor: "fixtures" }),
    });
    expect(r2).toEqual(r);
  });
});
