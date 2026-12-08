import assert from "node:assert/strict";
import { test } from "vitest";
import { CONFIG } from "../src/config";
import type { Unidad } from "../src/contrato";
import { unidadesVigentes } from "../src/mundo/vigencia";

const ahora = Date.parse("2026-12-08T20:00:00Z");
const plazo = CONFIG.replay.unidades_vigentes_min * 60_000;
const unidad = (id: string, extra: Partial<Unidad>) => ({ id, estado: "ocupada", ...extra }) as Unidad;

test("las unidades del replay salen de la lista cuando dejan de actualizarse", () => {
  const unidades = [
    unidad("lc-b03", { simulada: true }), // quedó guardada de un replay anterior
    unidad("lc-m12", { simulada: true }),
    unidad("vi-m04", { simulada: true }),
    unidad("lc-r1", { simulada: true, mundo_vivo: true }),
    unidad("gps-real", { simulada: false }),
  ];
  const recibidas = { "lc-m12": ahora - 1000, "vi-m04": ahora - plazo };
  assert.deepEqual(
    unidadesVigentes(unidades, recibidas, ahora).map((u) => u.id),
    ["lc-m12", "lc-r1", "gps-real"],
  );
});
