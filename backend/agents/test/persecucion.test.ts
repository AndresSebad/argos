// Tras el final o el cierre, una propuesta que vence en su ventana de veto no despacha a nadie.
import { describe, expect, it } from "vitest";
import { persecucionEnCurso } from "../src/mundo/final";

const abierto = { estado: "abierto" } as never;
const cerrado = { estado: "cerrado" } as never;
const final = (resultado: string) => ({ especialista: "mundo", datos: { resultado } }) as never;

describe("persecución en curso", () => {
  it("sigue mientras el caso está abierto y el auto no tiene final", () => {
    expect(persecucionEnCurso({ incidente: abierto, hallazgos: [] })).toBe(true);
  });
  it("termina con el caso cerrado", () => {
    expect(persecucionEnCurso({ incidente: cerrado, hallazgos: [] })).toBe(false);
  });
  it("termina cuando el auto quedó atrapado o escapó, aunque el caso siga abierto", () => {
    expect(persecucionEnCurso({ incidente: abierto, hallazgos: [final("atrapado")] })).toBe(false);
    expect(persecucionEnCurso({ incidente: abierto, hallazgos: [final("escapado")] })).toBe(false);
  });
});
