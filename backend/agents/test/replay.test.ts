// Pruebas del replay: escenarios válidos, horas ordenadas, puntos en su comuna, línea de
// tiempo, carga y caché empaquetada. Dueño: replay.

import { describe, expect, it } from "vitest";
import { CACHE_EMPAQUETADA } from "../data/cache/index";
import { ESCENARIO_PRINCIPAL, ESCENARIOS_EMPAQUETADOS } from "../data/escenarios/index";
import { COMUNAS_ETAPA, COMUNAS_SANTIAGO } from "../src/config";
import type { Escenario } from "../src/contrato";
import { comunaDeCentral } from "../src/ids";
import { cargarEscenario, claveEscenario, idEscenarioValido } from "../src/replay/cargar";
import { escenarioSchema, validarEscenario } from "../src/replay/esquema";
import {
  CIERRE_LLAMADA_S,
  conCorrida,
  expandir,
  horaSimulada,
  pasoVigente,
  retrasoMs,
  senalDeCorrida,
  replayBloqueado,
  trasDecisionFallida,
  trasInyectar,
  velocidadValida,
} from "../src/replay/linea";
import { comunaDe } from "../src/tactico/comunas";

const ESCENARIOS: Escenario[] = Object.values(ESCENARIOS_EMPAQUETADOS).map(validarEscenario);
const CODIGOS_SANTIAGO = new Set(COMUNAS_SANTIAGO.map((c) => c.codigo));

describe("escenarios empaquetados", () => {
  it("incluye el escenario principal y uno de otra comuna de la etapa", () => {
    expect(Object.keys(ESCENARIOS_EMPAQUETADOS)).toContain(ESCENARIO_PRINCIPAL);
    expect(ESCENARIOS.length).toBeGreaterThanOrEqual(2);
  });

  for (const [id, crudo] of Object.entries(ESCENARIOS_EMPAQUETADOS)) {
    describe(id, () => {
      const e = validarEscenario(crudo);

      it("es válido con zod contra el contrato y su ID calza con la clave", () => {
        expect(escenarioSchema.safeParse(crudo).success).toBe(true);
        expect(e.id).toBe(id);
      });

      it("tiene los pasos en orden de segundo", () => {
        const segundos = e.pasos.map((p) => p.segundo);
        expect(segundos).toEqual([...segundos].sort((a, b) => a - b));
        for (const p of e.pasos) {
          if (p.tipo !== "llamada") continue;
          const s = p.segmentos.map((x) => x.segundo);
          expect(s).toEqual([...s].sort((a, b) => a - b));
        }
      });

      it("pone en cada señal y GPS la hora simulada de su paso", () => {
        for (const p of e.pasos) {
          const t = Date.parse(horaSimulada(e.inicio, p.segundo));
          if (p.tipo === "senal") {
            expect(Date.parse(p.senal.recibida_en)).toBe(t);
            if (p.senal.ocurrio_en) expect(Date.parse(p.senal.ocurrio_en)).toBeLessThanOrEqual(t);
          }
          if (p.tipo === "gps") expect(Date.parse(p.unidad.actualizada_en)).toBe(t);
        }
        for (const u of e.unidades) expect(Date.parse(u.actualizada_en)).toBe(Date.parse(e.inicio));
      });

      it("marca todo como simulado", () => {
        for (const u of e.unidades) expect(u.simulada).toBe(true);
        for (const p of e.pasos) {
          if (p.tipo === "senal") expect(p.senal.simulada).toBe(true);
          if (p.tipo === "gps") expect(p.unidad.simulada).toBe(true);
        }
      });

      it("pone cada punto dentro de su comuna", () => {
        const unidades = [...e.unidades, ...e.pasos.flatMap((p) => (p.tipo === "gps" ? [p.unidad] : []))];
        for (const u of unidades) {
          const comuna = comunaDe([u.lon, u.lat]);
          if (u.comuna) expect(comuna, `${u.id} en ${u.lat},${u.lon}`).toBe(u.comuna);
          else expect(CODIGOS_SANTIAGO.has(comuna ?? ""), `${u.id} en ${u.lat},${u.lon}`).toBe(true);
          // Una unidad municipal es de la central de su comuna.
          if (u.fuerza === "seguridad_municipal") expect(comunaDeCentral(u.central)).toBe(u.comuna);
        }
        for (const p of e.pasos) {
          if (p.tipo !== "senal" || p.senal.lat === null || p.senal.lon === null) continue;
          expect(comunaDe([p.senal.lon, p.senal.lat]), p.senal.id).toBe(p.senal.comuna);
        }
      });

      it("usa solo comunas de la etapa y fuentes permitidas", () => {
        for (const p of e.pasos) {
          if (p.tipo === "senal") {
            if (p.senal.comuna) expect(COMUNAS_ETAPA).toContain(p.senal.comuna);
            // De treg solo X (D24). Fiscalía y Transporte no son treg.
            expect(["x", "fiscalia", "transporte", "llamada"]).toContain(p.senal.fuente);
          }
          if (p.tipo === "llamada" || p.tipo === "decision") {
            const comuna = comunaDeCentral(p.central);
            if (comuna) expect(COMUNAS_ETAPA).toContain(comuna);
          }
        }
      });

      it("hace que cada GPS y cada fuente raíz apunten a algo del escenario", () => {
        const ids = new Set(e.unidades.map((u) => u.id));
        const senales = new Set(e.pasos.flatMap((p) => (p.tipo === "senal" ? [p.senal.id] : [])));
        for (const p of e.pasos) {
          if (p.tipo === "gps") expect(ids.has(p.unidad.id), p.unidad.id).toBe(true);
          if (p.tipo === "senal") expect(senales.has(p.senal.fuente_raiz), p.senal.id).toBe(true);
        }
        expect(senales.size).toBe(e.pasos.filter((p) => p.tipo === "senal").length);
      });
    });
  }

  it("el principal es la demo: llamada a Las Condes con arma y cruce a Vitacura", () => {
    const e = ESCENARIOS.find((x) => x.id === ESCENARIO_PRINCIPAL)!;
    expect(e.inicio).toBe("2026-12-05T21:04:00-03:00");
    const llamada = e.pasos[0];
    expect(llamada.tipo).toBe("llamada");
    if (llamada.tipo !== "llamada") return;
    expect(llamada.central).toBe("municipal-13114");
    const texto = llamada.segmentos.map((s) => s.texto).join(" ").toLowerCase();
    for (const palabra of ["portonazo", "kennedy", "pistola", "gris", "dos", "poniente"]) expect(texto).toContain(palabra);
    const comunas = new Set(e.pasos.flatMap((p) => (p.tipo === "senal" ? [p.senal.comuna] : [])));
    expect(comunas).toEqual(new Set(["13114", "13132"]));
    expect(e.pasos.some((p) => p.tipo === "decision" && p.central === "carabineros")).toBe(true);
    expect(e.pasos.some((p) => p.tipo === "decision" && p.central === "municipal-13132")).toBe(true);
  });
});

describe("línea de tiempo", () => {
  const e = ESCENARIOS.find((x) => x.id === ESCENARIO_PRINCIPAL)!;

  it("abre la llamada en iniciar, un texto por segmento y terminar", () => {
    const acciones = expandir(e);
    const llamada = acciones.filter((a) => a.tipo.startsWith("llamada."));
    expect(llamada[0].tipo).toBe("llamada.iniciar");
    expect(llamada.filter((a) => a.tipo === "llamada.texto")).toHaveLength(5);
    const fin = llamada[llamada.length - 1];
    expect(fin.tipo).toBe("llamada.terminar");
    expect(fin.segundo).toBe(28 + CIERRE_LLAMADA_S);
  });

  it("deja las acciones ordenadas y con todos los pasos", () => {
    const acciones = expandir(e);
    const segundos = acciones.map((a) => a.segundo);
    expect(segundos).toEqual([...segundos].sort((a, b) => a - b));
    const llamadas = e.pasos.filter((p) => p.tipo === "llamada");
    const segmentos = llamadas.reduce((n, p) => n + (p.tipo === "llamada" ? p.segmentos.length : 0), 0);
    expect(acciones).toHaveLength(e.pasos.length - llamadas.length + llamadas.length * 2 + segmentos);
  });

  it("mantiene el orden del escenario si dos acciones caen en el mismo segundo", () => {
    const base = ESCENARIOS[0];
    const gps = base.pasos.find((p) => p.tipo === "gps")!;
    const decision = { tipo: "decision" as const, segundo: gps.segundo, central: "carabineros", propuesta_rol: "interceptar" as const, decision: { resultado: "confirmada" as const, operador: "op" } };
    const acciones = expandir({ ...base, pasos: [gps, decision] });
    expect(acciones.map((a) => a.tipo)).toEqual(["gps", "decision"]);
  });

  it("calcula la hora simulada con la zona del inicio", () => {
    expect(horaSimulada("2026-12-05T21:04:00-03:00", 0)).toBe("2026-12-05T21:04:00-03:00");
    expect(horaSimulada("2026-12-05T21:04:00-03:00", 330)).toBe("2026-12-05T21:09:30-03:00");
    expect(horaSimulada("2026-12-05T23:59:30-03:00", 45)).toBe("2026-12-06T00:00:15-03:00");
    expect(horaSimulada("2026-12-06T00:00:00Z", 61)).toBe("2026-12-06T00:01:01Z");
  });

  it("divide la espera por la velocidad", () => {
    expect(retrasoMs(0, 60, 1)).toBe(60_000);
    expect(retrasoMs(0, 60, 5)).toBe(12_000);
    expect(retrasoMs(90, 60, 5)).toBe(0);
    expect(retrasoMs(0, 10, 0)).toBe(10_000);
  });

  it("acepta solo velocidades positivas", () => {
    expect(velocidadValida(10, 5)).toBe(10);
    expect(velocidadValida(0, 5)).toBe(5);
    expect(velocidadValida(-1, 5)).toBe(5);
    expect(velocidadValida("10", 5)).toBe(5);
    expect(velocidadValida(Number.NaN, 5)).toBe(5);
  });

  it("cambia los IDs por corrida sin tocar textos ni horas", () => {
    const paso = e.pasos.find((p) => p.tipo === "senal" && p.senal.fuente_raiz !== p.senal.id)!;
    if (paso.tipo !== "senal") throw new Error("falta un eco");
    const s = senalDeCorrida(paso.senal, 2);
    expect(s.id).toBe(conCorrida(paso.senal.id, 2));
    expect(s.fuente_raiz).toBe(conCorrida(paso.senal.fuente_raiz, 2));
    expect(s.extracto).toBe(paso.senal.extracto);
    expect(s.recibida_en).toBe(paso.senal.recibida_en);
    expect(s.simulada).toBe(true);
    expect(s.id).toMatch(/^[a-z0-9_-]+$/);
  });

  it("ignora un schedule de otra corrida, de otro paso o sin correr", () => {
    const estado = { estado: "corriendo" as const, paso: 3 };
    expect(pasoVigente({ corrida: 2, paso: 3 }, estado, { corrida: 2 })).toBe(true);
    expect(pasoVigente({ corrida: 1, paso: 3 }, estado, { corrida: 2 })).toBe(false);
    expect(pasoVigente({ corrida: 2, paso: 2 }, estado, { corrida: 2 })).toBe(false);
    expect(pasoVigente({ corrida: 2, paso: 3 }, { ...estado, estado: "pausado" }, { corrida: 2 })).toBe(false);
    expect(pasoVigente(undefined, estado, { corrida: 2 })).toBe(false);
  });

  it("reintenta una decisión sin propuesta y después la salta", () => {
    expect(trasDecisionFallida(0, 2)).toBe("reintentar");
    expect(trasDecisionFallida(1, 2)).toBe("reintentar");
    expect(trasDecisionFallida(2, 2)).toBe("saltar");
  });
});

describe("carga de escenarios", () => {
  const r2 = (contenido: Record<string, unknown>) => ({
    get: async (clave: string) =>
      Object.hasOwn(contenido, clave) ? ({ json: async () => contenido[clave] } as unknown as R2ObjectBody) : null,
  });

  it("en replay usa el empaquetado sin tocar R2", async () => {
    let lecturas = 0;
    const archivo = { get: async () => (lecturas++, null) };
    const e = await cargarEscenario({ MODO: "replay", ARCHIVO: archivo }, ESCENARIO_PRINCIPAL);
    expect(e.id).toBe(ESCENARIO_PRINCIPAL);
    expect(lecturas).toBe(0);
  });

  it("en vivo prefiere R2 y valida lo que lee", async () => {
    const principal = ESCENARIOS_EMPAQUETADOS[ESCENARIO_PRINCIPAL] as Escenario;
    const cambiado = { ...principal, nombre: "Desde R2" };
    const e = await cargarEscenario(
      { MODO: "vivo", ARCHIVO: r2({ [claveEscenario(ESCENARIO_PRINCIPAL)]: cambiado }) },
      ESCENARIO_PRINCIPAL,
    );
    expect(e.nombre).toBe("Desde R2");

    await expect(
      cargarEscenario({ MODO: "vivo", ARCHIVO: r2({ [claveEscenario("roto")]: { id: "roto" } }) }, "roto"),
    ).rejects.toThrow(/no válido/);
  });

  it("rechaza IDs inseguros y escenarios que no existen", async () => {
    expect(idEscenarioValido("../cache/x")).toBe(false);
    expect(idEscenarioValido("las-condes-vitacura")).toBe(true);
    await expect(cargarEscenario({ MODO: "replay" }, "../secreto")).rejects.toThrow(/no válido/);
    await expect(cargarEscenario({ MODO: "replay" }, "no-existe")).rejects.toThrow(/No existe/);
  });
});

describe("caché empaquetada", () => {
  it("tiene claves <servicio>/<sha256>", () => {
    for (const clave of Object.keys(CACHE_EMPAQUETADA)) {
      expect(clave).toMatch(/^(jev|llm|hackapi|elevenlabs)\/[0-9a-f]{64}$/);
    }
  });

  it("guarda respuestas del LLM con JSON válido y respuestas de Jev con answers", () => {
    for (const [clave, valor] of Object.entries(CACHE_EMPAQUETADA)) {
      if (clave.startsWith("llm/")) {
        const v = valor as { texto: string };
        expect(() => JSON.parse(v.texto), clave).not.toThrow();
      }
      if (clave.startsWith("jev/")) expect((valor as { answers?: unknown }).answers, clave).toBeTruthy();
    }
  });
});

describe("la caché calza con lo que pide el replay", () => {
  // Si falla: cambió el prompt del copiloto, la Señal de la llamada, las preguntas de Jev o un
  // escenario. Regenera con `bun scripts/grabar-cache.ts`.
  it("el copiloto y la clasificación de apertura salen de la caché, sin red", async () => {
    const { extraerDatos } = await import("../src/copiloto/extraer");
    const { agregarSegmento, construirSenal, LIMITES_COPILOTO, nuevaLlamada, textos } = await import("../src/copiloto/llamada");
    const { listaParaSenal } = await import("../src/copiloto/preguntas");
    const { clasificarApertura } = await import("../src/orquestador/clasificar");
    const { idLlamada } = await import("../src/replay/linea");

    const env = { MODO: "replay" as const, LLM_MODEL: "inkling-2-mini" };
    for (const e of ESCENARIOS) {
      for (const [indice, paso] of e.pasos.entries()) {
        if (paso.tipo !== "llamada") continue;
        let llamada = nuevaLlamada({
          id: conCorrida(idLlamada(e.id, indice), 3),
          central: paso.central,
          t: horaSimulada(e.inicio, paso.segundo),
          simulada: true,
        });
        let primera = null;
        for (const s of paso.segmentos) {
          const t = horaSimulada(e.inicio, paso.segundo + s.segundo);
          llamada = agregarSegmento(llamada, s.texto, t);
          const r = await extraerDatos(env, textos(llamada), { max_tokens: LIMITES_COPILOTO.max_tokens_salida });
          expect(r.origen, `${e.id}: "${s.texto}"`).toBe("cache");
          if (!primera && listaParaSenal(r.datos)) primera = await construirSenal({ llamada, datos: r.datos, n: 0, t });
        }
        expect(primera, e.id).not.toBeNull();
        const apertura = await clasificarApertura(env, [primera!]);
        expect(apertura.origen, e.id).toBe("cache");
        expect(apertura.clasificacion.tipo).toBe("robo_vehiculo");
      }
    }
  });
});

describe("replay seguro", () => {
  it("no corre con MODO vivo salvo que la config lo permita", () => {
    expect(replayBloqueado("vivo", false)).toContain("MODO");
    expect(replayBloqueado("vivo", true)).toBeNull();
    expect(replayBloqueado("replay", false)).toBeNull();
  });

  it("pausar mientras se inyecta avanza el paso hecho sin programar el siguiente", () => {
    const payload = { corrida: 2, paso: 4 };
    expect(trasInyectar(payload, { estado: "corriendo", paso: 4 }, { corrida: 2 }, true)).toBe("seguir");
    expect(trasInyectar(payload, { estado: "pausado", paso: 4 }, { corrida: 2 }, true)).toBe("avanzar_sin_programar");
    // Una decisión que no encontró su propuesta: reanudar la vuelve a intentar.
    expect(trasInyectar(payload, { estado: "pausado", paso: 4 }, { corrida: 2 }, false)).toBe("ignorar");
    expect(trasInyectar(payload, { estado: "corriendo", paso: 4 }, { corrida: 3 }, true)).toBe("ignorar");
    expect(trasInyectar(payload, { estado: "corriendo", paso: 5 }, { corrida: 2 }, true)).toBe("ignorar");
  });
});
