// Casos cerrados como término aparte del plan de despliegue (#31, T17). Sin red ni D1.

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  aplicarCasosCerrados,
  cambiosDelPlan,
  leerCasosCerrados,
  puntosCaso,
  zonaDelCaso,
  type CasoCerrado,
  type UbicacionZona,
} from "../src/cerrados";
import { planDe, type Zona } from "../src/prevencion";

const AHORA = new Date("2026-12-06T23:00:00Z");

function caso(extra: Partial<CasoCerrado> = {}): CasoCerrado {
  return {
    id: "hec_inc_demo",
    tipo: "portonazo",
    gravedad: 5,
    comuna: "13114",
    lat: -33.4,
    lon: -70.55,
    ocurrio_en: "2026-12-06T21:04:00Z",
    simulada: true,
    ...extra,
  };
}

// Ocho sectores de Las Condes con daño decreciente: S1 es el de más daño, S8 el de menos.
const SECTORES: (Zona & { centro: [number, number] })[] = Array.from({ length: 8 }, (_, i) => ({
  id: `13114-00${i + 1}`,
  nombre: `S${i + 1}`,
  casos: 100 - i * 10,
  daño: 400 - i * 40,
  centro: [-70.6 + i * 0.01, -33.41] as [number, number],
}));
const UBICACIONES: UbicacionZona[] = SECTORES.map((s) => ({ comuna: "13114", centro: s.centro }));

describe("zonaDelCaso", () => {
  test("a nivel comuna, la zona de su comuna", () => {
    const ub = [{ comuna: "13114" }, { comuna: "13132" }];
    assert.equal(zonaDelCaso(caso({ comuna: "13132" }), ub), 1);
    assert.equal(zonaDelCaso(caso({ comuna: "13101" }), ub), null);
  });

  test("en unidades vecinales, la de centro más cercano", () => {
    // El punto está sobre el centro de S7.
    assert.equal(zonaDelCaso(caso({ lon: SECTORES[6].centro[0], lat: SECTORES[6].centro[1] }), UBICACIONES), 6);
  });

  test("sin punto no se ubica entre varias zonas", () => {
    assert.equal(zonaDelCaso(caso({ lat: null, lon: null }), UBICACIONES), null);
  });
});

describe("puntosCaso", () => {
  test("gravedad 5 vale 10 puntos D11; pierde la mitad en 2 semanas; el peso multiplica", () => {
    assert.equal(puntosCaso(caso(), new Date("2026-12-06T21:04:00Z"), 1), 10);
    assert.ok(Math.abs(puntosCaso(caso(), new Date("2026-12-20T21:04:00Z"), 1) - 5) < 1e-9);
    assert.equal(puntosCaso(caso(), new Date("2026-12-06T21:04:00Z"), 3), 30);
    assert.equal(puntosCaso(caso({ gravedad: null }), new Date("2026-12-06T21:04:00Z"), 1), 3);
  });
});

describe("aplicarCasosCerrados", () => {
  test("las cifras de Carabineros no cambian: el caso va en un término aparte", () => {
    const { zonas } = aplicarCasosCerrados(SECTORES, UBICACIONES, [caso({ lon: SECTORES[6].centro[0], lat: SECTORES[6].centro[1] })], {
      peso: 1,
      ahora: AHORA,
    });
    zonas.forEach((z, i) => {
      assert.equal(z.casos, SECTORES[i].casos);
      assert.equal(z.daño_carabineros, SECTORES[i].daño);
      assert.equal(z.daño, z.daño_carabineros + z.daño_casos_cerrados);
    });
    assert.ok(zonas[6].daño_casos_cerrados > 0);
    assert.equal(zonas[6].casos_cerrados[0].tipo, "portonazo");
    assert.ok(zonas.filter((_, i) => i !== 6).every((z) => z.daño_casos_cerrados === 0));
  });

  test("los casos que no caen en ninguna zona se informan", () => {
    const { sin_zona } = aplicarCasosCerrados(SECTORES, UBICACIONES, [caso({ comuna: "13101" })], { peso: 1, ahora: AHORA });
    assert.deepEqual(sin_zona, ["hec_inc_demo"]);
  });
});

describe("cambiosDelPlan", () => {
  test("después de cerrar, el plan cambia en el sector del caso y explica por qué", () => {
    const enS7 = caso({ lon: SECTORES[6].centro[0], lat: SECTORES[6].centro[1] });
    const antes = planDe(SECTORES, 40);
    // Peso alto para que un solo caso mueva el sector: el peso es configurable (peso_casos_cerrados).
    const { zonas } = aplicarCasosCerrados(SECTORES, UBICACIONES, [enS7], { peso: 15, ahora: AHORA });
    const ahora = planDe(zonas, 40);
    const cambios = cambiosDelPlan(antes, ahora);

    const s7 = cambios.find((c) => c.id === "13114-007");
    assert.ok(s7, "S7 debe aparecer en los cambios");
    assert.equal(s7.puesto_antes, 7);
    assert.ok(s7.puesto_ahora < 7, `S7 sube de puesto (quedó en ${s7.puesto_ahora})`);
    assert.ok(s7.personas_ahora > s7.personas_antes);
    assert.match(s7.motivo, /S7: sube del puesto 7 al \d/);
    assert.match(s7.motivo, /por un caso cerrado \(portonazo, gravedad 5\)/);
    // Las demás que cambian lo dicen sin inventar casos.
    for (const c of cambios.filter((c) => c.id !== "13114-007")) {
      assert.match(c.motivo, /porque otras zonas subieron por casos cerrados/);
    }
  });

  test("sin casos cerrados, nada cambia", () => {
    const antes = planDe(SECTORES, 40);
    const { zonas } = aplicarCasosCerrados(SECTORES, UBICACIONES, [], { peso: 1, ahora: AHORA });
    assert.deepEqual(cambiosDelPlan(antes, planDe(zonas, 40)), []);
  });

  test("en plan_recursos habla de unidades", () => {
    const enS7 = caso({ lon: SECTORES[6].centro[0], lat: SECTORES[6].centro[1] });
    const antes = planDe(SECTORES, 40);
    const { zonas } = aplicarCasosCerrados(SECTORES, UBICACIONES, [enS7], { peso: 15, ahora: AHORA });
    const s7 = cambiosDelPlan(antes, planDe(zonas, 40), "unidades").find((c) => c.id === "13114-007")!;
    assert.match(s7.motivo, /unidades/);
  });
});

describe("leerCasosCerrados", () => {
  test("sin la tabla (nadie cerró un caso) devuelve una lista vacía", async () => {
    const db = {
      prepare: () => ({
        bind: () => ({
          all: async () => {
            throw new Error("D1_ERROR: no such table: hechos_cerrados: SQLITE_ERROR");
          },
        }),
      }),
    } as unknown as D1Database;
    assert.deepEqual(await leerCasosCerrados(db, ["13114"]), []);
  });

  test("convierte simulada a booleano y la comuna a texto", async () => {
    const db = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: [{ ...caso(), comuna: 13114, simulada: 1 }] }),
        }),
      }),
    } as unknown as D1Database;
    const [c] = await leerCasosCerrados(db, ["13114"]);
    assert.equal(c.simulada, true);
    assert.equal(c.comuna, "13114");
  });
});
