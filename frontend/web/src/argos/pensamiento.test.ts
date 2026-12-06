// Bitácora «Lo que piensa Argos»: rótulos, color y siglas de cada línea.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { colorLinea, rotuloActor, textoLinea } from "./pensamiento.ts";
import type { LineaPensamiento } from "./tipos.ts";

const linea = (l: Partial<LineaPensamiento>): LineaPensamiento => ({
  id: "evt_1",
  hora: "2026-12-06T13:20:42.242Z",
  actor: "argos",
  central: null,
  texto: "Abre el caso.",
  fuente: "Orquestador de Argos",
  ...l,
});

describe("pensamiento", () => {
  it("nombra a cada actor en palabras, no en siglas", () => {
    assert.equal(rotuloActor(linea({ actor: "senal", fuente: "Llamada a la central" })), "Llamada");
    assert.equal(rotuloActor(linea({ actor: "especialista", rol: "intercepcion" })), "Intercepción");
    assert.equal(rotuloActor(linea({ actor: "central", central: "carabineros" })), "Carabineros");
    assert.equal(rotuloActor(linea({ actor: "operador", central: "municipal-13114" })), "Operador · Las Condes");
    assert.equal(rotuloActor(linea({ actor: "sistema", central: "carabineros" })), "Sistema");
    assert.equal(rotuloActor(linea({ actor: "union" })), "Unión");
  });

  it("el color es el de la central; los agentes van en neutro", () => {
    assert.equal(colorLinea(linea({ central: "carabineros" })), "#32a467");
    assert.equal(colorLinea(linea({ central: null })), "#738091");
  });

  it("muestra la sigla de la patrulla, como el mapa", () => {
    assert.equal(textoLinea("cb-r2 corta R3 con 59 s de ventaja; lc-r2 corta R2."), "CAR 2 corta R3 con 59 s de ventaja; LCO 2 corta R2.");
  });
});
