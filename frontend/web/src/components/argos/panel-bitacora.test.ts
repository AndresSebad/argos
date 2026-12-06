import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { LineaPensamiento, VistaCaso } from "../../argos/tipos.ts";
import { seccionesPensamiento } from "./panel-bitacora.ts";

const caso: VistaCaso = JSON.parse(readFileSync(new URL("../../../fixtures/argos/caso-general.json", import.meta.url), "utf8"));
const hora = "2026-12-06T13:00:00.000Z";

function evento(id: string, actor: LineaPensamiento["actor"], texto: string, rol?: string): LineaPensamiento {
  return { id, actor, texto, rol, hora, central: null, fuente: "Prueba" };
}

test("muestra los hallazgos una vez y conserva los cambios con su hora en la bitácora", () => {
  const { hallazgos, bitacora } = seccionesPensamiento({ ...caso, pensamiento: [
    evento("a", "especialista", "El auto va en dirección oriente.", "huida"),
    evento("b", "especialista", "el auto va en dirección oriente", "huida"),
    evento("c", "especialista", "cb-r1 llegó al lugar.", "mundo"),
    evento("d", "argos", "Pone a pensar a: Huida."),
    evento("e", "supervisor", "Propone que lc-r2 observe · sale sola en 15 s si Las Condes no la frena."),
  ] });
  assert.deepEqual(hallazgos.map((l) => l.id), ["a"]);
  assert.deepEqual(bitacora.map((l) => [l.texto, l.hora]), [
    ["CAR 1 llegó al lugar.", hora],
    ["Propone que LCO 2 observe.", hora],
  ]);
});

test("un caso anterior conserva en la bitácora la hora de las señales", () => {
  const { hallazgos, bitacora } = seccionesPensamiento({ ...caso, pensamiento: undefined });
  assert.deepEqual(hallazgos, []);
  assert.ok(bitacora.some((l) => l.fuente === "Llamada a la central" && l.hora === caso.senales[0].hora));
});
