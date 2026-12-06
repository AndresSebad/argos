// Pruebas de la capa de agentes de IA (issue #44, T27). Todo corre sin red.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { decidir, salida } from "../src/agentes/capa";
import { Presupuesto } from "../src/clientes/llm";

const esquema = z.object({ lugar: z.string(), justificacion: z.string() });

const replay = { MODO: "replay" as const };

const opciones = {
  esquema,
  sistema: "Eres un agente de decisión.",
  usuario: "Elige.",
  fallback: () => ({ lugar: "desconocido", justificacion: "regla determinista" }),
};

describe("capa de agentes", () => {
  it("en replay sin caché usa el fallback determinista, marcado como simulado", async () => {
    const d = await decidir(replay, opciones);
    expect(d).toMatchObject({
      valor: { lugar: "desconocido", justificacion: "regla determinista" },
      origen: "fallback",
      simulada: true,
    });
  });

  it("con la caché empaquetada devuelve origen cache", async () => {
    // Sin caché: fallback. Devuelve la clave de la entrada.
    const d0 = await decidir(replay, opciones);
    const valorCache = {
      texto: JSON.stringify({ lugar: "kennedy", justificacion: "caché" }),
      tokens_entrada: 1,
      tokens_salida: 1,
      modelo: "test",
    };
    const d1 = await decidir(replay, { ...opciones, empaquetada: { [d0.clave]: valorCache } });
    expect(d1).toMatchObject({
      valor: { lugar: "kennedy", justificacion: "caché" },
      origen: "cache",
      simulada: true,
    });
  });

  it("en vivo llama y marca la salida como real", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"lugar":"kennedy","justificacion":"red"}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    })) as unknown as typeof fetch;
    const d = await decidir(
      { MODO: "vivo", LLM_BASE_URL: "https://fake", LLM_API_KEY: "k" },
      { ...opciones, opciones: { fetch: fakeFetch } },
    );
    expect(d).toMatchObject({
      valor: { lugar: "kennedy", justificacion: "red" },
      origen: "red",
      simulada: false,
    });
  });

  it("el presupuesto agotado corta y cae al fallback", async () => {
    const d = await decidir(replay, { ...opciones, presupuesto: new Presupuesto(0, 0) });
    expect(d).toMatchObject({
      valor: { lugar: "desconocido", justificacion: "regla determinista" },
      origen: "fallback",
    });
  });

  it("simulada se puede forzar (datos simulados en modo vivo)", async () => {
    const d = await decidir(replay, { ...opciones, simulada: false });
    expect(d.simulada).toBe(false);
  });

  it("salida() devuelve el valor con origen y simulada", async () => {
    const d = await decidir(replay, opciones);
    const s = salida(d);
    expect(s).toMatchObject({
      lugar: "desconocido",
      justificacion: "regla determinista",
      origen: "fallback",
      simulada: true,
    });
  });
});
