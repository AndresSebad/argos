// Pruebas del agente de IA para la asignación (issue #48, T31). Todo corre sin red.

import { describe, expect, it } from "vitest";
import { decidirAsignacion } from "../src/tactico/agente";
import type { PropuestaMotor } from "../../shared/tactico/tipos";

const replay = { MODO: "replay" as const };

function propuesta(unidad: string): PropuestaMotor {
  return {
    id: `p-${unidad}`,
    incidente_id: "inc-1",
    central: "carabineros",
    unidad,
    rol: "interceptar",
    destino: { lat: -33.41, lon: -70.61, nombre: "Manquehue Norte con Juan XXIII" },
    ruta: [[-70.6, -33.4], [-70.61, -33.41]],
    eta: 30,
    margen: 30,
    motivo: "Llega 30 s antes que el auto",
    evidencia: [],
    accion: "ruta.cortar",
    autonomia: "aprobacion",
    estado: "pendiente",
    version_plan: 1,
    creada_en: "2026-12-06T21:00:00Z",
    vence_en: "2026-12-06T21:03:00Z",
    simulada: true,
  };
}

describe("agente de asignación", () => {
  it("fallback: la heurística no cambia nada", async () => {
    const d = await decidirAsignacion(replay, [propuesta("u1")], { notas: "la unidad está cerca" });
    expect(d).toMatchObject({ ajustes: [], origen: "fallback", simulada: true });
    expect(d.justificacion).toContain("heurística");
  });

  it("origen red en vivo", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"ajustes":[{"unidad":"u1","a_punto":"n1","motivo":"Está cerca, mejor para seguir"}],"justificacion":"Un ajuste"}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    })) as unknown as typeof fetch;
    const d = await decidirAsignacion(
      { MODO: "vivo", LLM_BASE_URL: "https://fake", LLM_API_KEY: "k" },
      [propuesta("u1")],
      { notas: "la unidad está cerca" },
      { fetch: fakeFetch },
    );
    expect(d).toMatchObject({
      ajustes: [{ unidad: "u1", a_punto: "n1", motivo: "Está cerca, mejor para seguir" }],
      origen: "red",
      justificacion: "Un ajuste",
    });
  });
});
