// Pruebas de los niveles de autonomía de Jev (D16) y de la tabla del mundo vivo (#43).
// Dueño: incidente. Sin red.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AUTONOMIA_MUNDO,
  confianzaGrupo,
  confianzaIncidente,
  nivelJev,
  quienDecideMundo,
  textoNivel,
  UMBRALES_AUTONOMIA,
  type AccionMundo,
} from "../src/autonomia";
import { CONFIG } from "../src/config";
import type { Propuesta } from "../src/contrato";
import { ACTORES } from "../src/eventos";
import { evaluarPropuesta } from "../src/incidente/reglas";
import { MARCA_CERCANA, proponerMasCercana } from "../src/mundo/cercana";
import { misionAlDecidir } from "../src/mundo/despacho";
import { planFinal } from "../src/mundo/final";
import { unidadDeMovil } from "../src/mundo/flota";
import { esPropuestaDelMundo, MARCA_REOBJETIVO, proponerReobjetivo } from "../src/mundo/reobjetivo";
import { asignarMision, liberar, liberarAutomatico, posicionMovil, quedarseEnEscena } from "../src/mundo/rondas";
import { distanciaM, largoM, puntoALo } from "../../shared/tactico/geo";
import {
  clienteSinMatriz,
  coord,
  decision,
  grafo,
  HORA,
  INC,
  incidente as incidenteMundo,
  INICIO,
  KM,
  MIN,
  movil,
  plan as planMundo,
  propuesta as propuestaMundo,
  punto,
  rutasDePrueba,
  T,
} from "./ayudas-mundo";

const fetchReal = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = vi.fn(() => {
    throw new Error("La prueba intentó usar la red.");
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = fetchReal;
});

const senal = (id: string, raiz: string, p: number | null, confianza = 0.4) => ({
  id,
  fuente_raiz: raiz,
  confianza,
  clasificacion:
    p === null
      ? null
      : { es_delito: p, tipo: null, tipo_p: null, gravedad: null, gravedad_p: null, arma_p: null, origen: "cache" as const },
});

describe("D16: niveles de autonomía", () => {
  it("usa los umbrales de la config: 0,8 y 0,5", () => {
    expect(CONFIG.autonomia.aviso_automatico).toBe(0.8);
    expect(CONFIG.autonomia.preguntar_operador).toBe(0.5);
    expect(UMBRALES_AUTONOMIA).toEqual({ aviso_automatico: 0.8, revision_humana: 0.5 });
  });

  it("clasifica cada P en su nivel, con los bordes incluidos arriba", () => {
    expect(nivelJev(0.8)).toBe("automatico");
    expect(nivelJev(0.99)).toBe("automatico");
    expect(nivelJev(0.7999)).toBe("senal");
    expect(nivelJev(0.5)).toBe("senal");
    expect(nivelJev(0.4999)).toBe("revision_humana");
    expect(nivelJev(0)).toBe("revision_humana");
  });

  it("sin P, revisión humana", () => {
    expect(nivelJev(null)).toBe("revision_humana");
    expect(nivelJev(undefined)).toBe("revision_humana");
    expect(nivelJev(Number.NaN)).toBe("revision_humana");
  });

  it("acepta umbrales configurables", () => {
    const u = { aviso_automatico: 0.9, revision_humana: 0.3 };
    expect(nivelJev(0.85, u)).toBe("senal");
    expect(nivelJev(0.35, u)).toBe("senal");
    expect(nivelJev(0.25, u)).toBe("revision_humana");
  });

  it("explica el nivel con coma decimal", () => {
    expect(textoNivel("automatico", 0.9)).toContain("0,90");
    expect(textoNivel("senal", 0.6)).toContain("no avisa solo");
    expect(textoNivel("revision_humana", null)).toContain("sin dato");
  });
});

describe("D16: confianza del incidente", () => {
  it("combina fuentes independientes y cuenta una copia una sola vez", () => {
    expect(confianzaGrupo([senal("a", "a", 0.6)])).toBeCloseTo(0.6);
    expect(confianzaGrupo([senal("a", "a", 0.6), senal("b", "b", 0.5)])).toBeCloseTo(0.8);
    // Un repost (misma raíz) no sube la confianza.
    expect(confianzaGrupo([senal("a", "a", 0.6), senal("a2", "a", 0.5)])).toBeCloseTo(0.6);
  });

  it("sin Jev usa la confianza de la señal (una llamada: 0,9)", () => {
    expect(confianzaGrupo([senal("l", "l", null, 0.9)])).toBeCloseTo(0.9);
  });

  it("solo cuenta las señales unidas al incidente", () => {
    const todas = [senal("a", "a", 0.6), senal("b", "b", 0.5), senal("c", "c", 0.99)];
    expect(confianzaIncidente(["a", "b"], todas)).toBeCloseTo(0.8);
  });
});

// ─── Mundo vivo (#43): cada fila de la tabla contra el código que la cumple ──

describe("mundo vivo: tabla de autonomía", () => {
  const unaMision = (id: string, rol: Propuesta["rol"]) =>
    asignarMision(grafo, movil(id), T, misionAlDecidir(propuestaMundo(id, { rol }), "confirmada")!);
  const ATRAPADO = { resultado: "atrapado" as const, unidad: "lc-r1", central: "municipal-13114", texto: "Simulado." };

  /** Lo que hace solo ocurre sin decisión; lo del operador no ocurre sin su confirmación. */
  const PRUEBAS: Record<AccionMundo, () => Promise<void> | void> = {
    ronda: () => {
      const m = movil("vi-r1");
      expect(m.mision).toBeNull();
      const a = posicionMovil(m, T);
      const b = posicionMovil(m, T + MIN);
      expect(a.fase).toBe("ronda");
      expect(distanciaM(coord(a), coord(b))).toBeGreaterThan(50);
    },
    volver_tras_atender: () => {
      const m = unaMision("lc-r2", "seguir");
      const mi = m.mision!;
      // Tras atender, vuelve y retoma la ronda sin que nadie decida.
      // (Vuelve al punto de su ronda más cercano: si el destino está sobre la ronda, ya está ahí.)
      expect(["vuelta", "ronda"]).toContain(posicionMovil(m, mi.atiende_hasta_ms + 1000).fase);
      expect(posicionMovil(m, mi.vuelta.hasta_ms + MIN).fase).toBe("ronda");
      // Tras el final, la que no queda en la escena vuelve sola.
      const plan = planFinal(ATRAPADO, [propuestaMundo("lc-r1"), propuestaMundo("lc-r2", { rol: "seguir" })]);
      expect(plan.vuelven.map((u) => u.unidad)).toEqual(["lc-r2"]);
      expect(liberarAutomatico(grafo, m, T + MIN, { incidente_id: INC }).volvio).toBe(true);
    },
    quedarse_en_escena: () => {
      const m = unaMision("lc-r1", "interceptar");
      expect(planFinal(ATRAPADO, [propuestaMundo("lc-r1")]).en_escena.map((u) => u.unidad)).toEqual(["lc-r1"]);
      const fija = quedarseEnEscena(m, T + MIN);
      expect(fija.mision!.en_escena).toBe(true);
      expect(posicionMovil(fija, m.mision!.ida.hasta_ms + 24 * HORA).fase).toBe("atencion");
    },
    liberar_interceptora: () => {
      const m = unaMision("lc-r1", "interceptar");
      const llegada = m.mision!.ida.hasta_ms;
      // Sola no sale: ni el regreso automático ni el paso del tiempo la mueven.
      expect(liberarAutomatico(grafo, m, llegada + MIN, { incidente_id: INC }).volvio).toBe(false);
      expect(posicionMovil(m, llegada + 24 * HORA).fase).toBe("atencion");
      // El operador la libera (CentralAgent.liberarMovil), o el sistema tras escena_s (MundoAgent.liberarEscena).
      expect(posicionMovil(liberar(grafo, m, llegada + MIN), llegada + MIN + 1000).fase).toBe("vuelta");
      expect(CONFIG.criminal.escena_s).toBeGreaterThan(0);
    },
    despachar: async () => {
      const r = await proponerMasCercana({
        incidente: { id: INC, version: 3, arma: false, simulada: true },
        destino: { lat: KM[1], lon: KM[0], nombre: "Kennedy con Manquehue" },
        unidades: [unidadDeMovil(movil("lc-r1"), T)!],
        propuestas: [],
        evidencia: ["sen_1"],
        ahora: INICIO,
        cliente: clienteSinMatriz,
      });
      expect(r.accion).toBe("proponer");
      if (r.accion !== "proponer") return;
      expect(r.propuesta).toMatchObject({ estado: "pendiente", autonomia: "veto" });
      expect(evaluarPropuesta(r.propuesta, incidenteMundo(), INC, ACTORES.playbook).resultado).toBe("ejecutar_con_veto");
      // Sin confirmación no hay misión: cambiarla no mueve a nadie fuera de la ventana de veto.
      expect(misionAlDecidir({ ...r.propuesta, autonomia: "aprobacion" }, "cambiada")).toBeNull();
      expect(misionAlDecidir(r.propuesta, "confirmada")).not.toBeNull();
      // Dentro de la ventana de veto, cambiarla ejecuta la versión cambiada.
      expect(misionAlDecidir(r.propuesta, "cambiada")).not.toBeNull();
    },
    reobjetivo: async () => {
      const rutas = await rutasDePrueba();
      const fin = (r: (typeof rutas)[number]) => r.polilinea[r.polilinea.length - 1];
      const [vieja, nueva] = rutas.flatMap((a) => rutas.filter((b) => distanciaM(fin(a), fin(b)) > 1000).map((b) => [a, b] as const))[0];
      const destino = puntoALo(nueva.polilinea, largoM(nueva.polilinea) * 0.7);
      const mision = propuestaMundo("lc-r1");
      const m = unaMision("lc-r1", "interceptar");
      const r = await proponerReobjetivo({
        incidente: { id: INC, simulada: true },
        plan: planMundo(rutas, nueva.id, [punto(nueva, "lc-r1", destino[1], destino[0])]),
        propuestas: [mision],
        decisiones: [decision(mision)],
        unidades: [unidadDeMovil(m, T + MIN)!],
        ruta_vista: fin(vieja),
        ahora: new Date(T + MIN).toISOString(),
      });
      expect(r.propuestas).toHaveLength(1);
      const p = r.propuestas[0];
      expect(p).toMatchObject({ estado: "pendiente", autonomia: "veto" });
      expect(evaluarPropuesta(p, incidenteMundo(), INC, ACTORES.playbook).resultado).toBe("ejecutar_con_veto");
      // Dentro de la ventana de veto, cambiarla ejecuta la versión cambiada.
      expect(misionAlDecidir(p, "cambiada")).not.toBeNull();
      // La unidad sigue yendo al punto viejo.
      expect(distanciaM(m.mision!.ida.geometria[m.mision!.ida.geometria.length - 1], destino)).toBeGreaterThan(150);
    },
  };

  it("tiene las filas del mundo vivo con quién decide", () => {
    expect(AUTONOMIA_MUNDO.map((f) => [f.accion, f.quien])).toEqual([
      ["ronda", "solo"],
      ["volver_tras_atender", "solo"],
      ["quedarse_en_escena", "solo"],
      ["liberar_interceptora", "solo"],
      ["despachar", "sistema_con_veto"],
      ["reobjetivo", "sistema_con_veto"],
    ]);
    expect(quienDecideMundo("reobjetivo")).toBe("sistema_con_veto");
    expect(quienDecideMundo("ronda")).toBe("solo");
  });

  it("el playbook no vence ni duplica lo que propone el mundo vivo", () => {
    expect(esPropuestaDelMundo({ motivo: `${MARCA_CERCANA}: lc-r1 llega en ~2 min` })).toBe(true);
    expect(esPropuestaDelMundo({ motivo: `${MARCA_REOBJETIVO}: la ruta cambió` })).toBe(true);
    expect(esPropuestaDelMundo({ motivo: "Plan táctico" })).toBe(false);
  });

  for (const fila of AUTONOMIA_MUNDO) {
    it(`${fila.accion}: ${fila.quien === "solo" ? "lo hace el sistema solo" : fila.quien === "sistema_con_veto" ? "se ejecuta tras la ventana de veto" : "espera al operador"}`, async () => {
      await PRUEBAS[fila.accion]();
    });
  }
});
