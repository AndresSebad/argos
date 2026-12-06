// Refresco adaptativo: con una propuesta pendiente (ventana de veto de D32) se lee cada 1 s.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CADA_MS, CADA_MS_PENDIENTES, refrescoCaso, refrescoTablero } from "./refresco.ts";
import type { Tablero, VistaCaso } from "./tipos.ts";

describe("refresco", () => {
  it("el tablero se lee cada 1 s si algún incidente tiene pendientes; si no, cada 5 s", () => {
    const tablero = (pendientes: number) =>
      ({ incidentes: [{ pendientes: Array.from({ length: pendientes }, () => ({})) }] }) as unknown as Tablero;
    assert.equal(refrescoTablero(tablero(1)), CADA_MS_PENDIENTES);
    assert.equal(refrescoTablero(tablero(0)), CADA_MS);
    assert.equal(refrescoTablero(undefined), CADA_MS);
  });

  it("el caso se lee cada 1 s si tiene una propuesta pendiente", () => {
    const caso = (estado: string) => ({ propuestas: [{ estado }] }) as unknown as VistaCaso;
    assert.equal(refrescoCaso(caso("pendiente")), CADA_MS_PENDIENTES);
    assert.equal(refrescoCaso(caso("confirmada")), CADA_MS);
    assert.equal(refrescoCaso(undefined), CADA_MS);
  });
});
