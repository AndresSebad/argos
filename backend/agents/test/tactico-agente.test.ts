// Pruebas de los agentes de IA tácticos: asignación (issue #48, T31) y rutas probables
// (issue #45, T28). Todo corre sin red.

import { describe, expect, it } from "vitest";
import { ajustarRutas, aplicarAjustesRutas, decidirAsignacion, type RutaParaAgente } from "../src/tactico/agente";
import type { RutaHuida } from "../../shared/tactico/rutas/motor";
import type { PropuestaMotor } from "../../shared/tactico/tipos";

// Las rutas del motor compartido entran tal cual al agente.
const _calza: (r: RutaHuida) => RutaParaAgente = (r) => r;
void _calza;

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

const rutas: RutaParaAgente[] = [
  { id: "R1", nombre: "hacia Kennedy", probabilidad: 0.5, probabilidad_exacta: 0.5, minutos: 2.1 },
  { id: "R2", nombre: "hacia Vitacura", probabilidad: 0.3, probabilidad_exacta: 0.3, minutos: 3.4 },
  { id: "R3", nombre: "hacia Providencia", probabilidad: 0.2, probabilidad_exacta: 0.2, minutos: 4 },
];

function llmFalso(contenido: string): typeof fetch {
  return (async () => ({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: contenido } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  })) as unknown as typeof fetch;
}

const vivo = { MODO: "vivo" as const, LLM_BASE_URL: "https://fake", LLM_API_KEY: "k" };

describe("agente de rutas probables", () => {
  it("fallback en replay: la distribución del motor sin cambios", async () => {
    const d = await ajustarRutas(replay, rutas, { boletines: "Auto visto hacia Kennedy" });
    expect(d).toMatchObject({ ajustadas: [], origen: "fallback", simulada: true });
    expect(d.probabilidades.R1).toBeCloseTo(0.5, 10);
    expect(d.probabilidades.R2).toBeCloseTo(0.3, 10);
    expect(d.probabilidades.R3).toBeCloseTo(0.2, 10);
    expect(d.justificacion).toContain("motor");
  });

  it("origen red en vivo: aplica el ajuste y renormaliza", async () => {
    const d = await ajustarRutas(
      vivo,
      rutas,
      { noticias: "Corte de tránsito en Vitacura" },
      { fetch: llmFalso('{"ajustes":[{"ruta_id":"R2","probabilidad":0.05}],"justificacion":"Vitacura está cortada"}') },
    );
    expect(d.origen).toBe("red");
    expect(d.simulada).toBe(false);
    expect(d.ajustadas).toEqual(["R2"]);
    expect(d.justificacion).toBe("Vitacura está cortada");
    const suma = Object.values(d.probabilidades).reduce((s, x) => s + x, 0);
    expect(suma).toBeCloseTo(1, 10);
    expect(d.probabilidades.R2).toBeCloseTo(0.05 / 0.75, 10);
    expect(d.probabilidades.R1).toBeCloseTo(0.5 / 0.75, 10);
  });

  it("ignora ids inventados y probabilidades negativas, y renormaliza", async () => {
    const d = await ajustarRutas(
      vivo,
      rutas,
      { senales: "Avistamiento en Providencia" },
      {
        fetch: llmFalso(
          '{"ajustes":[{"ruta_id":"R9","probabilidad":0.9},{"ruta_id":"R1","probabilidad":-1},{"ruta_id":"R3","probabilidad":0.6}],"justificacion":"Señal en Providencia"}',
        ),
      },
    );
    expect(d.origen).toBe("red");
    expect(Object.keys(d.probabilidades).sort()).toEqual(["R1", "R2", "R3"]);
    expect(d.ajustadas).toEqual(["R3"]);
    expect(d.probabilidades.R3).toBeCloseTo(0.6 / 1.4, 10);
    expect(d.probabilidades.R1).toBeCloseTo(0.5 / 1.4, 10);
  });

  it("si ningún ajuste es válido, vuelve al motor (fallback)", async () => {
    const d = await ajustarRutas(
      vivo,
      rutas,
      {},
      { fetch: llmFalso('{"ajustes":[{"ruta_id":"R9","probabilidad":1}],"justificacion":"Ruta nueva"}') },
    );
    expect(d).toMatchObject({ origen: "fallback", ajustadas: [] });
    expect(d.probabilidades.R1).toBeCloseTo(0.5, 10);
  });

  it("aplicarAjustesRutas descarta NaN y ajustes que dejan todo en cero", () => {
    expect(aplicarAjustesRutas(rutas, [{ ruta_id: "R1", probabilidad: Number.NaN }])).toBeNull();
    expect(aplicarAjustesRutas([{ id: "R1", probabilidad: 1 }], [{ ruta_id: "R1", probabilidad: 0 }])).toBeNull();
    expect(aplicarAjustesRutas(rutas, [])?.ajustadas).toEqual([]);
  });
});
