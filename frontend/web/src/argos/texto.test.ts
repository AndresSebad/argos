import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { limpiarTexto, limpiarTextos } from "./texto.ts";

describe("D33: el dashboard no dice «simulado»", () => {
  it("quita la palabra de los textos de hack-agents sin dejarlos cojos", () => {
    assert.equal(limpiarTexto("Simulado. Se ejecuta en 15 s, salvo que el operador frene."), "Se ejecuta en 15 s, salvo que el operador frene.");
    assert.equal(limpiarTexto("Simulado: el móvil lc-m12 ve un auto gris."), "El móvil lc-m12 ve un auto gris.");
    assert.equal(limpiarTexto("Orquestador de Argos: expediente del incidente (simulado)"), "Orquestador de Argos: expediente del incidente");
    assert.equal(limpiarTexto("Se ejecuta en 15 s, salvo que el operador frene. Simulado."), "Se ejecuta en 15 s, salvo que el operador frene.");
    assert.equal(limpiarTexto("Sin la palabra"), "Sin la palabra");
  });

  it("deja las claves y los valores de enumeración", () => {
    const v = limpiarTextos({ simulada: true, entrega: "simulado_no_enviado", fuente: "Motor táctico de Argos (simulado). Tiempos: Mapbox", n: 3 });
    assert.deepEqual(v, { simulada: true, entrega: "simulado_no_enviado", fuente: "Motor táctico de Argos. Tiempos: Mapbox", n: 3 });
  });
});
