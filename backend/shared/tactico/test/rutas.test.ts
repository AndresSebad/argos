// Pruebas del cliente de rutas (D20, issue #16): rutas grabadas, rutas estimadas, errores legibles
// y que el escenario base corre sin red.

import { describe, expect, it } from "vitest";
import { ESCENARIOS_EMPAQUETADOS } from "../../../agents/data/escenarios/index";
import {
  bloquesMatriz,
  claveDe,
  crearClienteRutas,
  FUENTE_RUTAS,
  GRABACIONES,
  grafoEmpaquetado,
  peticionRuta,
  planTactico,
  type Coordenada,
  type EscenarioGrabable,
  type UnidadMotor,
} from "../index";

const A: Coordenada = [-70.57118, -33.39793];
const B: Coordenada = [-70.58448, -33.40348];

describe("claves y peticiones", () => {
  it("la clave es estable y no cambia por ruido bajo el metro", () => {
    const c = claveDe(peticionRuta(A, B));
    expect(c).toMatch(/^ruta-[0-9a-f]{16}$/);
    expect(claveDe(peticionRuta([A[0] + 1e-7, A[1]], B))).toBe(c);
    expect(claveDe(peticionRuta(B, A))).not.toBe(c);
  });

  it("parte la matriz en bloques de 25 coordenadas como máximo", () => {
    const puntos = Array.from({ length: 31 }, (_, i): Coordenada => [-70.5 - i / 1000, -33.4]);
    const bloques = bloquesMatriz([A], puntos);
    expect(bloques).toHaveLength(2);
    for (const b of bloques) expect(b.peticion.origenes.length + b.peticion.destinos.length).toBeLessThanOrEqual(25);
    expect(bloques.map((b) => b.columna)).toEqual([0, 24]);
  });

  it("por defecto solo lee las grabadas", () => {
    expect(crearClienteRutas().proveedor).toBe("fixtures");
    expect(crearClienteRutas({ proveedor: "otro" }).proveedor).toBe("fixtures");
    expect(crearClienteRutas({ proveedor: "estimado" }).proveedor).toBe("estimado");
  });

  it("rechaza coordenadas y minutos inválidos", async () => {
    const c = crearClienteRutas({ proveedor: "estimado" });
    expect(await c.ruta([NaN, 0], B)).toMatchObject({ ok: false, codigo: "peticion_invalida" });
    expect(await c.isocronas(A, [0, 90])).toMatchObject({ ok: false, codigo: "peticion_invalida" });
  });

  it("si falta una grabada, el proveedor fixtures lo dice", async () => {
    const r = await crearClienteRutas({ fixtures: {} }).ruta(A, B);
    expect(r).toMatchObject({ ok: false, codigo: "sin_fixture", clave: claveDe(peticionRuta(A, B)) });
  });
});

describe("rutas estimadas (sin grabada)", () => {
  const c = crearClienteRutas({ proveedor: "estimado", fixtures: {} });

  it("la ruta une origen y destino, y la misma petición da la misma", async () => {
    const a = await c.ruta(A, B);
    const b = await c.ruta(A, B);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.linea[0]).toEqual(A);
    expect(a.linea[a.linea.length - 1]).toEqual(B);
    expect(a.linea.length).toBeGreaterThan(2);
    expect(a.metros).toBeGreaterThan(1300);
    expect(a.segundos).toBeGreaterThan(0);
    expect(a.fuente).toBe(FUENTE_RUTAS);
    expect(b.linea).toEqual(a.linea);
  });

  it("hay alternativas, la primera es la más rápida", async () => {
    const r = await c.alternativas!(A, B);
    expect(r.ok && r.rutas.length).toBe(3);
    if (r.ok) expect(r.rutas[0].segundos).toBeLessThanOrEqual(r.rutas[1].segundos);
  });

  it("isócronas en el orden pedido y matriz completa", async () => {
    const i = await c.isocronas(A, [5, 2]);
    expect(i.ok && i.isocronas.map((x) => x.minutos)).toEqual([5, 2]);
    const destinos = Array.from({ length: 30 }, (_, n): Coordenada => [-70.5 - n / 1000, -33.4]);
    const m = await c.matriz([A], destinos);
    expect(m.ok && m.segundos[0].every((v) => typeof v === "number")).toBe(true);
  });
});

// Los escenarios del replay; el base (las-condes-vitacura) es el del MCP (#50).
const escenarioBase = ESCENARIOS_EMPAQUETADOS["las-condes-vitacura"];
const escenarioProvidencia = ESCENARIOS_EMPAQUETADOS["providencia-encerrona"];

describe("escenarios sin red (rutas grabadas)", () => {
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
