import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  TIPOS_RECURSO,
  unidadesPorTurno,
  asignarRecursos,
  asignarSector,
  sectoresSimulados,
} from "../src/recursos";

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
  test("redondea hacia arriba", () => {
    assert.equal(unidadesPorTurno(120, "camioneta"), 60);
    assert.equal(unidadesPorTurno(121, "camioneta"), 61);
    assert.equal(unidadesPorTurno(120, "motocicleta"), 120);
    assert.equal(unidadesPorTurno(0, "camioneta"), 0);
  });
});

describe("asignarRecursos", () => {
  test("asigna unidades por comuna según el plan", () => {
    const plan = [
      { comuna_id: 1, comuna: "A", region: "R", semanas: 2, casos: 100, daño: 300, por_delito: [], reparto_actual: 40, nuestro_plan: 90, cobertura_actual: 0.4, cobertura_nuestro: 1 },
      { comuna_id: 2, comuna: "B", region: "R", semanas: 2, casos: 200, daño: 100, por_delito: [], reparto_actual: 80, nuestro_plan: 30, cobertura_actual: 1, cobertura_nuestro: 1 },
    ];
    const asignaciones = asignarRecursos(plan, "camioneta", "seguridad-ciudadana");
    assert.equal(asignaciones[0].unidades, 45); // 90 / 2
    assert.equal(asignaciones[1].unidades, 15); // 30 / 2
    assert.equal(asignaciones[0].crew, 2);
    assert.equal(asignaciones[0].cobertura, "comuna");
  });
});

describe("asignarSector", () => {
  test("reparte personas entre sectores simulados", () => {
    const asignaciones = asignarSector(90, "camioneta");
    const suma = asignaciones.reduce((s, a) => s + a.personas, 0);
    assert.equal(suma, 90);
    const totalUnidades = asignaciones.reduce((s, a) => s + a.unidades, 0);
    assert.ok(totalUnidades >= 45); // 90 / 2 = 45
  });

  test("sectores simulados tienen pesos que suman 1", () => {
    const sectores = sectoresSimulados();
    const suma = sectores.reduce((s, sec) => s + sec.peso, 0);
    assert.ok(Math.abs(suma - 1) < 1e-9);
  });

  test("sin personas no divide por cero", () => {
    const asignaciones = asignarSector(0, "camioneta");
    assert.ok(asignaciones.every((a) => a.personas === 0 && a.unidades === 0));
  });
});
