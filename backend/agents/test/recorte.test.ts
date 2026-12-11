// Qué hace una patrulla cuando su corte ya no sirve (src/mundo/recorte.ts).
import { describe, expect, it } from "vitest";
import type { PlanTactico, PuntoIntercepcion, Propuesta } from "../src/contrato";
import { etasAPuntos, MARCA_RECORTE, propuestaRecorte, puntosAdelante, siguientePaso, type PuntoAdelante } from "../src/mundo/recorte";
import { esPropuestaDelMundo } from "../src/mundo/reobjetivo";
import type { ClienteRutas } from "../src/tactico";

const CALCULADO = "2026-12-07T13:00:00.000Z";
const T0 = Date.parse(CALCULADO);

function punto(id: string, ruta: string, lon: number, eta_auto: number): PuntoIntercepcion {
  return { id, incidente_id: "inc_1", ruta, lat: -33.4, lon, eta_auto, unidad: null, eta_unidad: null, margen: null, simulada: true };
}

function plan(puntos: PuntoIntercepcion[]): PlanTactico {
  return {
    incidente_id: "inc_1",
    version: 3,
    prediccion: {
      rutas: [
        { id: "R1", probabilidad: 0.45, polilinea: [[-70.5, -33.4], [-70.6, -33.4]] },
        { id: "R3", probabilidad: 0.4, polilinea: [[-70.5, -33.4], [-70.6, -33.41]] },
      ],
    },
    zona: null,
    puntos,
    propuestas: [],
    cobertura_minima: [],
    sin_cobertura: [],
    fuente_tiempos: "prueba",
    calculado_en: CALCULADO,
    simulada: true,
  } as unknown as PlanTactico;
}

function corte(unidad: string, lon: number, estado: Propuesta["estado"] = "confirmada"): Propuesta {
  return {
    id: `pro_${unidad}`,
    incidente_id: "inc_1",
    central: "carabineros",
    unidad,
    rol: "interceptar",
    destino: { lat: -33.4, lon, nombre: null },
    ruta: [],
    eta: 60,
    margen: 30,
    motivo: "Plan",
    evidencia: [],
    accion: "unidad.despachar",
    autonomia: "veto",
    estado,
    version_plan: 3,
    creada_en: CALCULADO,
    vence_en: CALCULADO,
    simulada: true,
  } as Propuesta;
}

const reglas = { activo: true, margen_min_s: 15, apoyo_m: 500, punto_igual_m: 150 };

describe("puntosAdelante", () => {
  const p = plan([punto("a", "R3", -70.52, 120), punto("b", "R1", -70.55, 200), punto("c", "R1", -70.53, 40)]);

  it("descuenta el tiempo desde el plan (con el ritmo) y deja fuera los que el auto ya pasó", () => {
    // 30 s reales × ritmo 2 = 60 s de calle: «c» (40 s) ya quedó atrás.
    const r = puntosAdelante({ plan: p, ahora_ms: T0 + 30_000, incidente_id: "inc_1", propuestas: [], unidad: "cb-r6", excluir_cerca_de: null, reglas, ritmo: 2 });
    expect(r.map((x) => x.punto.id)).toEqual(["b", "a"]);
    expect(r[0].auto_s).toBe(140);
  });

  it("ordena por la ruta más probable y luego el que el auto alcanza antes", () => {
    const r = puntosAdelante({ plan: p, ahora_ms: T0, incidente_id: "inc_1", propuestas: [], unidad: "cb-r6", excluir_cerca_de: null, reglas, ritmo: 1 });
    expect(r.map((x) => x.punto.id)).toEqual(["c", "b", "a"]);
  });

  it("no ofrece un punto que ya corta otra unidad ni el que la unidad deja", () => {
    const r = puntosAdelante({
      plan: p,
      ahora_ms: T0,
      incidente_id: "inc_1",
      propuestas: [corte("lc-r15", -70.55), corte("cb-r6", -70.52)],
      unidad: "cb-r6",
      excluir_cerca_de: [-70.53, -33.4],
      reglas,
      ritmo: 1,
    });
    // «b» lo corta LCO 15; «c» es donde estaba; la propuesta propia (en «a») no le quita el punto.
    expect(r.map((x) => x.punto.id)).toEqual(["a"]);
  });

  it("sin plan no hay puntos", () => {
    expect(puntosAdelante({ plan: null, ahora_ms: T0, incidente_id: "inc_1", propuestas: [], unidad: "x", excluir_cerca_de: null, reglas })).toEqual([]);
  });
});

describe("siguientePaso", () => {
  const puntos: PuntoAdelante[] = [
    { punto: punto("b", "R1", -70.55, 100), auto_s: 100 },
    { punto: punto("a", "R3", -70.52, 120), auto_s: 120 },
  ];

  it("1. otro corte más adelante si llega con ventaja", () => {
    const r = siguientePaso({ puntos, etas_s: [95, 60], al_auto_m: 100, contacto: "lc-r2", hay_apoyo: false, reglas });
    expect(r).toEqual({ tipo: "recorte", punto: puntos[1].punto, eta_s: 60, margen_s: 60 });
  });

  it("2. apoyo si no alcanza ningún corte y lo sigue una sola unidad", () => {
    const r = siguientePaso({ puntos, etas_s: [95, 110], al_auto_m: 300, contacto: "lc-r2", hay_apoyo: false, apoyo_activo: true, reglas });
    expect(r).toEqual({ tipo: "apoyo", de: "lc-r2" });
  });

  it("3. libre si ya hay apoyo, si queda lejos del auto o si nadie lo sigue", () => {
    const sin = { puntos, etas_s: [95, 110], apoyo_activo: true, reglas };
    expect(siguientePaso({ ...sin, al_auto_m: 300, contacto: "lc-r2", hay_apoyo: true }).tipo).toBe("libre");
    expect(siguientePaso({ ...sin, al_auto_m: 900, contacto: "lc-r2", hay_apoyo: false }).tipo).toBe("libre");
    expect(siguientePaso({ ...sin, al_auto_m: 100, contacto: null, hay_apoyo: false }).tipo).toBe("libre");
  });

  it("apagado, siempre libre", () => {
    expect(siguientePaso({ puntos, etas_s: [10, 10], al_auto_m: 10, contacto: "x", hay_apoyo: false, reglas: { ...reglas, activo: false } }).tipo).toBe("libre");
  });
});

describe("etasAPuntos", () => {
  const puntos: PuntoAdelante[] = [{ punto: punto("a", "R1", -70.55, 100), auto_s: 100 }];

  it("usa la matriz con el factor de emergencia", async () => {
    const cliente = { matriz: async () => ({ ok: true, segundos: [[100]], metros: [[1000]] }) } as unknown as ClienteRutas;
    const [s] = await etasAPuntos(cliente, { lon: -70.54, lat: -33.4 }, puntos, { factor_unidad_emergencia: 0.7, tortuosidad: 1.3 } as never);
    expect(s).toBe(70);
  });

  it("sin matriz, línea recta", async () => {
    const cliente = { matriz: async () => { throw new Error("sin red"); } } as unknown as ClienteRutas;
    const [s] = await etasAPuntos(cliente, { lon: -70.54, lat: -33.4 }, puntos, { factor_unidad_emergencia: 0.7, tortuosidad: 1.3 } as never);
    expect(s).toBeGreaterThan(0);
  });
});

describe("propuestaRecorte", () => {
  it("es del mundo (un plan nuevo no la vence) y dice cuánto antes llega", async () => {
    const p = await propuestaRecorte({
      incidente: { id: "inc_1", version: 4, simulada: true },
      unidad: { id: "cb-r6", central: "carabineros" },
      rol: "interceptar",
      accion: "unidad.despachar",
      punto: punto("a", "R3", -70.52, 120),
      eta_s: 60,
      margen_s: 45,
      porque: "cb-r6: el auto ya pasó por su punto",
      evidencia: ["sen_1"],
      ahora: CALCULADO,
      version_plan: 3,
      plazo_s: 15,
    });
    expect(p.motivo.startsWith(MARCA_RECORTE)).toBe(true);
    expect(esPropuestaDelMundo(p)).toBe(true);
    expect(p.motivo).toContain("llega 45 s antes");
    expect(p.estado).toBe("pendiente");
    expect(p.margen).toBe(45);
  });
});
