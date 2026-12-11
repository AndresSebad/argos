import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { cardinal, confianzaPosicion, hitosDelCaso, idObjetivo, rumbo, rumboDelRecorrido } from "./hitos.ts";
import type { VistaCaso } from "./tipos.ts";

const base = JSON.parse(readFileSync(new URL("../../fixtures/argos/caso-municipal-13114.json", import.meta.url), "utf8")) as VistaCaso;
const t = (s: number) => new Date(Date.parse("2026-12-11T12:00:00.000Z") + s * 1000).toISOString();

describe("hitos del caso", () => {
  test("en orden: llamada, despacho, a la vista, cámara (una vez), cruce, intento y cierre", () => {
    const s0 = base.senales[0];
    const caso = {
      ...base,
      incidente: { ...base.incidente, abierto_en: t(0) },
      decisiones: [
        { ...base.decisiones[0], resultado: "confirmada", hora: t(9) },
        { ...base.decisiones[0], resultado: "frenada", hora: t(4) },
      ],
      senales: [
        { ...s0, id: "a", fuente: "llamada", hora: t(0) },
        { ...s0, id: "b", fuente: "terreno", hora: t(15) },
        { ...s0, id: "c", fuente: "camara", hora: t(40) },
        { ...s0, id: "d", fuente: "camara", hora: t(42) },
      ],
      pensamiento: [
        { id: "p", hora: t(30), actor: "argos", central: null, texto: "El caso cruza de Vitacura a Providencia.", fuente: "" },
        { id: "q", hora: t(38), actor: "argos", central: null, texto: "El caso cruza de Vitacura a Providencia.", fuente: "" },
      ],
      intentos: [{ unidad: "pr-r8", central: "municipal-13123", resultado: "esquivo", probabilidad: 0.25, punto: [-70.6, -33.4], entorno: "calle", encajonado: false, en_el_punto: 1, hora: t(60) }],
      final: { resultado: "atrapado", hora: t(86), unidad: "pr-r36" },
    } as unknown as VistaCaso;
    assert.deepEqual(
      hitosDelCaso(caso).map((h) => [h.tipo, h.s, h.texto]),
      [
        ["llamada", 0, "Llamada"],
        ["despacho", 9, "Despacho"],
        ["vista", 15, "A la vista"],
        ["cruce", 30, "Cruza a Providencia"],
        ["camara", 40, "Cámara"],
        ["intento", 60, "Pasó sin detenerse"],
        ["atrapado", 86, "Atrapado"],
      ],
    );
  });

  test("rumbo, punto cardinal y rumbo del recorrido", () => {
    assert.equal(Math.round(rumbo([-70.6, -33.4], [-70.6, -33.5])!), 180);
    assert.equal(rumbo([-70.6, -33.4], [-70.6, -33.4]), null);
    assert.equal(cardinal(182), "S");
    assert.equal(cardinal(268), "O");
    assert.equal(cardinal(350), "N");
    assert.equal(Math.round(rumboDelRecorrido([[-70.6, -33.4], [-70.5, -33.4], [-70.5, -33.4]])!), 90);
    assert.equal(rumboDelRecorrido([[-70.6, -33.4]]), null);
  });

  test("confianza de la posición e id del objetivo", () => {
    assert.equal(confianzaPosicion(true, 300), "alta");
    assert.equal(confianzaPosicion(false, 20), "media");
    assert.equal(confianzaPosicion(false, 90), "baja");
    assert.equal(idObjetivo("inc_aal0ycptcr1b"), "OBJ-AAL0");
  });
});
