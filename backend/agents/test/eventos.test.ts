// Cómo termina una persecución (src/criminal/eventos.ts): choque, a pie o panne, y la detención
// según cuántas unidades del caso estén a mano. Calibración en docs/product/13-persecucion-y-captura.md.
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import type { Unidad } from "../src/contrato";
import { mulberry32 } from "../src/criminal/criminal";
import { elegirEvento, probabilidadEvento, probabilidadTrasEvento, revisarEvento, tasasPorMinuto } from "../src/criminal/eventos";

const e = CONFIG.criminal.eventos;
const AUTO: [number, number] = [-70.57, -33.4];

const unidad = (id: string, metrosAlNorte: number): Unidad => ({
  id,
  fuerza: "carabineros",
  central: "carabineros-cenco",
  comuna: "13114",
  lat: AUTO[1] + metrosAlNorte / 111_320,
  lon: AUTO[0],
  estado: "disponible",
  actualizada_en: "2026-12-07T16:00:00Z",
  simulada: true,
});

/** Azar fijo: devuelve los números en orden. */
const fijo = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length];
};

describe("tasas", () => {
  it("presionado choca y se baja más; sin presión baja el ritmo", () => {
    const con = tasasPorMinuto({ presionado: true, entorno: "autopista", velocidad_kmh: 70 });
    const sin = tasasPorMinuto({ presionado: false, entorno: "autopista", velocidad_kmh: 70 });
    expect(con.choque).toBeCloseTo(e.tasa_min.choque, 5);
    expect(sin.choque).toBeCloseTo(e.tasa_min.choque * e.factor_sin_presion, 5);
    expect(sin.a_pie).toBeLessThan(con.a_pie);
    expect(sin.panne).toBe(con.panne);
  });

  it("la avenida de día y la alta velocidad suben el choque", () => {
    const calle = tasasPorMinuto({ presionado: true, entorno: "calle", velocidad_kmh: 70 });
    const avenida = tasasPorMinuto({ presionado: true, entorno: "avenida_dia", velocidad_kmh: 70 });
    const rapido = tasasPorMinuto({ presionado: true, entorno: "calle", velocidad_kmh: 100 });
    expect(avenida.choque).toBeGreaterThan(calle.choque);
    expect(rapido.choque).toBeCloseTo(calle.choque * e.factor_velocidad_alta_choque, 5);
  });

  it("el choque es el evento más común", () => {
    const t = tasasPorMinuto({ presionado: true, entorno: "autopista", velocidad_kmh: 70 });
    expect(elegirEvento(t, 0)).toBe("choque");
    expect(elegirEvento(t, 0.99)).toBe("panne");
    expect(t.choque / (t.choque + t.a_pie + t.panne)).toBeGreaterThan(0.6);
  });

  it("la probabilidad de un evento crece con el tiempo", () => {
    const t = tasasPorMinuto({ presionado: true, entorno: "autopista", velocidad_kmh: 70 });
    expect(probabilidadEvento(t, 0)).toBe(0);
    expect(probabilidadEvento(t, 60)).toBeLessThan(probabilidadEvento(t, 240));
  });
});

describe("detención tras el evento", () => {
  it("más unidades a mano, más probable; a pie cuesta más que tras un choque", () => {
    expect(probabilidadTrasEvento("choque", 0)).toBe(0);
    expect(probabilidadTrasEvento("a_pie", 1)).toBeLessThan(probabilidadTrasEvento("choque", 1));
    expect(probabilidadTrasEvento("a_pie", 3)).toBeGreaterThan(probabilidadTrasEvento("a_pie", 1));
    expect(probabilidadTrasEvento("a_pie", 9)).toBe(probabilidadTrasEvento("a_pie", 3));
  });

  const base = { punto: AUTO, segundos: 12, entorno: "autopista" as const, donde: "autopista con tráfico rápido", velocidad_kmh: 70 };

  it("choca con una unidad cerca y la detienen", () => {
    const r = revisarEvento({ ...base, del_caso: [unidad("car-1", 100), unidad("car-2", 3000)], azar: fijo(0, 0, 0) });
    expect(r).toMatchObject({ evento: "choque", detenido: true, cerca: 1 });
    expect(r?.unidad?.id).toBe("car-1");
    expect(r?.texto).toContain("car-1");
  });

  it("sin nadie cerca, escapan a pie", () => {
    const r = revisarEvento({ ...base, del_caso: [unidad("car-2", 3000)], azar: fijo(0, 0, 0) });
    expect(r).toMatchObject({ evento: "choque", detenido: false, cerca: 0 });
    expect(r?.texto).toContain("No había unidades cerca");
  });

  it("si el azar no alcanza, el auto sigue", () => {
    expect(revisarEvento({ ...base, del_caso: [unidad("car-1", 100)], azar: fijo(0.999) })).toBeNull();
    expect(revisarEvento({ ...base, segundos: 0, del_caso: [unidad("car-1", 100)], azar: fijo(0) })).toBeNull();
  });
});

describe("calibración (Monte Carlo)", () => {
  /** Simula persecuciones de `minutos`, revisión cada 12 s; devuelve la fracción de cada final. */
  function simular(op: { minutos: number; unidades: Unidad[]; n?: number }) {
    const n = op.n ?? 4000;
    const cuenta = { choque: 0, a_pie: 0, panne: 0, detenido: 0, sigue: 0 };
    for (let i = 0; i < n; i++) {
      const azar = mulberry32(1000 + i);
      let r = null;
      for (let s = 0; s < op.minutos * 60 && !r; s += 12) {
        r = revisarEvento({ punto: AUTO, segundos: 12, entorno: "autopista", donde: "autopista", velocidad_kmh: 75, del_caso: op.unidades, azar });
      }
      if (!r) cuenta.sigue++;
      else {
        cuenta[r.evento]++;
        if (r.detenido) cuenta.detenido++;
      }
    }
    return Object.fromEntries(Object.entries(cuenta).map(([k, v]) => [k, v / n])) as Record<keyof typeof cuenta, number>;
  }

  it("con la unidad de contacto detrás: la mayoría termina en un evento y el choque domina", () => {
    const r = simular({ minutos: 4, unidades: [unidad("car-1", 60)] });
    const eventos = r.choque + r.a_pie + r.panne;
    expect(eventos).toBeGreaterThan(0.5);
    expect(r.choque / eventos).toBeGreaterThan(0.55);
    expect(r.a_pie / eventos).toBeGreaterThan(0.2);
    // Detención por evento: por debajo del 77 % de California con apoyo aéreo (faltan los cortes).
    expect(r.detenido).toBeGreaterThan(0.3);
    expect(r.detenido).toBeLessThan(0.6);
  });

  it("sin nadie cerca: pocos eventos y casi nunca hay detención", () => {
    const r = simular({ minutos: 4, unidades: [unidad("car-1", 3000)] });
    expect(r.choque + r.a_pie + r.panne).toBeLessThan(0.3);
    expect(r.detenido).toBe(0);
  });

  it("con tres unidades encima, la detención sube", () => {
    const una = simular({ minutos: 4, unidades: [unidad("car-1", 60)] });
    const tres = simular({ minutos: 4, unidades: [unidad("car-1", 60), unidad("car-2", 200), unidad("car-3", 350)] });
    expect(tres.detenido).toBeGreaterThan(una.detenido);
  });
});
