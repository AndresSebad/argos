import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  GRAVEDAD,
  PARAMETROS_TIEMPO,
  calcularDaño,
  cobertura,
  minutosEntre,
  optimizar,
  planDe,
  recencia,
  repartoProporcional,
  zonasDeSectores,
} from "../src/prevencion";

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

describe("repartoProporcional", () => {
  test("la suma es exacta aunque el redondeo no calce", () => {
    const r = repartoProporcional([1, 1, 1], 100);
    assert.equal(r.reduce((a, b) => a + b, 0), 100);
    assert.deepEqual([...r].sort(), [33, 33, 34]);
  });

  test("sin pesos no reparte", () => {
    assert.deepEqual(repartoProporcional([0, 0], 10), [0, 0]);
  });
});

describe("optimizar", () => {
  test("usa a todas las personas", () => {
    const p = optimizar([300, 100, 10], 120, 40);
    assert.equal(p.reduce((a, b) => a + b, 0), 120);
  });

  test("más daño recibe más gente; en el óptimo la diferencia es escala × ln(daño_a / daño_b)", () => {
    const [a, b] = optimizar([300, 100], 120, 60);
    assert.ok(a > b);
    assert.ok(Math.abs(a - b - 60 * Math.log(3)) <= 1); // ≈ 66 → 93 / 27
  });

  test("una zona sin daño no recibe a nadie", () => {
    assert.deepEqual(optimizar([100, 0], 10, 5), [10, 0]);
  });

  test("no es peor que el reparto por casos", () => {
    const daños = [520, 200, 150, 90];
    const casos = [42, 120, 160, 210];
    const e = 30;
    const cubierto = (p: number[]) => daños.reduce((s, d, i) => s + d * cobertura(p[i], e), 0);
    assert.ok(cubierto(optimizar(daños, 120, e)) >= cubierto(repartoProporcional(casos, 120)));
  });
});

describe("planDe", () => {
  const zonas = [
    { id: "a", nombre: "A", casos: 40, daño: 520 },
    { id: "b", nombre: "B", casos: 200, daño: 260 },
  ];

  test("el reparto actual sigue a los casos y nuestro plan al daño", () => {
    const plan = planDe(zonas, 120);
    assert.equal(plan.zonas[0].reparto_actual, 20); // 120 × 40/240
    assert.equal(plan.zonas[1].reparto_actual, 100);
    assert.ok(plan.zonas[0].nuestro_plan > plan.zonas[1].nuestro_plan);
    assert.equal(plan.zonas[0].nuestro_plan + plan.zonas[1].nuestro_plan, 120);
  });

  test("la cobertura no es 100 % por definición y nuestro plan cubre más", () => {
    const plan = planDe(zonas, 120);
    assert.ok(plan.cobertura_nuestro < 1);
    assert.ok(plan.cobertura_nuestro > plan.cobertura_actual);
  });

  test("escala default = personas / zonas", () => {
    assert.equal(planDe(zonas, 120).escala, 60);
  });

  test("sin daño ni casos no divide por cero", () => {
    const plan = planDe([{ id: "a", nombre: "A", casos: 0, daño: 0 }], 120);
    assert.equal(plan.zonas[0].reparto_actual, 0);
    assert.equal(plan.cobertura_actual, 0);
    assert.equal(plan.cobertura_nuestro, 0);
  });
});

describe("zonasDeSectores", () => {
  test("daño = casos × gravedad, sin recencia", () => {
    const [s] = zonasDeSectores([
      {
        nombre: "Cuadrante 3",
        delitos: [
          { delito: "HURTOS", casos: 10 },
          { delito: "ROBOS CON VIOLENCIA E INTIMIDACIÓN", casos: 2 },
        ],
      },
    ]);
    assert.equal(s.casos, 12);
    assert.equal(s.daño, 10 * 3 + 2 * 6);
    assert.equal(s.por_delito[0].delito, "HURTOS");
  });
});

describe("cobertura a tiempo (D6, D12)", () => {
  // Tres zonas en línea, a ~6 km una de otra: cada una queda a más de 10 min de las demás.
  const lejos = [
    { id: "a", nombre: "A", casos: 100, daño: 300, centro: [-70.6, -33.4] },
    { id: "b", nombre: "B", casos: 1, daño: 1, centro: [-70.535, -33.4] },
    { id: "c", nombre: "C", casos: 0, daño: 0, centro: [-70.47, -33.4] },
  ];

  test("minutosEntre: despacho más el camino estimado", () => {
    assert.equal(minutosEntre([-70.6, -33.4], [-70.6, -33.4]), PARAMETROS_TIEMPO.despacho_min);
    const m = minutosEntre([-70.6, -33.4], [-70.535, -33.4]);
    assert.ok(m > 13 && m < 18, String(m));
  });

  test("el piso no deja zonas peladas: una unidad en cada zona lejana, aunque tenga poco daño", () => {
    const plan = planDe(lejos, 10);
    assert.deepEqual(plan.zonas.map((z) => z.nuestro_plan >= 1), [true, true, true]);
    assert.equal(plan.zonas.reduce((s, z) => s + z.nuestro_plan, 0), 10);
    assert.equal(plan.a_tiempo?.sin_cobertura_nuestro.length, 0);
    assert.equal(plan.a_tiempo?.cobertura_nuestro, 1);
  });

  test("si las unidades no alcanzan, dice qué zonas quedan sin cobertura y a cuántos minutos", () => {
    const plan = planDe(lejos, 1);
    assert.equal(plan.zonas[0].nuestro_plan, 1);
    assert.deepEqual(plan.a_tiempo?.sin_cobertura_nuestro.map((z) => z.id), ["b", "c"]);
    assert.ok((plan.a_tiempo?.sin_cobertura_nuestro[0].minutos ?? 0) > 10);
  });

  test("zonas cercanas: una unidad cubre a las vecinas y el resto va por daño", () => {
    const cerca = lejos.map((z, i) => ({ ...z, centro: [-70.6 + i * 0.01, -33.4] }));
    const plan = planDe(cerca, 10);
    assert.equal(plan.zonas[2].nuestro_plan, 0);
    assert.equal(plan.a_tiempo?.cobertura_nuestro, 1);
  });

  test("sin centros (comunas o sectores entregados), no hay a_tiempo y el plan es el de antes", () => {
    const sinCentro = lejos.map(({ centro: _c, ...z }) => z);
    assert.equal(planDe(sinCentro, 10).a_tiempo, undefined);
  });
});
