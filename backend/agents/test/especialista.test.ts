// Pruebas de los especialistas: roles, privacidad, reglas, auditor y el trabajo con el LLM y
// Jev simulados por la caché. Dueño: playbook. Sin red: el LLM se graba una vez con un fetch
// falso (modo vivo) y luego se repite desde la caché (modo replay).

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConsultaInvestigacion, Expediente, Hallazgo, Senal } from "../src/contrato";
import { auditarAfirmaciones, datosDuros, MARCA_SIN_RESPALDO, partirFrases, respaldadaPorReglas } from "../src/especialistas/auditor";
import { duracionASegundos } from "../src/especialistas/expediente";
import { bucleHerramientas } from "../src/clientes/llm";
import { z } from "zod";
import { limpiarDatos, limpiarTexto, tieneDatosPersonales } from "../src/especialistas/privacidad";
import { hallazgosPorReglas } from "../src/especialistas/reglas";
import { normalizarRol, promptSistema, ROLES, ROLES_ESPECIALISTA } from "../src/especialistas/roles";
import { aHallazgo, resolverComuna, tiempoPorDistancia, trabajar, type DependenciasTrabajo } from "../src/especialistas/trabajo";

// ─── Fixtures ────────────────────────────────────────────────────────────────

const T0 = "2026-12-06T21:04:00.000Z";

// Copia de EXPEDIENTE_VACIO: src/agentes/** importa "agents", que no corre en Node.
const EXPEDIENTE_VACIO: Expediente = {
  incidente: null,
  senales: [],
  razones_union: {},
  prediccion: null,
  zona: null,
  plan: null,
  puntos: [],
  propuestas: [],
  decisiones: [],
  hallazgos: [],
  consultas: [],
  mensajes: [],
  avisos: [],
  sin_cobertura: [],
  especialistas: [],
  unidades: [],
  ultimo_seq: 0,
  t: null,
};

function senal(id: string, extra: Partial<Senal> = {}): Senal {
  return {
    id,
    puerta: "monitoreo",
    fuente: "x",
    url: null,
    extracto: "Portonazo en Av. Kennedy, auto gris huye al poniente",
    comuna: "13114",
    comunas_posibles: [],
    lat: -33.4,
    lon: -70.57,
    ocurrio_en: T0,
    recibida_en: T0,
    confianza: 0.6,
    fuente_raiz: id,
    clasificacion: null,
    datos: {
      tipo: "robo_vehiculo",
      arma: null,
      vehiculo: { marca_modelo: "Toyota Yaris", color: "gris", patente: "BBCL12", descripcion: null },
      ocupantes: 2,
      huida: { direccion: "poniente", punto: "Av. Kennedy", lat: -33.4, lon: -70.57, hora: T0 },
      lugar: "Av. Kennedy con Manquehue",
      incertidumbre: [],
    },
    simulada: true,
    ...extra,
  };
}

function expediente(senales: Senal[]): Expediente {
  return {
    ...EXPEDIENTE_VACIO,
    incidente: {
      id: "inc_prueba",
      version: 3,
      estado: "abierto",
      tipo: "robo_vehiculo",
      gravedad: 4,
      prioridad: "alta",
      arma: false,
      vehiculo: { marca_modelo: "Toyota Yaris", color: "gris", patente: "BBCL12", descripcion: null },
      huida: { direccion: "poniente", punto: "Av. Kennedy", lat: -33.4, lon: -70.57, hora: T0 },
      comuna_actual: "13114",
      ruta_probable: null,
      senales: senales.map((s) => s.id),
      procedencia: {},
      centrales: [{ central: "municipal-13114", motivo: "origen", sumada_en: T0, no_confirmado: false, unidades: [] }],
      origen: "llamada",
      fuentes_independientes: 2,
      abierto_en: T0,
      actualizado_en: T0,
      cerrado_en: null,
      playbook_id: null,
      simulada: true,
    },
    senales,
    t: T0,
  };
}

/** R2 en memoria, para la caché. */
function r2Falso() {
  const datos = new Map<string, string>();
  return {
    datos,
    get: async (k: string) => (datos.has(k) ? { json: async () => JSON.parse(datos.get(k)!) } : null),
    put: async (k: string, v: string) => {
      datos.set(k, v);
    },
  };
}

/** Respuesta OpenAI-compatible con un texto. */
function respuestaLLM(texto: string): Response {
  return Response.json({ model: "inkling-2-mini", choices: [{ message: { content: texto } }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
}

function dependencias(e: Expediente, env: DependenciasTrabajo["env"]) {
  const consultas: ConsultaInvestigacion[] = [];
  const hallazgos: Hallazgo[] = [];
  const deps: DependenciasTrabajo = {
    env,
    expediente: async () => e,
    registrarConsulta: async (c) => {
      consultas.push(c);
    },
    entregarHallazgo: async (h) => {
      hallazgos.push(h);
    },
    pedirEspecialista: async (p) => `${p.incidente_id}--${p.rol}`,
    busquedaDirigida: async () => "ing_prueba",
    alHilo: () => {},
    debeParar: () => false,
    ahora: () => T0,
    simulada: true,
  };
  return { deps, consultas, hallazgos };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// ─── Pruebas ─────────────────────────────────────────────────────────────────

describe("roles", () => {
  it("hay 14 roles con prompt, herramientas y plazo", () => {
    expect(ROLES_ESPECIALISTA).toHaveLength(14);
    for (const rol of ROLES_ESPECIALISTA) {
      expect(ROLES[rol].rol).toBe(rol);
      expect(rol).toMatch(/^[a-z_]+$/);
      expect(ROLES[rol].herramientas).toContain("registrar_hallazgo");
      expect(duracionASegundos(ROLES[rol].plazo)).toBeGreaterThan(0);
    }
  });

  it("entiende nombres con tildes y espacios", () => {
    expect(normalizarRol("Zona de búsqueda")).toBe("zona_busqueda");
    expect(normalizarRol("Intercepción")).toBe("intercepcion");
    expect(normalizarRol("especialista:patente")).toBe("patente");
    expect(normalizarRol("astrologo")).toBeNull();
  });

  it("el prompt prohíbe datos personales y pide evidencia", () => {
    const p = promptSistema("contradictor", "¿Qué no calza?");
    expect(p).toContain("Contradictor");
    expect(p).toContain("RUT");
    expect(p).toContain("evidencia por ID");
  });
});

describe("privacidad", () => {
  it("quita RUT, teléfonos, correos, cuentas y nombres con tratamiento", () => {
    const t = limpiarTexto(
      "Don Juan Pérez (12.345.678-9) llamó del +56 9 8765 4321, correo a@b.cl, según @vecino123. Auto BBCL12 por Av. Kennedy.",
    );
    expect(t).not.toMatch(/Juan|12\.345|8765|a@b|vecino123/);
    expect(t).toContain("BBCL12");
    expect(t).toContain("Av. Kennedy");
    expect(tieneDatosPersonales("Auto gris al poniente a las 21:04")).toBe(false);
  });

  it("quita el nombre que viene con contexto y el teléfono fijo o dictado en grupos", () => {
    expect(limpiarTexto("La víctima es Juana Pérez Soto, su fono 9 8765 4321")).toBe("La víctima es [persona], su fono [teléfono omitido]");
    expect(limpiarTexto("llamó don Pedro González al 22 345 6789")).toBe("llamó [persona] al [teléfono omitido]");
    expect(limpiarTexto("Soy Ana Rojas, el denunciante: Luis Mora, mi nombre es Rosa")).toBe("Soy [persona], el denunciante: [persona], mi nombre es [persona]");
    expect(limpiarTexto("fono 9 876 543 21 o 2-345-6789")).toBe("fono [teléfono omitido] o [teléfono omitido]");
  });

  it("no toca calles, marcas, fechas ni folios", () => {
    for (const t of [
      "Portonazo en Kennedy con Manquehue, Las Condes",
      "Toyota Yaris gris por Av. Kennedy 9001",
      "Seguridad Ciudadana de Lo Barnechea en Alto Las Condes",
      "folio 20261206 a las 21:30, la víctima está herida",
    ]) {
      expect(limpiarTexto(t)).toBe(t);
    }
  });

  it("limpia objetos y quita claves de personas", () => {
    expect(limpiarDatos({ rut: "1-9", texto: "fono 912345678", n: 3 })).toEqual({ texto: "fono [teléfono omitido]", n: 3 });
  });
});

describe("hallazgos por reglas", () => {
  it("patente: una patente es un dato con evidencia", () => {
    const [h] = hallazgosPorReglas("patente", expediente([senal("sen_a"), senal("sen_b")]));
    expect(h).toMatchObject({ tipo: "dato", evidencia: ["sen_a", "sen_b"] });
  });

  it("patente: dos patentes distintas son una contradicción", () => {
    const b = senal("sen_b");
    b.datos!.vehiculo!.patente = "XYZW99";
    const [h] = hallazgosPorReglas("patente", expediente([senal("sen_a"), b]));
    expect(h.tipo).toBe("contradiccion");
  });

  it("contradictor: marca colores distintos y ecos de una misma raíz", () => {
    const b = senal("sen_b", { fuente_raiz: "sen_a" });
    b.datos!.vehiculo!.color = "rojo";
    const hs = hallazgosPorReglas("contradictor", expediente([senal("sen_a"), b]));
    expect(hs.map((h) => h.tipo)).toEqual(["contradiccion", "descarte"]);
  });

  it("sin datos, el hallazgo es una pregunta (no inventa)", () => {
    const [h] = hallazgosPorReglas("triangulacion", expediente([senal("sen_a")]));
    expect(h.tipo).toBe("pregunta");
  });

  it("reventa nunca es una alerta: es revisión humana", () => {
    const [h] = hallazgosPorReglas("reventa", expediente([senal("sen_a")]));
    expect(h.tipo).toBe("pregunta");
    expect(h.texto).toContain("Revisión humana");
  });
});

describe("utilidades", () => {
  it("duraciones de Workflows a segundos", () => {
    expect(duracionASegundos("90 seconds")).toBe(90);
    expect(duracionASegundos("2 minutes")).toBe(120);
    expect(duracionASegundos("1 hour")).toBe(3600);
    expect(duracionASegundos("pronto", 7)).toBe(7);
  });

  it("resuelve comunas por código o nombre parcial sin tildes", () => {
    expect(resolverComuna("13132")).toBe("13132");
    expect(resolverComuna("las condes")).toBe("13114");
    expect(resolverComuna("nunoa")).toBe("13120");
    expect(resolverComuna("san")).toBeNull(); // ambigua
  });

  it("el tiempo por distancia dice su fuente", () => {
    const r = tiempoPorDistancia({ lat: -33.4, lon: -70.57 }, { lat: -33.41, lon: -70.6 });
    expect(r.segundos).toBeGreaterThan(0);
    expect(r.fuente).toContain("D20");
  });

  it("aHallazgo deja solo evidencia conocida y baja a pregunta un dato sin evidencia", async () => {
    const ctx = { incidente_id: "inc_prueba", rol: "huida", indice: 0, conocidos: new Set(["sen_a"]), ahora: T0, simulada: true };
    const con = await aHallazgo({ tipo: "dato", texto: "x", datos: {}, evidencia: ["sen_a", "sen_inventada"], confianza: 0.9 }, ctx);
    expect(con.evidencia).toEqual(["sen_a"]);
    const sin = await aHallazgo({ tipo: "dato", texto: "y", datos: {}, evidencia: ["sen_inventada"], confianza: 0.9 }, ctx);
    expect(sin).toMatchObject({ tipo: "pregunta", confianza: 0.2 });
    expect(sin.texto).toContain("Sin evidencia");
    expect(await aHallazgo({ tipo: "dato", texto: "x", datos: {}, evidencia: ["sen_a"], confianza: 0.9 }, ctx)).toMatchObject({ id: con.id });
  });
});

describe("trabajo de un especialista", () => {
  it("en replay sin caché no llama a la red y entrega hallazgos por reglas", async () => {
    const fetchFalso = vi.fn(async () => {
      throw new Error("no debe llamar a la red");
    });
    vi.stubGlobal("fetch", fetchFalso);
    const e = expediente([senal("sen_a"), senal("sen_b")]);
    const { deps, hallazgos } = dependencias(e, { MODO: "replay" });
    const r = await trabajar({ incidente_id: "inc_prueba", rol: "huida", pregunta: "¿Hacia dónde?", plazo: "2 minutes" }, deps);
    expect(fetchFalso).not.toHaveBeenCalled();
    expect(r.origen).toBe("fallback");
    expect(hallazgos[0]).toMatchObject({ especialista: "huida", tipo: "dato", datos: { direccion: "poniente" } });
  });

  it("graba en vivo (LLM y Jev) y repite igual en replay desde la caché", async () => {
    const r2 = r2Falso();
    const e = expediente([senal("sen_a")]);
    const guion = [
      JSON.stringify({ herramienta: "jev_noul", argumentos: { afirmacion: "El auto huyó al poniente por Av. Kennedy" } }),
      JSON.stringify({
        final: {
          hallazgos: [
            {
              tipo: "dato",
              texto: "Huida al poniente por Av. Kennedy. Testigo al 9 8765 4321.",
              datos: { direccion: "poniente" },
              evidencia: ["sen_a", "sen_inventada"],
              confianza: 0.8,
            },
          ],
        },
      }),
    ];
    let turno = 0;
    vi.stubGlobal("fetch", vi.fn(async () => respuestaLLM(guion[turno++])));
    const ai = { run: vi.fn(async () => ({ answers: { q: { noul: 0.83 } } })) };
    const envVivo = { MODO: "vivo" as const, ARCHIVO: r2 as never, AI: ai as never, LLM_BASE_URL: "https://llm.test/v1", LLM_API_KEY: "k" };
    const pedido = { incidente_id: "inc_prueba", rol: "huida", pregunta: "¿Hacia dónde huyó?", plazo: "2 minutes" };

    const vivo = dependencias(e, envVivo);
    const r1 = await trabajar(pedido, vivo.deps);
    expect(r1.origen).toBe("red");
    expect(ai.run).toHaveBeenCalledTimes(1);
    expect(vivo.consultas[0]).toMatchObject({ herramienta: "jev.noul", resumen_resultado: "p = 0.83 (red)" });
    const h = vivo.hallazgos[0];
    expect(h.texto).not.toContain("8765");
    expect(h.evidencia).toEqual(["sen_a"]);
    expect(r1.turnos).toBe(2);

    // Replay: sin red. Todo sale de la caché grabada.
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("sin red"))));
    const replay = dependencias(e, { MODO: "replay", ARCHIVO: r2 as never });
    const r2do = await trabajar(pedido, replay.deps);
    expect(r2do.origen).toBe("cache");
    expect(replay.hallazgos).toEqual(vivo.hallazgos);
    expect(replay.consultas[0].resumen_resultado).toBe("p = 0.83 (cache)");
  });

  it("un rol desconocido responde con una pregunta, sin LLM", async () => {
    const { deps, hallazgos } = dependencias(expediente([senal("sen_a")]), { MODO: "replay" });
    const r = await trabajar({ incidente_id: "inc_prueba", rol: "adivino", pregunta: "¿Quién fue?", plazo: "1 minute" }, deps);
    expect(r.origen).toBe("fallback");
    expect(hallazgos[0].tipo).toBe("pregunta");
  });
});

describe("auditor de afirmaciones", () => {
  const e = expediente([senal("sen_a")]);

  it("parte frases y saca datos duros", () => {
    expect(partirFrases("Uno. Dos!\nTres")).toEqual(["Uno.", "Dos!", "Tres"]);
    expect(datosDuros("Auto gris BBCL12 al nororiente en 4 min").palabras).toEqual(["bbcl12", "gris", "nororiente"]);
  });

  it("por reglas: respalda lo que está en el expediente y marca lo que no", () => {
    expect(respaldadaPorReglas("Un auto gris huyó al poniente.", e).ok).toBe(true);
    expect(respaldadaPorReglas("El auto es rojo.", e).ok).toBe(false);
    expect(respaldadaPorReglas("Según sen_a, hubo un robo.", e).ok).toBe(true);
  });

  it("sin LLM marca con reglas; con LLM no acepta IDs inventados", async () => {
    const sinLLM = await auditarAfirmaciones({ MODO: "replay" }, "Auto gris al poniente. Eran 5 personas.", e);
    expect(sinLLM.sin_respaldo).toBe(1);
    expect(sinLLM.texto_marcado).toContain(`${MARCA_SIN_RESPALDO} Eran 5 personas.`);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respuestaLLM(JSON.stringify({ frases: [{ indice: 0, respaldada: true, evidencia: ["sen_a"] }, { indice: 1, respaldada: true, evidencia: ["sen_x"] }] })),
      ),
    );
    const conLLM = await auditarAfirmaciones(
      { MODO: "vivo", LLM_BASE_URL: "https://llm.test/v1", LLM_API_KEY: "k" },
      "Auto gris al poniente. Eran 5 personas.",
      e,
    );
    expect(conLLM.frases.map((f) => f.respaldada)).toEqual([true, false]);
    expect(conLLM.origen).toBe("red");
  });
});

describe("freno del bucle del LLM", () => {
  it("si el especialista se detiene, el bucle no pide otro turno", async () => {
    const pedidos = vi.fn(async () => respuestaLLM(JSON.stringify({ herramienta: "mirar", argumentos: {} })));
    vi.stubGlobal("fetch", pedidos);
    let detenido = false;
    const r = await bucleHerramientas(
      { MODO: "vivo", LLM_BASE_URL: "https://llm.test/v1", LLM_API_KEY: "k" },
      {
        sistema: "prueba",
        usuario: "prueba",
        herramientas: {
          mirar: {
            descripcion: "mira",
            argumentos: z.object({}),
            ejecutar: async () => {
              detenido = true;
              return { ok: true };
            },
          },
        },
        esquemaFinal: z.object({ listo: z.boolean() }),
        fallback: () => ({ listo: false }),
        debeParar: () => detenido,
      },
    );
    expect(pedidos).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ origen: "fallback", error: "detenido", valor: { listo: false } });
  });
});
