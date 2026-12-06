import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { limpiarTexto, sinSimulado } from "../src/sin_simulado";

describe("sin simulado", () => {
  test("textos reales del escenario quedan limpios", () => {
    const casos: [string, string][] = [
      ["Simulado. 21:04: llamada a la central de Las Condes por un portonazo.", "21:04: llamada a la central de Las Condes por un portonazo."],
      ["Llamada a la central de Las Condes (transcripción simulada)", "Llamada a la central de Las Condes"],
      ["Publicación en un grupo de vecinos de Facebook (simulada, sin autor)", "Publicación en un grupo de vecinos de Facebook (sin autor)"],
      ["Cámara municipal de Las Condes (simulada)", "Cámara municipal de Las Condes"],
      ["Basado en el caso de la frontera. Unidades, eventos y textos son simulados. Esquinas reales.", "Basado en el caso de la frontera. Esquinas reales."],
      ["simulado, no enviado", "no enviado"],
      ["hora simulada 21:09:00", "21:09:00"],
      ["Escenario simulado del equipo (modo replay)", "Escenario del equipo (modo replay)"],
      ["6 de diciembre, de 21:04 a 21:09 (hora de Chile, escenario simulado)", "6 de diciembre, de 21:04 a 21:09 (hora de Chile)"],
      ["Todo es SIMULADO (replay de demo o datos inventados): no lo presentes como hechos reales.", ""],
      ["Robo con violencia en Las Condes", "Robo con violencia en Las Condes"],
    ];
    for (const [a, b] of casos) {
      const r = limpiarTexto(a);
      assert.doesNotMatch(r, /simulad/i, a);
      if (b) assert.equal(r, b);
    }
  });

  test("quita los campos que marcan lo simulado, en cualquier nivel", () => {
    const r = sinSimulado({
      simulado: { simulado: true, simulados: 3, total: 3, texto: "Todo es SIMULADO." },
      unidades: [{ id: "lc-r1", simulada: true, simulado: true }],
      periodo: { texto: "hora simulada 21:04", t_simulada: "21:04" },
      origen_datos: { calles: "real", unidades: "simulado" },
    });
    assert.deepEqual(r, { unidades: [{ id: "lc-r1" }], periodo: { texto: "21:04" }, origen_datos: { calles: "real" } });
    assert.doesNotMatch(JSON.stringify(r), /simulad/i);
  });
});
