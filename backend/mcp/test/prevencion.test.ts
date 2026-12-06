import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { GRAVEDAD, calcularDaño, planDe, recencia } from "../src/prevencion";

const DELITOS_21 = [
  "VIOLACIONES Y DELITOS SEXUALES",
  "ROBOS POR SORPRESA",
  "ROBOS EN LUGARES HABITADOS Y NO HABITADOS",
  "ROBOS DE VEHÍCULOS Y SUS ACCESORIOS",
  "ROBOS CON VIOLENCIA E INTIMIDACIÓN",
  "RECEPTACIÓN",
  "OTROS ROBOS CON FUERZA EN LAS COSAS",
  "LEY DE DROGAS",
  "LEY DE CONTROL DE ARMAS",
  "LESIONES MENOS GRAVES",
  "LESIONES LEVES",
  "LESIONES GRAVES",
  "INCIVILIDADES",
  "HURTOS",
  "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR",
  "DAÑOS",
  "CONSUMO DE ALCOHOL Y DE DROGAS EN LA VÍA PÚBLICA",
  "AMENAZAS Y RIÑAS",
  "AMENAZAS CON ARMAS",
  "OTROS DESÓRDENES PÚBLICOS",
  "HOMICIDIOS Y FEMICIDIOS",
];

describe("gravedad", () => {
  test("las 21 categorías están mapeadas", () => {
    for (const d of DELITOS_21) {
      assert.ok(GRAVEDAD[d] > 0, d);
    }
    assert.equal(Object.keys(GRAVEDAD).length, 21);
  });

  test("los niveles son 10/6/3/1", () => {
    assert.deepEqual(new Set(Object.values(GRAVEDAD)), new Set([10, 6, 3, 1]));
  });
});

describe("recencia", () => {
  test("media vida 2 semanas", () => {
    assert.ok(Math.abs(recencia(0) - 1) < 1e-9);
    assert.ok(Math.abs(recencia(2) - 0.5) < 1e-9);
    assert.ok(Math.abs(recencia(4) - 0.25) < 1e-9);
  });
});

describe("calcularDaño", () => {
  test("pondera casos por gravedad y recencia", () => {
    const filas = [
      { semana_id: 47, delito: "HURTOS", casos: 10 },
      { semana_id: 48, delito: "HURTOS", casos: 10 },
      { semana_id: 48, delito: "HOMICIDIOS Y FEMICIDIOS", casos: 1 },
    ];
    const { casos, daño, por_delito } = calcularDaño(filas, 48);
    assert.equal(casos, 21);
    // semana 47: 10 × 3 × recencia(1) ≈ 21.2 · semana 48: 10 × 3 + 1 × 10 = 40
    assert.ok(Math.abs(daño - (30 * recencia(1) + 40)) < 0.1);
    // el delito con más puntos va primero
    assert.equal(por_delito[0].delito, "HURTOS");
    assert.ok(por_delito.map((f) => f.delito).includes("HOMICIDIOS Y FEMICIDIOS"));
  });

  test("categoría desconocida cae a 1", () => {
    const { daño } = calcularDaño([{ semana_id: 48, delito: "INVENTADO", casos: 5 }], 48);
    assert.ok(Math.abs(daño - 5) < 1e-9);
  });
});

describe("planDe", () => {
  test("reparte proporcionalmente al daño esperado", () => {
    const daños = [
      { comuna_id: 1, comuna: "A", region: "R", semanas: 2, casos: 100, daño: 300, por_delito: [] },
      { comuna_id: 2, comuna: "B", region: "R", semanas: 2, casos: 200, daño: 100, por_delito: [] },
    ];
    const plan = planDe(daños, 120);
    assert.equal(plan[0].reparto_actual, 40); // 120 × 100/300
    assert.equal(plan[1].reparto_actual, 80); // 120 × 200/300
    assert.equal(plan[0].nuestro_plan, 90); // 120 × 300/400
    assert.equal(plan[1].nuestro_plan, 30); // 120 × 100/400
    // reparto actual cubre poco de la asignación ideal de A; el nuestro cubre todo
    assert.ok(Math.abs(plan[0].cobertura_actual - 40 / 90) < 1e-9);
    assert.equal(plan[0].cobertura_nuestro, 1);
    // suma de personas = 120
    assert.equal(plan[0].reparto_actual + plan[1].reparto_actual, 120);
    assert.equal(plan[0].nuestro_plan + plan[1].nuestro_plan, 120);
  });

  test("sin daño ni casos no divide por cero", () => {
    const plan = planDe(
      [{ comuna_id: 1, comuna: "A", region: "R", semanas: 0, casos: 0, daño: 0, por_delito: [] }],
      120,
    );
    assert.equal(plan[0].reparto_actual, 0);
    assert.equal(plan[0].nuestro_plan, 0);
    assert.equal(plan[0].cobertura_actual, 0);
  });
});
