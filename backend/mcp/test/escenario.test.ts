import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ESCENARIO, EVENTOS, LUGARES, UNIDADES, CENTRALES, CORREDORES, LLAMADA } from "../src/escenario";
import { estadoReplay, HORAS_REPLAY } from "../src/replay";
import { validarEscenario } from "../src/escenarios/esquema";

// El JSON es la única fuente del escenario. Este test comprueba que el dato sigue siendo
// el mismo que tenía el código antes de pasar a JSON (#15).
const JSON_RAW = JSON.parse(readFileSync(join(process.cwd(), "../shared/escenarios/las-condes-vitacura.json"), "utf8"));

describe("escenario (JSON)", () => {
  test("el JSON valida con zod", () => {
    const escenario = validarEscenario(JSON_RAW);
    assert.equal(escenario.id, "las-condes-vitacura");
    assert.equal(escenario.demo, true);
  });

  test("falla si el JSON está mal", () => {
    const mal = { ...JSON_RAW, unidades: [] };
    assert.throws(() => validarEscenario(mal), /Escenario no válido/);
  });

  test("trae los 6 lugares, 1 corredor, 3 eventos y 7 unidades", () => {
    assert.equal(LUGARES.length, 6);
    assert.equal(CORREDORES.length, 1);
    assert.equal(EVENTOS.length, 3);
    assert.equal(UNIDADES.length, 7);
    assert.equal(CENTRALES.length, 3);
  });

  test("cada unidad tiene una ronda con al menos 2 puntos", () => {
    for (const u of UNIDADES) {
      assert.ok(u.ronda.length >= 2, `${u.id} sin ronda`);
    }
  });

  test("los eventos caen en lugares conocidos", () => {
    const ids = new Set(LUGARES.map((l) => l.id));
    for (const e of EVENTOS) if (e.lugar) assert.ok(ids.has(e.lugar), e.lugar);
  });

  test("la llamada trae segmentos con hora (para el ReplayRunner)", () => {
    assert.ok(LLAMADA, "falta la transcripción de la llamada");
    assert.ok(LLAMADA!.segmentos.length >= 3);
    for (const s of LLAMADA!.segmentos) assert.ok(s.texto.length > 0);
  });

  test("las comunas del escenario son las de D23 involucradas", () => {
    assert.deepEqual([...ESCENARIO.comunas], [13114, 13132]);
  });
});

describe("estadoReplay (misma salida que antes del cambio)", () => {
  test("HORAS_REPLAY son las tres horas del caso", () => {
    assert.deepEqual(HORAS_REPLAY, ["21:04", "21:07", "21:09"]);
  });

  test("a las 21:07 hay 2 eventos y el siguiente es 21:09", () => {
    const e = estadoReplay("21:07");
    assert.equal(e.escenario.hora, "21:07");
    assert.equal(e.escenario.siguiente, "21:09");
    assert.equal(e.incidentes.length, 2);
    assert.equal(e.escenario.unidades.length, 7);
    assert.equal(e.modo, "replay");
  });

  test("a las 21:04 solo hay la llamada", () => {
    const e = estadoReplay("21:04");
    assert.equal(e.incidentes.length, 1);
    assert.equal(e.escenario.siguiente, "21:07");
  });

  test("sin hora se toman todos los eventos", () => {
    const e = estadoReplay();
    assert.equal(e.incidentes.length, 3);
    assert.equal(e.escenario.siguiente, null);
  });
});
