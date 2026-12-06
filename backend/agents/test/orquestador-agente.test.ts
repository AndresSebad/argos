// Pruebas del agente de IA para la unión (issue #47, T30). Todo corre sin red.

import { describe, expect, it } from "vitest";
import { decidirUnion } from "../src/orquestador/agente";
import type { ResumenIncidente, Senal } from "../src/contrato";

const replay = { MODO: "replay" as const };

function senal(id: string, texto: string): Senal {
  return {
    id,
    puerta: "monitoreo",
    fuente: "x",
    url: null,
    extracto: texto,
    comuna: "13114",
    comunas_posibles: [],
    lat: null,
    lon: null,
    ocurrio_en: null,
    recibida_en: "2026-12-06T21:00:00Z",
    confianza: 0.5,
    fuente_raiz: id,
    clasificacion: null,
    datos: null,
    simulada: true,
  };
}

function incidente(): ResumenIncidente {
  return {
    id: "inc_1",
    version: 1,
    estado: "abierto",
    tipo: "robo_vehiculo",
    gravedad: 3,
    prioridad: "alta",
    arma: null,
    vehiculo: { marca_modelo: "Toyota Yaris", color: "gris", patente: null, descripcion: null },
    comuna_actual: "13114",
    lat: null,
    lon: null,
    ruta_probable: null,
    ultima_senal_en: "2026-12-06T20:58:00Z",
    centrales: ["carabineros"],
    unidades_pedidas: [],
    origen: "monitoreo",
    fuentes_independientes: 1,
    simulada: true,
  };
}

describe("agente de unión", () => {
  it("fallback: la razón determinista de la regla", async () => {
    const d = await decidirUnion(replay, senal("s1", "robo en Kennedy"), incidente(), {
      veredicto: "dudoso",
      razon: "Unida por la regla: 2 min desde la última señal, a 300 m.",
    });
    expect(d).toMatchObject({
      justificacion: "Unida por la regla: 2 min desde la última señal, a 300 m.",
      origen: "fallback",
      simulada: true,
    });
  });

  it("origen red en vivo", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"justificacion":"Mismo hecho: mismo vehículo y misma comuna"}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    })) as unknown as typeof fetch;
    const d = await decidirUnion(
      { MODO: "vivo", LLM_BASE_URL: "https://fake", LLM_API_KEY: "k" },
      senal("s1", "robo en Kennedy"),
      incidente(),
      { veredicto: "dudoso", razon: "Unida por la regla." },
      { fetch: fakeFetch },
    );
    expect(d).toMatchObject({ justificacion: "Mismo hecho: mismo vehículo y misma comuna", origen: "red" });
  });
});
