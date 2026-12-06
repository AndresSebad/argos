// Refresco adaptativo: con una propuesta pendiente (ventana de veto de D32) se lee cada 1 s; con un
// caso en curso, cada 2 s (las patrullas se deslizan entre lecturas); sin nada, cada 5 s.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CADA_MS, CADA_MS_EN_CURSO, CADA_MS_PENDIENTES, refrescoCaso, refrescoTablero } from "./refresco.ts";
import type { Tablero, VistaCaso } from "./tipos.ts";

describe("refresco", () => {
  const tablero = (pendientes: number, resultado: string | null = null) =>
    ({ incidentes: [{ pendientes: Array.from({ length: pendientes }, () => ({})), resultado }] }) as unknown as Tablero;

  it("el tablero se lee cada 1 s con pendientes, cada 2 s con un caso en curso y cada 5 s sin nada", () => {
    assert.equal(refrescoTablero(tablero(1)), CADA_MS_PENDIENTES);
    assert.equal(refrescoTablero(tablero(0)), CADA_MS_EN_CURSO);
    assert.equal(refrescoTablero(tablero(0, "atrapado")), CADA_MS);
    assert.equal(refrescoTablero({ incidentes: [] } as unknown as Tablero), CADA_MS);
    assert.equal(refrescoTablero(undefined), CADA_MS);
  });

  it("el caso se lee cada 1 s con una pendiente, cada 2 s abierto y cada 5 s cerrado", () => {
    const caso = (estado: string, abierto = true, resultado: string | null = null) =>
      ({ propuestas: [{ estado }], incidente: { estado: abierto ? "abierto" : "cerrado" }, resultado }) as unknown as VistaCaso;
    assert.equal(refrescoCaso(caso("pendiente")), CADA_MS_PENDIENTES);
    assert.equal(refrescoCaso(caso("confirmada")), CADA_MS_EN_CURSO);
    assert.equal(refrescoCaso(caso("confirmada", true, "atrapado")), CADA_MS);
    assert.equal(refrescoCaso(caso("confirmada", false)), CADA_MS);
    assert.equal(refrescoCaso(undefined), CADA_MS);
  });
});
