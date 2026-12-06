// Giro de la ruta favorita (A3): cuándo hay giro, qué señal lo causó y el re-anclaje.

import { describe, expect, it } from "vitest";
import type { Prediccion, RutaProbable, Senal } from "../src/contrato";
import { giroDe } from "../src/incidente/giro";
import { EXPEDIENTE_VACIO, reducir } from "../src/incidente/reducir";
import { crearEvento, ACTORES } from "../src/eventos";
import { raicesParaMotor } from "../src/tactico";

const ruta = (id: string, p: number, fin: number[], senales: string[] = ["s0"]): RutaProbable => ({
  id,
  probabilidad: p,
  polilinea: [[-70.571, -33.398], fin],
  senales,
});
const pred = (rutas: RutaProbable[], t = "2026-12-06T12:00:00.000Z"): Prediccion => ({
  incidente_id: "inc_1",
  rutas,
  area_alcanzable: null,
  calculada_en: t,
  simulada: true,
});
const senal = (id: string, hora: string, extra: Partial<Senal> = {}): Senal =>
  ({
    id,
    puerta: "llamada",
    fuente: "llamada",
    url: null,
    extracto: "",
    comuna: null,
    comunas_posibles: [],
    lat: -33.39,
    lon: -70.56,
    ocurrio_en: hora,
    recibida_en: hora,
    confianza: 0.8,
    clasificacion: null,
    datos: null,
    simulada: true,
    ...extra,
  }) as Senal;

const PONIENTE = [-70.59, -33.40];
const ORIENTE = [-70.53, -33.38];
const antes = pred([ruta("R1", 0.4, PONIENTE), ruta("R2", 0.35, ORIENTE)]);
const senales = [senal("s0", "2026-12-06T11:59:00.000Z"), senal("s1", "2026-12-06T12:00:30.000Z", { puerta: "monitoreo", fuente: "terreno" })];

describe("giroDe", () => {
  it("sin cambio de favorita no hay giro", () => {
    const despues = pred([ruta("R1", 0.6, PONIENTE), ruta("R2", 0.2, ORIENTE)]);
    expect(giroDe(antes, despues, senales, "2026-12-06T12:00:40.000Z")).toBeNull();
  });

  it("la favorita pasa de R1 a R2: da la probabilidad de antes y la señal que lo causó", () => {
    const despues = pred([ruta("R1", 0.2, PONIENTE), ruta("R2", 0.7, ORIENTE, ["s0", "s1"])]);
    const g = giroDe(antes, despues, senales, "2026-12-06T12:00:40.000Z");
    expect(g).toMatchObject({
      de: { id: "R1", probabilidad: 0.4 },
      a: { id: "R2", probabilidad: 0.7, antes: 0.35 },
      reanclada: false,
      senal: { id: "s1", fuente: "terreno", puerta: "monitoreo" },
    });
    expect(g?.de.polilinea).toEqual(antes.rutas[0].polilinea);
  });

  it("re-anclada (otras geometrías): no compara ids ni da la probabilidad de antes", () => {
    const despues = pred([
      { id: "R1", probabilidad: 0.5, polilinea: [[-70.56, -33.39], [-70.55, -33.37]], senales: ["s1"] },
      { id: "R2", probabilidad: 0.5, polilinea: [[-70.56, -33.39], [-70.57, -33.41]], senales: ["s1"] },
    ]);
    const g = giroDe(antes, despues, senales, "2026-12-06T12:00:40.000Z");
    expect(g).toMatchObject({ de: { id: "R1" }, a: { id: "R1", antes: null }, reanclada: true, senal: { id: "s1" } });
  });

  it("sin predicción previa o con una sola señal no inventa causa", () => {
    expect(giroDe(null, antes, senales, "t")).toBeNull();
    const despues = pred([ruta("R1", 0.2, PONIENTE), ruta("R2", 0.7, ORIENTE)]);
    expect(giroDe(antes, despues, senales.slice(0, 1), "t")?.senal).toBeNull();
  });
});

describe("reductor: giro_ruta", () => {
  it("queda el último giro aunque llegue otra predicción sin cambio de favorita", () => {
    const base = { actor: ACTORES.tactico, incidente_id: "inc_1" };
    const despues = pred([ruta("R1", 0.2, PONIENTE), ruta("R2", 0.7, ORIENTE)]);
    const igual = pred([ruta("R1", 0.1, PONIENTE), ruta("R2", 0.8, ORIENTE)]);
    const eventos = [
      crearEvento({ ...base, tipo: "prediccion.actualizada", payload: antes, t: "2026-12-06T12:00:00.000Z" }, 1),
      crearEvento({ ...base, tipo: "prediccion.actualizada", payload: despues, t: "2026-12-06T12:00:40.000Z" }, 2),
      crearEvento({ ...base, tipo: "prediccion.actualizada", payload: igual, t: "2026-12-06T12:01:00.000Z" }, 3),
    ];
    const exp = reducir(eventos, EXPEDIENTE_VACIO);
    expect(exp.giro_ruta).toMatchObject({ hora: "2026-12-06T12:00:40.000Z", de: { id: "R1" }, a: { id: "R2" } });
  });
});

describe("raicesParaMotor: una segunda llamada no es eco de la primera", () => {
  it("cada llamada queda como original; sus versiones y el terreno apuntan a la primera de su raíz", () => {
    const llamada1 = { ...senal("a", "2026-12-06T12:00:00.000Z"), fuente_raiz: "LLA-1" };
    const version2 = { ...senal("b", "2026-12-06T12:00:20.000Z"), fuente_raiz: "LLA-1" };
    const terreno = { ...senal("c", "2026-12-06T12:00:30.000Z", { fuente: "terreno", puerta: "monitoreo" }), fuente_raiz: "LLA-1" };
    const llamada2 = { ...senal("d", "2026-12-06T12:00:40.000Z"), fuente_raiz: "LLA-2" };
    const repost = { ...senal("e", "2026-12-06T12:00:50.000Z", { fuente: "x" }), fuente_raiz: "a" };
    const r = raicesParaMotor([version2, llamada1, terreno, llamada2, repost]);
    expect(Object.fromEntries(r.map((s) => [s.id, s.fuente_raiz]))).toEqual({ a: "a", b: "a", c: "a", d: "d", e: "a" });
  });
});
