// Pruebas de la base: caché por hash, Jev, LLM, hack-api y eventos. Dueño: base.
// Todo corre sin red: en MODO "replay" ningún cliente llama a un servicio.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { claveCache, conCache, jsonCanonico } from "../src/clientes/cache";
import { redesHabilitadas } from "../src/clientes/hackapi";
import { interpretarChoice, interpretarNoul, interpretarScore, noul } from "../src/clientes/jev";
import { extraerJson, pedirJson, Presupuesto, validarJson } from "../src/clientes/llm";
import { CONFIG, COMUNAS_ETAPA } from "../src/config";
import { senalSchema, TIPOS_EVENTO, type Senal } from "../src/contrato";
import { actorAgente, crearEvento, eventosDesde, eventosHasta, Secuencia } from "../src/eventos";

const replay = { MODO: "replay" as const };

describe("caché por hash", () => {
  it("la misma entrada da la misma clave, sin importar el orden de las claves", async () => {
    expect(jsonCanonico({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(await claveCache("jev", { b: 1, a: 2 })).toBe(await claveCache("jev", { a: 2, b: 1 }));
  });

  it("en replay no llama a la red: usa la caché empaquetada o el fallback", async () => {
    let llamadas = 0;
    const op = {
      servicio: "llm" as const,
      entrada: { x: 1 },
      llamar: async () => {
        llamadas += 1;
        return "red";
      },
      fallback: () => "fallback",
    };
    const sinCache = await conCache(replay, op, {});
    expect(sinCache).toMatchObject({ valor: "fallback", origen: "fallback" });

    const clave = await claveCache("llm", { x: 1 });
    const conGuardado = await conCache(replay, op, { [clave]: "guardado" });
    expect(conGuardado).toMatchObject({ valor: "guardado", origen: "cache" });
    expect(llamadas).toBe(0);
  });

  it("en vivo llama y, si falla, cae a la caché", async () => {
    const clave = await claveCache("hackapi", { q: "x" });
    const r = await conCache(
      { MODO: "vivo" },
      { servicio: "hackapi", entrada: { q: "x" }, llamar: async () => Promise.reject(new Error("sin red")), fallback: () => 0 },
      { [clave]: 7 },
    );
    expect(r).toMatchObject({ valor: 7, origen: "cache" });
  });
});

describe("Jev", () => {
  it("interpreta choice, score y noul", () => {
    expect(interpretarChoice({ choice: "b", probabilities: { a: 0.2, b: 0.8 } }, ["a", "b"])).toMatchObject({ valor: "b", p: 0.8 });
    expect(interpretarChoice({ probabilities: { a: 0.7, z: 0.9 } }, ["a", "b"]).valor).toBe("a");
    expect(interpretarScore({ score: "3: con intimidación" }, ["1: a", "2: b", "3: c"]).nivel).toBe(3);
    expect(interpretarScore({ probabilities: { "2": 0.6, "1": 0.4 } }, ["1: a", "2: b"]).nivel).toBe(2);
    expect(interpretarNoul({ noul: 1.4 })).toBe(1);
    expect(interpretarNoul({ probabilities: { true: 0.3 } })).toBe(0.3);
    expect(interpretarNoul(undefined)).toBe(0.5);
  });

  it("en replay sin caché usa las reglas de quien llama", async () => {
    const r = await noul(replay, { texto: "portonazo" }, { instructions: "¿Es delito?", criteria: { true: "sí", false: "no" } }, () => 0.9);
    expect(r).toEqual({ p: 0.9, origen: "fallback" });
  });
});

describe("LLM", () => {
  const esquema = z.object({ lugar: z.string().nullable() });

  it("extrae JSON con texto o bloques de código alrededor", () => {
    expect(extraerJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extraerJson('Respuesta: {"a":[1,2]} listo')).toEqual({ a: [1, 2] });
    expect(validarJson('{"lugar": 3}', esquema).ok).toBe(false);
  });

  it("en replay sin caché devuelve el fallback honesto", async () => {
    const r = await pedirJson(replay, { esquema, sistema: "s", usuario: "u", fallback: () => ({ lugar: null }) });
    expect(r).toMatchObject({ valor: { lugar: null }, origen: "fallback", turnos: 0 });
  });

  it("el presupuesto corta por turnos y por tokens", () => {
    const p = new Presupuesto(2, 100);
    expect(p.agotado()).toBeNull();
    p.registrar({ tokens_entrada: 10, tokens_salida: 10 });
    p.registrar({ tokens_entrada: 10, tokens_salida: 10 });
    expect(p.agotado()).toMatch(/turnos/);
    const q = new Presupuesto(10, 30);
    q.registrar({ tokens_entrada: 20, tokens_salida: 15 });
    expect(q.agotado()).toMatch(/tokens/);
  });
});

describe("hack-api", () => {
  it("de treg solo usa X (D31)", () => {
    expect(redesHabilitadas(undefined)).toEqual(["x"]);
    expect(redesHabilitadas(["facebook", "tiktok"])).toEqual(["x"]);
    expect(redesHabilitadas(["x", "instagram"])).toEqual(["x"]);
  });
});

describe("eventos y contrato", () => {
  it("hay 25 tipos de evento", () => {
    expect(TIPOS_EVENTO).toHaveLength(25);
  });

  it("arma eventos con seq y filtra por seq y por hora", () => {
    const seq = new Secuencia();
    const actor = actorAgente("orquestador");
    const payload = { especialista_id: "e", rol: "huida", pregunta: "p", plazo: "2 minutes" };
    const a = crearEvento({ tipo: "especialista.lanzado", payload, actor, t: "2026-12-06T10:00:00Z" }, seq.siguiente());
    const b = crearEvento({ tipo: "especialista.lanzado", payload, actor, t: "2026-12-06T10:05:00Z" }, seq.siguiente());
    expect([a.seq, b.seq]).toEqual([1, 2]);
    expect(eventosDesde([a, b], 1)).toEqual([b]);
    expect(eventosHasta([a, b], "2026-12-06T10:01:00Z")).toEqual([a]);
  });

  it("valida una señal de la Queue", () => {
    const senal: Senal = {
      id: "sen_1",
      puerta: "monitoreo",
      fuente: "x",
      url: null,
      extracto: "portonazo en Kennedy con Manquehue",
      comuna: null,
      comunas_posibles: ["13114", "13132"],
      lat: null,
      lon: null,
      ocurrio_en: null,
      recibida_en: "2026-12-06T10:00:00Z",
      confianza: 0.3,
      fuente_raiz: "sen_1",
      clasificacion: null,
      datos: null,
      simulada: true,
    };
    expect(senalSchema.parse(senal)).toEqual(senal);
  });

  it("la etapa 1 es configuración: 4 comunas, y las rondas no incluyen Facebook", () => {
    expect([...COMUNAS_ETAPA].sort()).toEqual(["13114", "13115", "13123", "13132"]);
    expect(Object.values(CONFIG.ingesta.rondas_por_cron).sort()).toEqual(["ciudad", "local"]);
  });
});
