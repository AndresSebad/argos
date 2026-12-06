import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { TIPOS_RECURSO, unidadesPorTurno } from "../src/recursos";

describe("tipos de recurso", () => {
  test("los 5 tipos tienen crew y cobertura", () => {
    for (const tipo of ["camioneta", "motocicleta", "bicicleta", "trimoto", "patrulla"] as const) {
      assert.ok(TIPOS_RECURSO[tipo].crew > 0, tipo);
      assert.ok(TIPOS_RECURSO[tipo].cobertura);
    }
  });

  test("camioneta y patrulla tienen crew 2; el resto crew 1", () => {
    assert.equal(TIPOS_RECURSO.camioneta.crew, 2);
    assert.equal(TIPOS_RECURSO.patrulla.crew, 2);
    assert.equal(TIPOS_RECURSO.motocicleta.crew, 1);
    assert.equal(TIPOS_RECURSO.bicicleta.crew, 1);
    assert.equal(TIPOS_RECURSO.trimoto.crew, 1);
  });

  test("seguridad ciudadana cubre solo la comuna; carabineros la región", () => {
    assert.equal(TIPOS_RECURSO.camioneta.cobertura, "comuna");
    assert.equal(TIPOS_RECURSO.patrulla.cobertura, "region");
  });
});

describe("unidadesPorTurno", () => {
  test("solo unidades completas; las personas que sobran se informan", () => {
    assert.deepEqual(unidadesPorTurno(120, "camioneta"), { unidades: 60, sobran: 0 });
    assert.deepEqual(unidadesPorTurno(121, "camioneta"), { unidades: 60, sobran: 1 });
    assert.deepEqual(unidadesPorTurno(120, "motocicleta"), { unidades: 120, sobran: 0 });
    assert.deepEqual(unidadesPorTurno(0, "camioneta"), { unidades: 0, sobran: 0 });
  });
});
