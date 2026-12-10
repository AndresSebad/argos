// Unidad de contacto: la que se topa con el auto pasa a seguirlo (src/mundo/contacto.ts).
import { describe, expect, it } from "vitest";
import type { Polilinea, Propuesta, Unidad } from "../src/contrato";
import { elegirContacto, MARCA_CONTACTO, propuestaContacto, trayectoSeguimiento } from "../src/mundo/contacto";
import { esPropuestaDelMundo } from "../src/mundo/reobjetivo";
import { largoM, puntoALo } from "../src/tactico";

// Una recta de ~2,2 km de oriente a poniente por Kennedy.
const LINEA: Polilinea = [
  [-70.56, -33.395],
  [-70.584, -33.395],
];
const AUTO_M = 1000;
const enLinea = (m: number) => puntoALo(LINEA, m);

function unidad(id: string, coord: number[], extra: Partial<Unidad> = {}): Unidad {
  return {
    id,
    fuerza: id.startsWith("cb") ? "carabineros" : "seguridad_municipal",
    central: id.startsWith("cb") ? "carabineros" : "municipal-13114",
    comuna: "13114",
    lat: coord[1],
    lon: coord[0],
    estado: "disponible",
    actualizada_en: "2026-12-07T13:00:00Z",
    simulada: true,
    mundo_vivo: true,
    ...extra,
  };
}

const base = { incidente_id: "inc_1", linea: LINEA, auto_m: AUTO_M, propuestas: [] as Propuesta[], actual: null };

describe("elegirContacto", () => {
  it("prefiere la que va detrás del auto por su misma calle", () => {
    const detras = unidad("lc-r5", enLinea(AUTO_M - 90));
    const alLado = unidad("cb-r1", [enLinea(AUTO_M)[0], enLinea(AUTO_M)[1] + 0.0006]); // ~65 m al lado
    const u = elegirContacto({ ...base, cerca: ["lc-r5", "cb-r1"], unidades: [alLado, detras] });
    expect(u?.id).toBe("lc-r5");
  });

  it("no saca de su punto a la que corta más adelante", () => {
    const corta = unidad("cb-r2", enLinea(AUTO_M + 100), { estado: "ocupada", mision: { incidente_id: "inc_1", fase: "atencion", destino: { lat: 0, lon: 0 }, ruta: [], llega_en: "" } });
    const [lon, lat] = enLinea(AUTO_M + 100);
    const corte = { id: "p1", unidad: "cb-r2", incidente_id: "inc_1", estado: "confirmada", rol: "interceptar", destino: { lat, lon, nombre: null } } as unknown as Propuesta;
    expect(elegirContacto({ ...base, cerca: ["cb-r2"], unidades: [corta], propuestas: [corte] })).toBeNull();
  });

  it("no toma una unidad de otro caso, ni elige otra si ya hay contacto", () => {
    const otra = unidad("lc-r7", enLinea(AUTO_M - 50), { estado: "en_ruta", mision: { incidente_id: "inc_2", fase: "ida", destino: { lat: 0, lon: 0 }, ruta: [], llega_en: "" } });
    expect(elegirContacto({ ...base, cerca: ["lc-r7"], unidades: [otra] })).toBeNull();
    const libre = unidad("lc-r8", enLinea(AUTO_M - 50));
    expect(elegirContacto({ ...base, cerca: ["lc-r8"], unidades: [libre], actual: "lc-r5" })).toBeNull();
  });

  it("solo las que lo tienen a la vista", () => {
    const lejos = unidad("lc-r9", enLinea(AUTO_M - 50));
    expect(elegirContacto({ ...base, cerca: [], unidades: [lejos] })).toBeNull();
  });
});

describe("trayectoSeguimiento", () => {
  it("va por la línea del auto, atrás_m detrás, a su ritmo", () => {
    const t = trayectoSeguimiento(LINEA, AUTO_M, 60, 20, 72, 0);
    expect(t.largo_m).toBeCloseTo(largoM(LINEA) - (AUTO_M - 60), 0);
    expect(t.hasta_ms - t.desde_ms).toBe(Math.round((t.largo_m / 20) * 1000));
    expect(t.velocidad_kmh).toBe(72);
  });
});

describe("propuestaContacto", () => {
  it("es una propuesta de seguir del mundo (un plan nuevo no la vence)", async () => {
    const p = await propuestaContacto({
      incidente: { id: "inc_1", version: 3, simulada: true },
      unidad: unidad("lc-r5", enLinea(900)),
      punto: enLinea(AUTO_M) as [number, number],
      lugar: null,
      evidencia: [],
      ahora: "2026-12-07T13:00:00Z",
      plazo_s: 0,
    });
    expect(p.rol).toBe("seguir");
    expect(p.motivo.startsWith(MARCA_CONTACTO)).toBe(true);
    expect(esPropuestaDelMundo(p)).toBe(true);
    expect(p.motivo).not.toMatch(/se ejecuta en/i);
  });
});
