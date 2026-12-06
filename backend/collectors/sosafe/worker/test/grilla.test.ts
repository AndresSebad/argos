import { describe, expect, it } from "vitest";

import { leerCfg } from "../src/config";
import { TOPE_API, debeSubdividir, estacionar, hijos, intervalo, masViejo, nuevoEstado, resumenCeldas, semillar } from "../src/grilla";

const bbox: [number, number, number, number] = [-33.45, -70.66, -33.43, -70.64];
const cfg = leerCfg({ BBOX: bbox.join(",") });
const AHORA = 1_760_000_000_000;
describe("semillar", () => {
  it("cubre el bbox sin huecos ni ids repetidos", () => {
    const celdas = semillar(bbox, 500, AHORA);
    expect(celdas.length).toBeGreaterThan(4);
    expect(new Set(celdas.map((c) => c.id)).size).toBe(celdas.length);
    for (const c of celdas) {
      expect(c.depth).toBe(0);
      expect(c.r).toBe(500);
      expect(c.due).toBe(AHORA);
      // El cuadrado de la celda toca el bbox (el centro puede quedar afuera, en el borde).
      const mitadLat = (c.r * Math.SQRT2) / 2 / 111_320;
      expect(c.lat + mitadLat).toBeGreaterThanOrEqual(bbox[0]);
      expect(c.lat - mitadLat).toBeLessThanOrEqual(bbox[2]);
    }
  });

  it("los centros quedan a un lado de distancia: las celdas no se solapan de más", () => {
    const [a, b] = semillar(bbox, 500, AHORA);
    const dLat = Math.abs(a.lat - b.lat) * 111_320;
    const dLng = Math.abs(a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    // Celdas vecinas: la separación en el eje que cambia es el lado, 1,414 radios.
    expect(Math.max(dLat, dLng)).toBeCloseTo(500 * Math.SQRT2, -1);
  });
});

describe("hijos", () => {
  const padre = semillar(bbox, 2000, AHORA)[0];

  it("son 4 y cubren el padre exacto con la mitad del radio", () => {
    const hijas = hijos(padre, cfg, AHORA);
    expect(hijas).toHaveLength(4);
    for (const h of hijas) {
      expect(h.depth).toBe(1);
      expect(h.r).toBe(padre.r / 2);
      expect(h.id).not.toBe(padre.id);
    }
    expect(new Set(hijas.map((h) => h.id)).size).toBe(4);
    // Los centros están a un cuarto de lado del centro del padre.
    const dLat = (hijas[0].lat - padre.lat) * 111_320;
    expect(Math.abs(dLat)).toBeCloseTo((padre.r * Math.SQRT2) / 4, -1);
  });

  it("poda las hijas que no tocan el bbox", () => {
    // Un padre centrado fuera de la esquina: la mitad de sus hijas cae afuera.
    const fuera = { ...padre, lat: bbox[0] - 0.05, lng: bbox[1] - 0.05 };
    const hijas = hijos(fuera, cfg, AHORA);
    expect(hijas.length).toBeLessThan(4);
    for (const h of hijas) {
      expect(h.lat).toBeGreaterThan(bbox[0]);
      expect(h.lng).toBeGreaterThan(bbox[1]);
    }
  });

  it("no baja del piso de radio ni de la profundidad máxima", () => {
    const enPiso = { ...padre, r: cfg.radioPiso };
    expect(hijos(enPiso, cfg, AHORA)).toEqual([]);
    const honda = { ...padre, depth: cfg.profundidadMax };
    expect(hijos(honda, cfg, AHORA)).toEqual([]);
  });
});

describe("masViejo", () => {
  it("toma el createdAt más antiguo", () => {
    expect(masViejo(["2026-12-06 10:00:00", "2026-12-06 08:00:00", "2026-12-06 09:00:00"])).toBe(Date.parse("2026-12-06T08:00:00Z"));
  });

  it("sin fechas válidas devuelve 0", () => {
    expect(masViejo([])).toBe(0);
    expect(masViejo([undefined, "ayer"])).toBe(0);
  });
});

describe("debeSubdividir", () => {
  const celda = { ...semillar(bbox, 2000, AHORA)[0], ultimaOk: Date.parse("2026-12-06T10:00:00Z") };

  const ahora = Date.parse("2026-12-06T10:10:00Z");

  it("solo cuando hay tope y el más viejo es posterior a la última pasada", () => {
    expect(debeSubdividir(celda, TOPE_API, Date.parse("2026-12-06T10:05:00Z"), ahora, 600_000)).toBe(true);
    expect(debeSubdividir(celda, TOPE_API, Date.parse("2026-12-06T09:55:00Z"), ahora, 600_000)).toBe(false);
    expect(debeSubdividir(celda, TOPE_API - 1, Date.parse("2026-12-06T10:05:00Z"), ahora, 600_000)).toBe(false);
  });

  it("en la primera vista compara contra el intervalo, no parte a ciegas", () => {
    const nueva = { ...celda, ultimaOk: 0 };
    // Los 300 no llegan ni al intervalo: hay 9 minutos tapados, se parte.
    expect(debeSubdividir(nueva, TOPE_API, ahora - 60_000, ahora, 600_000)).toBe(true);
    // Los 300 llegan más atrás que el intervalo: no hay hueco, no se parte.
    expect(debeSubdividir(nueva, TOPE_API, ahora - 900_000, ahora, 600_000)).toBe(false);
  });
});

describe("nuevoEstado", () => {
  const base = { ...semillar(bbox, 2000, AHORA)[0], ultimaOk: Date.parse("2026-12-06T10:00:00Z") };

  it("marca saturada y deja el próximo turno con el intervalo de su profundidad", () => {
    const e = nuevoEstado(base, cfg, AHORA, TOPE_API, 0, false);
    expect(e.sat).toBe(1);
    expect(e.due).toBe(AHORA + cfg.intervaloMs);
    expect(e.hits).toBe(TOPE_API);
  });

  it("marca el piso cuando ya no se puede partir", () => {
    const piso = { ...base, r: cfg.radioPiso };
    expect(nuevoEstado(piso, cfg, AHORA, TOPE_API, 0, false).enSuelo).toBe(1);
    expect(nuevoEstado(base, cfg, AHORA, TOPE_API, 0, true).enSuelo).toBe(0);
  });

  it("limpia la saturación cuando vuelve por debajo del tope", () => {
    const saturada = { ...base, sat: 1, enSuelo: 1 };
    const e = nuevoEstado(saturada, cfg, AHORA, 10, 0, false);
    expect(e.sat).toBe(0);
    expect(e.enSuelo).toBe(0);
  });
});

describe("intervalo", () => {
  it("se parte a la mitad por nivel y no baja del piso", () => {
    const base = semillar(bbox, 2000)[0];
    expect(intervalo({ ...base, depth: 1 }, cfg)).toBe(cfg.intervaloMs / 2);
    expect(intervalo({ ...base, depth: 5 }, cfg)).toBe(cfg.intervaloMinMs);
  });
});

describe("estacionar", () => {
  const padre = { ...semillar(bbox, 2000)[0], due: AHORA };

  it("con todas las hijas adentro el padre se estaciona", () => {
    expect(estacionar(padre, true, cfg, AHORA)).toBe(AHORA + cfg.intervaloMs * 6);
  });

  it("sin todas las hijas sigue con su turno", () => {
    expect(estacionar(padre, false, cfg, AHORA)).toBe(AHORA);
  });

  it("aunque ya esté estacionado, un segundo split con las hijas existentes lo vuelve a estacionar", () => {
    const estacionado = { ...padre, due: AHORA + 1_000_000 };
    expect(estacionar(estacionado, true, cfg, AHORA + 2_000_000)).toBe(AHORA + 2_000_000 + cfg.intervaloMs * 6);
  });
});

describe("resumenCeldas", () => {
  it("cuenta por profundidad, saturadas y en el piso", () => {
    const celdas = semillar(bbox, 500).map((c, i) => ({ ...c, sat: i === 0 ? 1 : 0, enSuelo: i === 0 ? 1 : 0 }));
    expect(resumenCeldas(celdas)).toEqual({ total: celdas.length, saturadas: 1, enSuelo: 1, porProfundidad: { 0: celdas.length } });
  });
});
