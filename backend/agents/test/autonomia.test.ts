// Pruebas de los niveles de autonomía de Jev (D16). Dueño: incidente.

import { describe, expect, it } from "vitest";
import { confianzaGrupo, confianzaIncidente, nivelJev, textoNivel, UMBRALES_AUTONOMIA } from "../src/autonomia";
import { CONFIG } from "../src/config";

const senal = (id: string, raiz: string, p: number | null, confianza = 0.4) => ({
  id,
  fuente_raiz: raiz,
  confianza,
  clasificacion:
    p === null
      ? null
      : { es_delito: p, tipo: null, tipo_p: null, gravedad: null, gravedad_p: null, arma_p: null, origen: "cache" as const },
});

describe("D16: niveles de autonomía", () => {
  it("usa los umbrales de la config: 0,8 y 0,5", () => {
    expect(CONFIG.autonomia.aviso_automatico).toBe(0.8);
    expect(CONFIG.autonomia.preguntar_operador).toBe(0.5);
    expect(UMBRALES_AUTONOMIA).toEqual({ aviso_automatico: 0.8, revision_humana: 0.5 });
  });

  it("clasifica cada P en su nivel, con los bordes incluidos arriba", () => {
    expect(nivelJev(0.8)).toBe("automatico");
    expect(nivelJev(0.99)).toBe("automatico");
    expect(nivelJev(0.7999)).toBe("senal");
    expect(nivelJev(0.5)).toBe("senal");
    expect(nivelJev(0.4999)).toBe("revision_humana");
    expect(nivelJev(0)).toBe("revision_humana");
  });

  it("sin P, revisión humana", () => {
    expect(nivelJev(null)).toBe("revision_humana");
    expect(nivelJev(undefined)).toBe("revision_humana");
    expect(nivelJev(Number.NaN)).toBe("revision_humana");
  });

  it("acepta umbrales configurables", () => {
    const u = { aviso_automatico: 0.9, revision_humana: 0.3 };
    expect(nivelJev(0.85, u)).toBe("senal");
    expect(nivelJev(0.35, u)).toBe("senal");
    expect(nivelJev(0.25, u)).toBe("revision_humana");
  });

  it("explica el nivel con coma decimal", () => {
    expect(textoNivel("automatico", 0.9)).toContain("0,90");
    expect(textoNivel("senal", 0.6)).toContain("no avisa solo");
    expect(textoNivel("revision_humana", null)).toContain("sin dato");
  });
});

describe("D16: confianza del incidente", () => {
  it("combina fuentes independientes y cuenta una copia una sola vez", () => {
    expect(confianzaGrupo([senal("a", "a", 0.6)])).toBeCloseTo(0.6);
    expect(confianzaGrupo([senal("a", "a", 0.6), senal("b", "b", 0.5)])).toBeCloseTo(0.8);
    // Un repost (misma raíz) no sube la confianza.
    expect(confianzaGrupo([senal("a", "a", 0.6), senal("a2", "a", 0.5)])).toBeCloseTo(0.6);
  });

  it("sin Jev usa la confianza de la señal (una llamada: 0,9)", () => {
    expect(confianzaGrupo([senal("l", "l", null, 0.9)])).toBeCloseTo(0.9);
  });

  it("solo cuenta las señales unidas al incidente", () => {
    const todas = [senal("a", "a", 0.6), senal("b", "b", 0.5), senal("c", "c", 0.99)];
    expect(confianzaIncidente(["a", "b"], todas)).toBeCloseTo(0.8);
  });
});
