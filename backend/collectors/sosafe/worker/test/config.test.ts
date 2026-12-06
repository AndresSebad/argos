import { describe, expect, it } from "vitest";

import { leerCfg } from "../src/config";

describe("leerCfg", () => {
  it("usa los valores por defecto", () => {
    const cfg = leerCfg({});
    expect(cfg.bbox).toEqual([-33.62, -70.82, -33.28, -70.48]);
    expect(cfg.radioInicial).toBe(2000);
    expect(cfg.radioPiso).toBe(400);
    expect(cfg.profundidadMax).toBe(2);
    expect(cfg.intervaloMs).toBe(20 * 60_000);
    expect(cfg.intervaloMinMs).toBe(5 * 60_000);
    expect(cfg.topeDiario).toBe(60_000);
    expect(cfg.deviceId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("rechaza bbox invertido y radios incoherentes", () => {
    expect(() => leerCfg({ BBOX: "-33.2,-70.1,-33.6,-70.5" })).toThrow(/invertido/);
    expect(() => leerCfg({ BBOX: "nada" })).toThrow(/BBOX debe ser/);
    expect(() => leerCfg({ RADIO_INICIAL: "400", RADIO_PISO: "900" })).toThrow(/RADIO_PISO/);
    expect(() => leerCfg({ TOPE_DIARIO: "0" })).toThrow(/TOPE_DIARIO/);
    expect(() => leerCfg({ RADIO_PISO: "200" })).toThrow(/RADIO_PISO/);
  });

  it("acepta overrides de vars", () => {
    const cfg = leerCfg({ BBOX: "-33.5,-70.7,-33.4,-70.6", INTERVALO_MIN: "5", CELDAS_POR_CORRIDA: "7" });
    expect(cfg.intervaloMs).toBe(5 * 60_000);
    expect(cfg.celdasPorCorrida).toBe(7);
    expect(cfg.bbox).toEqual([-33.5, -70.7, -33.4, -70.6]);
  });
});
