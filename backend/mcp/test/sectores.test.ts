import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { calcularDaño } from "../src/prevencion";
import { pesos, repartir, unidadesDe, UNIDADES_VECINALES } from "../src/sectores";

const LAS_CONDES = 13114;
const VITACURA = 13132;

// Carabineros, Las Condes, semanas 47 y 48 de 2026 (ids 206 y 207): los casos del pitch.
const FILAS = [
  { semana_id: 206, delito: "HURTOS", casos: 58 },
  { semana_id: 207, delito: "HURTOS", casos: 34 },
  { semana_id: 206, delito: "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR", casos: 12 },
  { semana_id: 207, delito: "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR", casos: 21 },
  { semana_id: 206, delito: "ROBOS CON VIOLENCIA E INTIMIDACIÓN", casos: 3 },
  { semana_id: 207, delito: "ROBOS CON VIOLENCIA E INTIMIDACIÓN", casos: 1 },
];

describe("unidades vecinales (datos INE)", () => {
  test("Las Condes tiene sus 25 UV y Vitacura sus 13", () => {
    assert.equal(unidadesDe(LAS_CONDES).length, 25);
    assert.equal(unidadesDe(VITACURA).length, 13);
  });

  test("la población suma la del Censo 2017 (Las Condes 292.781)", () => {
    assert.equal(unidadesDe(LAS_CONDES).reduce((s, u) => s + u.personas, 0), 292_781);
  });

  test("cada centro cae dentro del polígono de su UV en ui/geo", () => {
    const geo = JSON.parse(readFileSync(join(process.cwd(), "ui/geo/unidades-vecinales.json"), "utf8")) as {
      features: { id: string; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[];
    };
    const dentro = ([x, y]: number[], anillo: number[][]) => {
      let d = false;
      for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
        const [xi, yi] = anillo[i];
        const [xj, yj] = anillo[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
      }
      return d;
    };
    for (const u of UNIDADES_VECINALES) {
      const f = geo.features.find((g) => g.id === u.id);
      assert.ok(f, u.id);
      const polis = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][];
      // El centroide de una UV muy cóncava puede caer fuera; basta que esté en su bbox.
      const todos = polis.flat(2);
      const xs = todos.map((p) => p[0]);
      const ys = todos.map((p) => p[1]);
      const enBbox = u.centro[0] >= Math.min(...xs) && u.centro[0] <= Math.max(...xs) && u.centro[1] >= Math.min(...ys) && u.centro[1] <= Math.max(...ys);
      assert.ok(enBbox || polis.some((p) => dentro(u.centro, p[0])), u.id);
    }
  });
});

describe("reparto de los casos de Carabineros entre unidades vecinales", () => {
  const uvs = unidadesDe(LAS_CONDES);

  test("los pesos de cada delito suman 1", () => {
    for (const d of ["HURTOS", "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR", "DAÑOS"]) {
      assert.ok(Math.abs(pesos(uvs, d).reduce((s, w) => s + w, 0) - 1) < 1e-9, d);
    }
  });

  test("los totales por delito y semana son exactamente los de Carabineros", () => {
    const porUV = repartir(FILAS, uvs);
    for (const f of FILAS) {
      const suma = porUV.flat().filter((x) => x.semana_id === f.semana_id && x.delito === f.delito).reduce((s, x) => s + x.casos, 0);
      assert.ok(Math.abs(suma - f.casos) < 1e-9, `${f.delito} ${f.semana_id}`);
    }
  });

  test("el daño de la comuna se conserva al dividirla", () => {
    const comuna = calcularDaño(FILAS, 207).daño;
    const suma = repartir(FILAS, uvs).reduce((s, filas) => s + calcularDaño(filas, 207).daño, 0);
    assert.ok(Math.abs(comuna - suma) < 1e-6);
  });

  test("los hurtos se cargan a las UV con más comercio y la VIF a las con más hogares", () => {
    const hurtos = pesos(uvs, "HURTOS");
    const vif = pesos(uvs, "DELITOS EN CONTEXTO DE VIOLENCIA INTRAFAMILIAR");
    const masComercio = uvs.reduce((m, u, i) => (u.comercio > uvs[m].comercio ? i : m), 0);
    const masHogares = uvs.reduce((m, u, i) => (u.hogares > uvs[m].hogares ? i : m), 0);
    assert.equal(hurtos.indexOf(Math.max(...hurtos)), masComercio);
    assert.equal(vif.indexOf(Math.max(...vif)), masHogares);
  });
});
