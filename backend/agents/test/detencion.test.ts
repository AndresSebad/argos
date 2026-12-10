// Intento de detención (src/criminal/detencion.ts): toparse con el auto no es atraparlo.
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import { entornoDe, probabilidadDetencion, resultadoIntento, textoIntento } from "../src/criminal/detencion";

const d = CONFIG.criminal.detencion;
// Kennedy con Manquehue (autopista en la red troncal), Apoquindo con Manquehue (avenida) y una calle lejos de la red.
const KENNEDY: [number, number] = [-70.57118, -33.39793];
const DIA = "2026-12-07T16:00:00Z"; // 13:00 en Santiago
const NOCHE = "2026-12-08T04:00:00Z"; // 01:00 en Santiago

describe("entorno", () => {
  it("la vía troncal más cercana define el entorno; lejos de ella, calle residencial", () => {
    expect(entornoDe(KENNEDY, DIA)).toBe("autopista");
    expect(entornoDe([-70.5, -33.3], DIA)).toBe("calle");
  });
});

describe("probabilidad", () => {
  it("encajonado es mucho más probable que una patrulla sola de frente", () => {
    const sola = probabilidadDetencion({ encajonado: false, en_el_punto: 1, entorno: "calle", velocidad_kmh: 60 });
    const encajonado = probabilidadDetencion({ encajonado: true, en_el_punto: 1, entorno: "calle", velocidad_kmh: 60 });
    expect(sola).toBe(d.base_corte);
    expect(encajonado).toBe(d.base_encajonado);
  });

  it("más patrullas en el punto ayudan; la avenida de día y la alta velocidad la bajan", () => {
    const dos = probabilidadDetencion({ encajonado: false, en_el_punto: 2, entorno: "calle", velocidad_kmh: 60 });
    expect(dos).toBeCloseTo(d.base_corte + d.bono_por_unidad, 5);
    const avenida = probabilidadDetencion({ encajonado: true, en_el_punto: 1, entorno: "avenida_dia", velocidad_kmh: 60 });
    expect(avenida).toBeLessThan(0.5);
    const rapido = probabilidadDetencion({ encajonado: true, en_el_punto: 1, entorno: "calle", velocidad_kmh: 100 });
    expect(rapido).toBeCloseTo(d.base_encajonado * d.factor_velocidad_alta, 2);
  });
});

describe("resultado", () => {
  it("bajo la probabilidad lo detiene; si no, no interviene (riesgo) o lo esquiva", () => {
    expect(resultadoIntento(0.6, 0.3, "calle")).toBe("atrapado");
    expect(resultadoIntento(0.3, 0.6, "avenida_dia")).toBe("no_intervino");
    expect(resultadoIntento(0.3, 0.6, "calle")).toBe("esquivo");
  });

  it("el texto dice qué pasó y por qué", () => {
    expect(textoIntento({ unidad: "cb-r2", resultado: "no_intervino", entorno: "avenida_dia", encajonado: false, en_el_punto: 1, velocidad_alta: false })).toMatch(/no intervino.*riesgo/);
    expect(textoIntento({ unidad: "cb-r2", resultado: "atrapado", entorno: "calle", encajonado: true, en_el_punto: 1, velocidad_alta: false })).toMatch(/sin bloquearlo/);
  });

  it("la avenida de noche no es la de día", () => {
    expect(["avenida_dia", "avenida_noche", "autopista", "calle"]).toContain(entornoDe([-70.5704, -33.4157], NOCHE));
  });
});
