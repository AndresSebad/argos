// Nombres legibles de las patrullas (A4): sigla en el mapa, nombre completo en el panel.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { nombreUnidad, siglaUnidad } from "./unidades.ts";

describe("unidades", () => {
  it("da sigla y nombre a los 10 móviles de la flota", () => {
    const esperado: [string, string, string][] = [
      ["cb-r1", "CAR 1", "Carabineros 1"],
      ["cb-r2", "CAR 2", "Carabineros 2"],
      ["lc-r1", "LCO 1", "Seguridad Las Condes 1"],
      ["lc-r2", "LCO 2", "Seguridad Las Condes 2"],
      ["vi-r1", "VIT 1", "Seguridad Vitacura 1"],
      ["vi-r2", "VIT 2", "Seguridad Vitacura 2"],
      ["lb-r1", "LBA 1", "Seguridad Lo Barnechea 1"],
      ["lb-r2", "LBA 2", "Seguridad Lo Barnechea 2"],
      ["pr-r1", "PRO 1", "Seguridad Providencia 1"],
      ["pr-r2", "PRO 2", "Seguridad Providencia 2"],
    ];
    for (const [id, sigla, nombre] of esperado) {
      assert.equal(siglaUnidad(id), sigla);
      assert.equal(nombreUnidad(id), nombre);
    }
  });

  it("un id desconocido se muestra tal cual, nunca «undefined»", () => {
    assert.equal(siglaUnidad("xx-r3"), "xx-r3");
    assert.equal(nombreUnidad("movil-7a"), "movil-7a");
    assert.equal(siglaUnidad(""), "");
  });
});

it("las patrullas de otras comunas no repiten sigla", () => {
  assert.equal(siglaUnidad("cb-cerr1"), "CAR CERR 1");
  assert.equal(siglaUnidad("cb-r2"), "CAR 2");
  assert.equal(siglaUnidad("lc-b03"), "LCO 3");
});
