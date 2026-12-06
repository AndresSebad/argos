// Pruebas de las reglas de los vigías. Puras: sin bindings ni red.

import { describe, expect, it } from "vitest";
import type { Senal } from "../src/contrato";
import { diaHoraLocal, lineaBase, priorLeyStop, type ConteoHora } from "../src/vigia/linea-base";
import {
  alertasActivas,
  estadoVigia,
  pendientesVencidas,
  registroDesdeSenal,
  reglaConcentracion,
  reglaFueraDeLoNormal,
  reglaSinIncidente,
  relojVigia,
  senalesUltimaHora,
  soloNuevas,
  type RegistroVigia,
} from "../src/vigia/reglas";

const T0 = Date.parse("2026-12-06T21:00:00-03:00");
const M = 60_000;

function reg(id: string, minuto: number, parcial: Partial<RegistroVigia> = {}): RegistroVigia {
  return {
    id,
    tipo: "robo_vehiculo",
    sector: "g1_1",
    t_ms: T0 + minuto * M,
    fuente_raiz: id,
    simulada: true,
    estado: "pendiente",
    ...parcial,
  };
}

const baseFija = (esperado: number) => () => ({ esperado, fuente: "defecto" as const, detalle: "prueba" });

describe("registro y reloj", () => {
  it("arma el registro desde la señal: sector por grilla y estado por puerta", () => {
    const s = {
      id: "sen_1",
      puerta: "llamada",
      fuente: "llamada",
      url: null,
      extracto: "portonazo",
      comuna: "13114",
      comunas_posibles: [],
      lat: -33.4,
      lon: -70.57,
      ocurrio_en: null,
      recibida_en: new Date(T0).toISOString(),
      confianza: 0.9,
      fuente_raiz: "sen_1",
      clasificacion: null,
      datos: null,
      simulada: true,
    } satisfies Senal;
    const r = registroDesdeSenal(s);
    expect(r).toMatchObject({ id: "sen_1", estado: "llamada", t_ms: T0 });
    expect(r.sector).toMatch(/^g-?\d+_-?\d+$/);
    expect(registroDesdeSenal({ ...s, lat: null, lon: null, puerta: "monitoreo" })).toMatchObject({ sector: null, estado: "pendiente" });
  });

  it("el reloj sigue la hora de las señales (replay) más el tiempo real que pasó", () => {
    expect(relojVigia(null, null, 5)).toBe(5);
    expect(relojVigia(1000, 2000, 2500)).toBe(1500);
  });
});

describe("concentración", () => {
  it("3 señales del mismo tipo en el mismo sector en 1 h alertan", () => {
    const registros = [reg("a", 0), reg("b", 20), reg("c", 40)];
    const alertas = reglaConcentracion(registros, T0 + 45 * M, "13114");
    expect(alertas).toHaveLength(1);
    expect(alertas[0].alerta).toMatchObject({ regla: "concentracion", comuna: "13114", sector: "g1_1", senales: ["a", "b", "c"] });
    expect(alertas[0].alerta.id).toMatch(/^ale_/);
  });

  it("no alerta con copias, otro sector o fuera de la ventana", () => {
    expect(reglaConcentracion([reg("a", 0), reg("b", 20, { fuente_raiz: "a" }), reg("c", 40)], T0 + 45 * M, "13114")).toHaveLength(0);
    expect(reglaConcentracion([reg("a", 0), reg("b", 20, { sector: "g2_2" }), reg("c", 40)], T0 + 45 * M, "13114")).toHaveLength(0);
    expect(reglaConcentracion([reg("a", -90), reg("b", 20), reg("c", 40)], T0 + 45 * M, "13114")).toHaveLength(0);
  });

  it("la misma concentración no se emite dos veces", () => {
    const registros = [reg("a", 0), reg("b", 20), reg("c", 40)];
    const primera = reglaConcentracion(registros, T0 + 45 * M, "13114");
    const segunda = reglaConcentracion([...registros, reg("d", 50)], T0 + 55 * M, "13114");
    expect(soloNuevas(segunda, primera)).toHaveLength(0);
  });
});

describe("fuera de lo normal", () => {
  it("alerta cuando supera factor × lo habitual y el mínimo", () => {
    const registros = [reg("a", 0, { sector: "x" }), reg("b", 10, { sector: "y" }), reg("c", 20, { sector: "z" })];
    expect(reglaFueraDeLoNormal(registros, T0 + 30 * M, "13114", baseFija(1))).toHaveLength(1);
    // Lo habitual es 2: hacen falta 4.
    expect(reglaFueraDeLoNormal(registros, T0 + 30 * M, "13114", baseFija(2))).toHaveLength(0);
    // Con lo habitual en 0, igual pide el mínimo (3).
    expect(reglaFueraDeLoNormal(registros.slice(0, 2), T0 + 30 * M, "13114", baseFija(0))).toHaveLength(0);
  });

  it("la línea base usa la historia, luego Carabineros, luego el defecto", () => {
    const { dia, hora } = diaHoraLocal(T0);
    expect(hora).toBe(21);
    const historia: ConteoHora[] = [
      { dia: "2026-12-01", hora: 21, tipo: "robo_vehiculo", n: 2 },
      { dia: "2026-12-02", hora: 21, tipo: "robo_vehiculo", n: 4 },
      { dia: "2026-12-03", hora: 10, tipo: "robo_vehiculo", n: 9 },
      { dia, hora: 21, tipo: "robo_vehiculo", n: 50 },
    ];
    expect(lineaBase(historia, 21, "robo_vehiculo", dia, null)).toMatchObject({ fuente: "historia", esperado: 2 });
    expect(lineaBase(historia.slice(0, 1), 21, "robo_vehiculo", dia, 0.5)).toMatchObject({ fuente: "carabineros", esperado: 0.5 });
    expect(lineaBase([], 21, "robo_vehiculo", dia, null).fuente).toBe("defecto");
    expect(priorLeyStop(168, 0.1)).toBeCloseTo(0.1);
    expect(priorLeyStop(null)).toBeNull();
  });
});

describe("señal sin incidente", () => {
  it("pregunta solo por las pendientes vencidas y alerta las que siguen en espera", () => {
    const registros = [reg("a", 0), reg("b", 0), reg("c", 0), reg("d", 25), reg("e", 0, { estado: "llamada" })];
    const ahora = T0 + 31 * M;
    const vencidas = pendientesVencidas(registros, ahora);
    expect(vencidas.map((v) => v.id)).toEqual(["a", "b", "c"]);

    const { alertas, cambios } = reglaSinIncidente(vencidas, { a: "en_espera", b: "unida", c: "desconocida" }, ahora, "13114");
    expect(alertas.map((a) => a.alerta.senales)).toEqual([["a"]]);
    expect(alertas[0].alerta.regla).toBe("senal_sin_incidente");
    expect(cambios).toEqual({ a: "avisada", b: "respaldada" });
  });
});

describe("estado del vigía", () => {
  it("cuenta señales de la última hora (una por fuente) y alertas activas", () => {
    const registros = [reg("a", 0), reg("b", 10, { fuente_raiz: "a" }), reg("c", 30), reg("viejo", -120)];
    const ahora = T0 + 40 * M;
    expect(senalesUltimaHora(registros, ahora)).toBe(2);
    const [c] = reglaConcentracion([reg("x", 0), reg("y", 1), reg("z", 2)], T0 + 5 * M, "13114");
    const guardada = { clave: c.clave, vigente_hasta_ms: c.vigente_hasta_ms, alerta: c.alerta };
    expect(alertasActivas([guardada], ahora)).toHaveLength(1);
    expect(alertasActivas([guardada], T0 + 120 * M)).toHaveLength(0);
    expect(estadoVigia("13114", registros, [guardada], ahora)).toMatchObject({ comuna: "13114", senales_ultima_hora: 2 });
  });
});

describe("pregunta al operador (D16)", () => {
  it("una señal bajo preguntar_operador queda baja y nunca genera la pregunta", () => {
    const base = {
      id: "sen_9",
      puerta: "monitoreo",
      fuente: "x",
      url: null,
      extracto: "portonazo",
      comuna: "13114",
      comunas_posibles: [],
      lat: -33.4,
      lon: -70.57,
      ocurrio_en: null,
      recibida_en: new Date(T0).toISOString(),
      confianza: 0.3,
      fuente_raiz: "sen_9",
      clasificacion: null,
      datos: null,
      simulada: true,
    } satisfies Senal;
    expect(registroDesdeSenal(base, undefined, 0.4).estado).toBe("baja");
    expect(registroDesdeSenal({ ...base, confianza: 0.6 }, undefined, 0.4).estado).toBe("pendiente");
    expect(pendientesVencidas([reg("sen_9", 0, { estado: "baja" })], T0 + 120 * M)).toEqual([]);
  });
});
