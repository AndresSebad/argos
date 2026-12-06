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
  eventoReplay,
  expandir,
  finDelAvance,
  horaCorta,
  horaSimulada,
  segundoDeHora,
  senalDeCorrida,
  replayBloqueado,
  textoAccion,
  trasDecisionFallida,
} from "../src/replay/linea";
import { centralDesdeMcp, escenarioDesdeMcp } from "../src/replay/mcp";
import { comunaDe } from "../src/tactico";
import escenarioMcp from "../../mcp/src/escenarios/las-condes-vitacura.json";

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
            // De treg solo X (D31). Fiscalía y Transporte no son treg. Terreno: un móvil ve el
            // auto (simulado, como el del mundo vivo).
            expect(["x", "fiscalia", "transporte", "llamada", "terreno"]).toContain(p.senal.fuente);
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

  it("escribe la hora corta HH:MM:SS en la zona del inicio", () => {
    expect(horaCorta("2026-12-05T21:04:00-03:00", 0)).toBe("21:04:00");
    expect(horaCorta("2026-12-05T21:04:00-03:00", 150)).toBe("21:06:30");
    expect(horaCorta("2026-12-05T23:59:30-03:00", 45)).toBe("00:00:15");
  });

  it("D22: pasa una hora HH:MM:SS a segundo del escenario", () => {
    const inicio = "2026-12-05T21:04:00-03:00";
    expect(segundoDeHora(inicio, "21:04:00")).toBe(0);
    expect(segundoDeHora(inicio, "21:06:30")).toBe(150);
    expect(segundoDeHora(inicio, " 21:09 ")).toBe(300);
    expect(segundoDeHora(inicio, "2026-12-05T21:05:00-03:00")).toBe(60);
    // Cruza la medianoche: 00:00:15 es del día siguiente.
    expect(segundoDeHora("2026-12-05T23:59:30-03:00", "00:00:15")).toBe(45);
    for (const mala of ["", "ayer", "25:00:00", "21:61", "21:04:99", "9"]) expect(segundoDeHora(inicio, mala), mala).toBeNull();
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

  it("reintenta una decisión sin propuesta y después la salta", () => {
    expect(trasDecisionFallida(0, 2)).toBe("reintentar");
    expect(trasDecisionFallida(1, 2)).toBe("reintentar");
    expect(trasDecisionFallida(2, 2)).toBe("saltar");
  });
});

describe("D22: avanzar evento a evento", () => {
  const e = ESCENARIOS.find((x) => x.id === ESCENARIO_PRINCIPAL)!;
  const acciones = expandir(e);

  it("sin hora avanza el siguiente evento, con todas las acciones de su segundo", () => {
    // El segundo 0 tiene "llamada.iniciar" y el primer trozo de la transcripción.
    const fin = finDelAvance(acciones, 0, null);
    expect(acciones.slice(0, fin).map((a) => a.tipo)).toEqual(["llamada.iniciar", "llamada.texto"]);
    expect(acciones[fin].segundo).toBeGreaterThan(0);
    // El siguiente es un solo trozo de la llamada.
    expect(finDelAvance(acciones, fin, null)).toBe(fin + 1);
  });

  it("con hora avanza todo lo pendiente hasta esa hora, sin pasarla", () => {
    const hasta = segundoDeHora(e.inicio, "21:06:30")!;
    const fin = finDelAvance(acciones, 0, hasta);
    expect(acciones.slice(0, fin).every((a) => a.segundo <= hasta)).toBe(true);
    expect(acciones[fin].segundo).toBeGreaterThan(hasta);
    expect(acciones[fin - 1]).toMatchObject({ tipo: "senal", segundo: 150 });
  });

  it("no retrocede: una hora pasada no avanza", () => {
    const fin = finDelAvance(acciones, 0, segundoDeHora(e.inicio, "21:06:30")!);
    expect(finDelAvance(acciones, fin, 0)).toBe(fin);
    expect(finDelAvance(acciones, acciones.length, null)).toBe(acciones.length);
  });

  it("recorre el escenario entero evento a evento, siempre igual", () => {
    const recorrer = () => {
      const pasos: number[] = [];
      for (let paso = 0; paso < acciones.length; paso = finDelAvance(acciones, paso, null)) pasos.push(paso);
      return pasos;
    };
    const una = recorrer();
    expect(una).toEqual(recorrer());
    expect(new Set(una.map((p) => acciones[p].segundo)).size).toBe(una.length);
  });

  it("describe cada evento con su hora y una frase corta", () => {
    const ev = eventoReplay(acciones, 0, e.inicio)!;
    expect(ev).toMatchObject({ paso: 0, hora: "21:04:00", t: "2026-12-05T21:04:00-03:00", tipo: "llamada.iniciar" });
    expect(eventoReplay(acciones, acciones.length, e.inicio)).toBeNull();
    for (const a of acciones) expect(textoAccion(a).length).toBeGreaterThan(0);
    const senal = acciones.find((a) => a.tipo === "senal")!;
    expect(textoAccion(senal)).toContain("simulada");
  });
});

describe("D22: formato del escenario", () => {
  const principal = ESCENARIOS_EMPAQUETADOS[ESCENARIO_PRINCIPAL] as Escenario;

  it("acepta la hora HH:MM:SS de cada paso y de cada trozo de la llamada si calza", () => {
    const e = validarEscenario(principal);
    for (const p of e.pasos) {
      if (p.hora) expect(p.hora).toBe(horaCorta(e.inicio, p.segundo));
      if (p.tipo === "llamada") for (const s of p.segmentos) if (s.hora) expect(s.hora).toBe(horaCorta(e.inicio, p.segundo + s.segundo));
    }
  });

  it("rechaza una hora que no calza con el segundo", () => {
    const pasos = principal.pasos.map((p, i) => (i === 1 ? { ...p, hora: "21:00:00" } : p));
    expect(() => validarEscenario({ ...principal, pasos })).toThrow(/no calza/);
    const llamada = principal.pasos[0];
    if (llamada.tipo !== "llamada") throw new Error("el primer paso es la llamada");
    const segmentos = llamada.segmentos.map((s, i) => (i === 1 ? { ...s, hora: "21:04:01" } : s));
    expect(() => validarEscenario({ ...principal, pasos: [{ ...llamada, segmentos }, ...principal.pasos.slice(1)] })).toThrow(/no calza/);
  });

  it("valida la verdad: un segundo por punto, en orden", () => {
    const verdad = principal.verdad!;
    expect(() => validarEscenario({ ...principal, verdad: { ...verdad, segundos: verdad.segundos.slice(1) } })).toThrow(/Un segundo por cada punto/);
    const desordenados = [...verdad.segundos].reverse();
    expect(() => validarEscenario({ ...principal, verdad: { ...verdad, segundos: desordenados } })).toThrow(/creciente/);
    const { verdad: _sin, ...sinVerdad } = principal;
    expect(() => validarEscenario(sinVerdad)).not.toThrow();
  });
});

describe("verdad del escenario principal", () => {
  const e = ESCENARIOS.find((x) => x.id === ESCENARIO_PRINCIPAL)!;
  const v = e.verdad!;
  const RAD = Math.PI / 180;
  const metros = (a: number[], b: { lat: number; lon: number }) =>
    Math.hypot((a[0] - b.lon) * RAD * 6_371_000 * Math.cos(b.lat * RAD), (a[1] - b.lat) * RAD * 6_371_000);
  /** Punto de la verdad en el segundo `s` (interpolado). */
  const enSegundo = (s: number): number[] => {
    const i = v.segundos.findIndex((x) => x >= s);
    if (i <= 0) return v.polilinea[Math.max(0, i)];
    const f = (s - v.segundos[i - 1]) / (v.segundos[i] - v.segundos[i - 1] || 1);
    const [a, b] = [v.polilinea[i - 1], v.polilinea[i]];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };

  it("existe, dice su fuente y empieza en el portonazo", () => {
    expect(v.fuente).toContain("OpenStreetMap");
    expect(v.segundos[0]).toBe(0);
    expect(v.polilinea.length).toBeGreaterThan(5);
  });

  it("pasa por cada avistamiento a su hora (a menos de 300 m)", () => {
    for (const p of e.pasos) {
      if (p.tipo !== "senal" || p.senal.lat === null || p.senal.lon === null || p.senal.fuente_raiz !== p.senal.id) continue;
      const s = (Date.parse(p.senal.ocurrio_en ?? p.senal.recibida_en) - Date.parse(e.inicio)) / 1000;
      expect(metros(enSegundo(s), { lat: p.senal.lat, lon: p.senal.lon }), p.senal.id).toBeLessThan(300);
    }
  });

  it("cruza de Las Condes a Vitacura", () => {
    expect(comunaDe(v.polilinea[0] as [number, number])).toBe("13114");
    expect(v.polilinea.some((c) => comunaDe(c as [number, number]) === "13132")).toBe(true);
  });
});

describe("el escenario principal es el del MCP (#50)", async () => {
  const mcp = escenarioMcp as typeof escenarioMcp & { replay: { pasos: unknown[]; verdad: unknown } };
  const e = await cargarEscenario({ MODO: "replay" }, ESCENARIO_PRINCIPAL);

  it("tiene el mismo id, inicio y fecha que el JSON del MCP", () => {
    expect(e.id).toBe(mcp.id);
    expect(e.nombre).toBe(mcp.nombre);
    expect(e.inicio).toBe(mcp.inicio);
    expect(e.inicio.slice(0, 10)).toBe(mcp.fecha);
  });

  it("la llamada es la del MCP, con la central del orquestador y su hora", () => {
    const llamadas = e.pasos.filter((p) => p.tipo === "llamada");
    expect(llamadas).toHaveLength(1);
    const [llamada] = llamadas;
    expect(llamada.central).toBe("municipal-13114");
    expect(llamada.segundo).toBe(mcp.llamada.segundo);
    expect(llamada.segmentos.map((s) => [s.segundo, s.texto])).toEqual(mcp.llamada.segmentos.map((s) => [s.segundo, s.texto]));
    expect(llamada.hora).toBe("21:04:00");
    expect(llamada.segmentos.at(-1)?.hora).toBe("21:04:28");
  });

  it("las unidades iniciales son las del MCP (mismas posiciones y estado)", () => {
    expect(e.unidades.map((u) => [u.id, u.lat, u.lon, u.estado])).toEqual(
      mcp.unidades.map((u) => [u.id.toLowerCase(), u.lat, u.lng, u.estado]),
    );
    for (const u of e.unidades) expect(u.actualizada_en).toBe(mcp.inicio);
    expect(e.unidades.find((u) => u.id === "vi-m04")).toMatchObject({ central: "municipal-13132", comuna: "13132", fuerza: "seguridad_municipal" });
    expect(e.unidades.find((u) => u.id === "cb-p1")).toMatchObject({ central: "carabineros", comuna: null, fuerza: "carabineros" });
  });

  it("los demás pasos y la ruta real vienen de la sección replay, con `demo` como `simulada` (D33)", () => {
    const comoContrato = JSON.parse(JSON.stringify(mcp.replay.pasos).replaceAll('"demo":true', '"simulada":true'));
    expect(e.pasos.filter((p) => p.tipo !== "llamada")).toEqual(comoContrato);
    expect(JSON.stringify(e.pasos)).not.toContain('"demo"');
    expect(e.verdad).toEqual(mcp.replay.verdad);
    // El avistamiento en terreno de #52: los tests del motor de rutas (#19) dependen de él.
    expect(e.pasos.some((p) => p.tipo === "senal" && p.senal.id === "sen_demo_lcv_t1" && p.hora === "21:10:45")).toBe(true);
  });

  it("falla claro si al JSON del MCP le falta algo o nombra otra central", () => {
    const { replay: _sinReplay, ...sinReplay } = mcp;
    expect(() => escenarioDesdeMcp(sinReplay)).toThrow(/sección replay/);
    const { llamada: _sinLlamada, ...sinLlamada } = mcp;
    expect(() => escenarioDesdeMcp(sinLlamada)).toThrow(/llamada/);
    expect(() => centralDesdeMcp("sc-providencia")).toThrow(/desconocida/);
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

});
