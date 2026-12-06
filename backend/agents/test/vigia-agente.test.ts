// Pruebas del agente de IA para el vigía (issue #46, T29). Todo corre sin red.

import { describe, expect, it } from "vitest";
import { decidirRuido } from "../src/vigia/agente";
import type { Senal } from "../src/contrato";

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

const cluster = [senal("s1", "robo en Kennedy"), senal("s2", "robo en Manquehue")];

describe("agente de vigía", () => {
  it("fallback: el cluster es un hecho", async () => {
    const d = await decidirRuido(replay, cluster, { regla: "concentracion", sector: "S1", tipo: "robo_vehiculo" });
    expect(d).toMatchObject({ es_hecho: true, origen: "fallback", simulada: true });
    expect(d.justificacion.length).toBeGreaterThan(0);
  });

  it("origen red en vivo", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"es_hecho":false,"justificacion":"Celebración en la calle"}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    })) as unknown as typeof fetch;
    const d = await decidirRuido(
      { MODO: "vivo", LLM_BASE_URL: "https://fake", LLM_API_KEY: "k" },
      cluster,
      { regla: "concentracion", sector: "S1", tipo: "robo_vehiculo" },
      { fetch: fakeFetch },
    );
    expect(d).toMatchObject({ es_hecho: false, origen: "red", justificacion: "Celebración en la calle" });
    // Las señales son simuladas: la salida dice que es simulada.
    expect(d.simulada).toBe(true);
  });
});
