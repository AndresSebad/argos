// Persecución acelerada de la demo (CONFIG.criminal.ritmo): el auto y las patrullas despachadas
// se aceleran igual, así que el orden de llegada del plan se mantiene.
import { afterEach, describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import { velocidadDe } from "../src/criminal/criminal";

const c = CONFIG.criminal as { ritmo: number };
afterEach(() => {
  c.ritmo = 1;
});

describe("ritmo de la persecución", () => {
  it("la demo corre a ritmo 3: el auto va 3 veces más rápido", () => {
    c.ritmo = 3;
    expect(velocidadDe({}, { velocidad_auto_kmh: 36 } as never)).toBe(108);
    c.ritmo = 1;
    expect(velocidadDe({}, { velocidad_auto_kmh: 36 } as never)).toBe(36);
  });
});
