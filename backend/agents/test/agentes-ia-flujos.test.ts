// Pruebas del cableo de los agentes de IA en los flujos (T33, #51). Sin red: en replay todo sale
// por fallback; el modo vivo usa un fetch falso.
//
// Lo que se prueba en cada flujo:
// - el agente se llama solo donde corresponde (banda D16, desempate de Jev, plan);
// - el fallback deja el flujo igual que la regla o la heurística;
// - el agente no decide: no quita alertas, no cambia veredictos, no elige una ruta y sus
//   ajustes de asignación entran como propuestas pendientes con aprobación.

import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import type { AlertaVigia, Coordenada, Expediente, Incidente, Propuesta, ResumenIncidente, Senal, Unidad } from "../src/contrato";
import { narrarUnion } from "../src/orquestador/narrativa";
import { decidirSenal, type DepsRecepcion } from "../src/orquestador/recepcion";
import { razonUnion, evaluarUnion } from "../src/orquestador/union";
import { ajusteRutasDelAgente, ajustesAsignacion, aPropuestaMotor, propuestasDeAjustes } from "../src/playbooks/agentes-ia";
import { armarPlan } from "../src/playbooks/plan";
import { planTactico } from "../src/tactico";
import { conSegundaOpinion, enBandaSenal } from "../src/vigia/opinion";

const replay = { MODO: "replay" as const };

/** Env en vivo con un LLM falso que responde `contenido` y cuenta las llamadas. */
function vivo(contenido: string) {
  const env = { MODO: "vivo" as const, LLM_BASE_URL: "https://llm.falso", LLM_API_KEY: "k", llamadas: 0 };
  const fetch = (async () => {
    env.llamadas += 1;
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: contenido } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
    };
  }) as unknown as typeof globalThis.fetch;
  return { env, opciones: { fetch } };
}

const T0 = "2026-12-06T21:00:00-03:00";
const min = (m: number) => new Date(Date.parse(T0) + m * 60_000).toISOString();

function senal(id: string, esDelito: number, extra: Partial<Senal> = {}): Senal {
  return {
    id,
    puerta: "monitoreo",
    fuente: "x",
    url: null,
    extracto: `Portonazo en Kennedy (${id})`,
    comuna: "13114",
    comunas_posibles: [],
    lat: -33.4005,
    lon: -70.5672,
    ocurrio_en: T0,
    recibida_en: T0,
    confianza: 0.4,
    fuente_raiz: id,
    clasificacion: { es_delito: esDelito, tipo: "robo_vehiculo", tipo_p: 0.8, gravedad: 3, gravedad_p: 0.6, arma_p: null, origen: "fallback" },
    datos: null,
    simulada: true,
    ...extra,
  };
}

// ─── Vigía (T29) ─────────────────────────────────────────────────────────────

describe("vigía: segunda opinión en la banda de Jev (D16)", () => {
  const alerta = (senales: Senal[]): AlertaVigia => ({
    id: "alv_1",
    comuna: "13114",
    regla: "senal_sin_incidente",
    sector: "S1",
    tipo: "robo_vehiculo",
    senales: senales.map((s) => s.id),
    texto: "Señal sin incidente hace 30 min",
    emitida_en: T0,
    simulada: true,
  });

  it("solo entre 0,5 y 0,8 (P de las fuentes independientes)", () => {
    expect(enBandaSenal([senal("a", 0.6)])).toBe(true);
    expect(enBandaSenal([senal("a", 0.4)])).toBe(false); // revisión humana
    expect(enBandaSenal([senal("a", 0.85)])).toBe(false); // aviso automático
    expect(enBandaSenal([senal("a", 0.6), senal("b", 0.6)])).toBe(false); // 0,84: dos fuentes
    expect(enBandaSenal([senal("a", 0.6), senal("b", 0.6, { fuente_raiz: "a" })])).toBe(true); // eco: una fuente
    expect(enBandaSenal([])).toBe(false);
  });

  it("fuera de la banda no llama al agente y la alerta queda igual", async () => {
    const { env, opciones } = vivo('{"es_hecho":false,"justificacion":"ruido"}');
    const a = alerta([senal("a", 0.9)]);
    expect(await conSegundaOpinion(env, a, [senal("a", 0.9)], opciones)).toBe(a);
    expect(env.llamadas).toBe(0);
  });

  it("en replay (fallback) la alerta queda igual, sin opinión", async () => {
    const a = alerta([senal("a", 0.6)]);
    const r = await conSegundaOpinion(replay, a, [senal("a", 0.6)]);
    expect(r).toEqual(a);
    expect(r.segunda_opinion).toBeUndefined();
  });

  it("en vivo agrega la opinión y la alerta sale igual aunque diga ruido", async () => {
    const { env, opciones } = vivo('{"es_hecho":false,"justificacion":"Parece una celebración"}');
    const a = alerta([senal("a", 0.6)]);
    const r = await conSegundaOpinion(env, a, [senal("a", 0.6)], opciones);
    expect(env.llamadas).toBe(1);
    expect(r).toMatchObject({ ...a, segunda_opinion: { es_hecho: false, texto: "Parece una celebración", origen: "red", simulada: true } });
  });

  it("si el LLM falla, la alerta queda igual", async () => {
    const env = { MODO: "vivo" as const, LLM_BASE_URL: "https://llm.falso", LLM_API_KEY: "k" };
    const falla = (async () => {
      throw new Error("sin red");
    }) as unknown as typeof fetch;
    const a = alerta([senal("a", 0.6)]);
    expect(await conSegundaOpinion(env, a, [senal("a", 0.6)], { fetch: falla })).toEqual(a);
  });
});

// ─── Unión (T30) ─────────────────────────────────────────────────────────────

describe("unión: narrativa cuando Jev desempata", () => {
  const inc: ResumenIncidente = {
    id: "inc_1",
    version: 1,
    estado: "abierto",
    tipo: "robo_vehiculo",
    gravedad: 3,
    prioridad: "alta",
    arma: false,
    vehiculo: { marca_modelo: "Toyota Yaris", color: "gris", patente: null, descripcion: null },
    comuna_actual: "13114",
    lat: -33.4005,
    lon: -70.5672,
    ruta_probable: null,
    ultima_senal_en: T0,
    centrales: ["municipal-13114"],
    unidades_pedidas: [],
    origen: "llamada",
    fuentes_independientes: 1,
    simulada: true,
  };
  const ctx = { indice: [inc], registros: [] };
  // Sin coordenadas: la regla no decide (dudoso) y Jev desempata.
  const dudosa = senal("s", 0.8, { lat: null, lon: null, ocurrio_en: min(5) });

  const deps = (p: number, narrar?: DepsRecepcion["narrar"]) => {
    const d = { narraciones: 0, mismoHecho: async () => p } as DepsRecepcion & { narraciones: number };
    if (narrar)
      d.narrar = async (...args) => {
        d.narraciones += 1;
        return narrar(...args);
      };
    return d;
  };
  const narrativa = { texto: "Misma comuna y tipo, 5 min después", origen: "red" as const, simulada: true };

  it("con Jev a favor agrega la justificación; el veredicto y el texto de la regla no cambian", async () => {
    const sin = await decidirSenal(dudosa, ctx, deps(0.9));
    const d = deps(0.9, async () => narrativa);
    const con = await decidirSenal(dudosa, ctx, d);
    expect(d.narraciones).toBe(1);
    expect(con).toMatchObject({ accion: "unida", incidente_id: "inc_1", razon: { decidio: "jev", jev_p: 0.9, justificacion: narrativa } });
    if (con.accion !== "unida" || sin.accion !== "unida") throw new Error("debía unir");
    expect(con.texto).toBe(sin.texto);
    expect(con.razon.texto).toBe(sin.razon.texto);
    expect(sin.razon.justificacion).toBeUndefined();
  });

  it("con Jev en contra no narra ni une", async () => {
    const d = deps(0.2, async () => narrativa);
    expect((await decidirSenal(dudosa, ctx, d)).accion).toBe("en_espera");
    expect(d.narraciones).toBe(0);
  });

  it("si la regla decide, no narra", async () => {
    const d = deps(0.9, async () => narrativa);
    const plan = await decidirSenal(senal("s2", 0.8, { ocurrio_en: min(5) }), ctx, d);
    expect(plan).toMatchObject({ accion: "unida", razon: { decidio: "regla" } });
    expect(d.narraciones).toBe(0);
  });

  it("si el agente falla, la unión sigue con la razón de la regla", async () => {
    const plan = await decidirSenal(dudosa, ctx, deps(0.9, async () => {
      throw new Error("sin LLM");
    }));
    expect(plan).toMatchObject({ accion: "unida", razon: { decidio: "jev" } });
    if (plan.accion === "unida") expect(plan.razon.justificacion).toBeUndefined();
  });

  it("narrarUnion: null en replay (fallback); el texto del agente en vivo", async () => {
    const e = evaluarUnion(dudosa, inc);
    const razon = razonUnion(e, "jev", 0.9);
    expect(await narrarUnion(replay, dudosa, inc, razon)).toBeNull();
    const { env, opciones } = vivo('{"justificacion":"Llega 5 min después, misma comuna"}');
    expect(await narrarUnion(env, dudosa, inc, razon, opciones)).toEqual({
      texto: "Llega 5 min después, misma comuna",
      origen: "red",
      simulada: true,
    });
  });
});

// ─── Asignación (T31) ────────────────────────────────────────────────────────

describe("asignación: ajustes como propuestas con aprobación", () => {
  const propuesta = (id: string, unidad: string, central: string, nombre: string, lat: number): Propuesta => ({
    id,
    incidente_id: "inc_1",
    central,
    unidad,
    rol: "seguir",
    destino: { lat, lon: -70.57, nombre },
    ruta: [[-70.57, lat]],
    eta: 120,
    margen: 60,
    motivo: "heurística",
    evidencia: ["sen_1"],
    accion: "unidad.despachar",
    autonomia: "aprobacion",
    estado: "pendiente",
    version_plan: 1,
    creada_en: T0,
    vence_en: min(3),
    simulada: true,
  });
  const base = [
    propuesta("prop_a", "lc-m1", "municipal-13114", "Kennedy con Manquehue", -33.4),
    propuesta("prop_b", "vi-m1", "municipal-13132", "Alonso de Córdova", -33.39),
  ];

  it("un ajuste válido es una propuesta extra pendiente, de la central dueña, sin tocar la heurística", async () => {
    const extra = await propuestasDeAjustes(base, [{ unidad: "lc-m1", a_punto: "alonso de cordova", motivo: "más cerca de la salida" }]);
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({
      unidad: "lc-m1",
      central: "municipal-13114",
      rol: "seguir",
      accion: "unidad.despachar",
      autonomia: "aprobacion",
      estado: "pendiente",
      eta: null,
      margen: null,
      destino: { nombre: "Alonso de Córdova", lat: -33.39 },
    });
    expect(extra[0].id).not.toBe("prop_a");
    expect(extra[0].motivo).toContain("prop_a");
    expect(base[0].destino.nombre).toBe("Kennedy con Manquehue");
    // Determinista: mismo ajuste, mismo ID.
    const otra = await propuestasDeAjustes(base, [{ unidad: "lc-m1", a_punto: "Alonso de Córdova", motivo: "x" }]);
    expect(otra[0].id).toBe(extra[0].id);
  });

  it("no inventa unidades ni puntos; quitar o repetir el punto no genera nada", async () => {
    const extra = await propuestasDeAjustes(base, [
      { unidad: "zz-9", a_punto: "Alonso de Córdova", motivo: "unidad inventada" },
      { unidad: "lc-m1", a_punto: "Plaza inventada", motivo: "punto inventado" },
      { unidad: "lc-m1", a_punto: null, motivo: "quitar" },
      { unidad: "lc-m1", a_punto: "Kennedy con Manquehue", motivo: "mismo punto" },
    ]);
    expect(extra).toEqual([]);
  });

  it("en replay (fallback) no hay ajustes", async () => {
    expect(await ajustesAsignacion(replay, base, { senales: [] })).toEqual([]);
  });

  it("en vivo, los ajustes del agente pasan por el filtro", async () => {
    const { env, opciones } = vivo(
      JSON.stringify({
        ajustes: [
          { unidad: "vi-m1", a_punto: "Kennedy con Manquehue", motivo: "apoyo" },
          { unidad: "zz-9", a_punto: "Kennedy con Manquehue", motivo: "inventada" },
        ],
        justificacion: "La unidad de Vitacura llega antes",
      }),
    );
    const extra = await ajustesAsignacion(env, base, { senales: [] }, opciones);
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({ unidad: "vi-m1", central: "municipal-13132", estado: "pendiente", autonomia: "aprobacion" });
  });

  it("aPropuestaMotor conserva lo que lee el agente", () => {
    expect(aPropuestaMotor(base[0])).toMatchObject({ unidad: "lc-m1", rol: "seguir", destino: base[0].destino, eta: 120 });
  });
});

// ─── Rutas (T28) ─────────────────────────────────────────────────────────────

describe("rutas: el agente ajusta la distribución del motor, no elige una ruta", () => {
  const KENNEDY_MANQUEHUE: Coordenada = [-70.57118, -33.39793];
  const T = "2026-12-05T21:04:00-03:00";
  const AHORA = "2026-12-05T21:05:00-03:00";
  const llamada: Senal = {
    ...senal("sen_llamada", 0.9, { puerta: "llamada", fuente: "llamada", lat: KENNEDY_MANQUEHUE[1], lon: KENNEDY_MANQUEHUE[0], ocurrio_en: T, recibida_en: T, comuna: null }),
    clasificacion: null,
    datos: {
      tipo: "robo_vehiculo",
      arma: true,
      vehiculo: null,
      ocupantes: 2,
      huida: { direccion: "poniente", punto: null, lat: KENNEDY_MANQUEHUE[1], lon: KENNEDY_MANQUEHUE[0], hora: T },
      lugar: null,
      incertidumbre: [],
    },
  };
  const incidente: Incidente = {
    id: "inc_kennedy",
    version: 1,
    estado: "abierto",
    tipo: "robo_vehiculo",
    gravedad: 4,
    prioridad: "alta",
    arma: true,
    vehiculo: { marca_modelo: "sedán", color: "gris", patente: null, descripcion: null },
    huida: { direccion: "poniente", punto: "Av. Kennedy al poniente", lat: null, lon: null, hora: T },
    comuna_actual: "13114",
    ruta_probable: null,
    senales: ["sen_llamada"],
    procedencia: { huida: ["sen_llamada"] },
    centrales: [{ central: "municipal-13114", motivo: "origen", sumada_en: T, no_confirmado: false, unidades: [] }],
    origen: "llamada",
    fuentes_independientes: 1,
    abierto_en: T,
    actualizado_en: T,
    cerrado_en: null,
    playbook_id: null,
    simulada: true,
  };
  const expediente: Expediente = {
    incidente,
    senales: [llamada],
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
  const unidades: Unidad[] = [
    { id: "LC-M12", fuerza: "seguridad_municipal", central: "municipal-13114", comuna: "13114", lat: -33.401, lon: -70.5685, estado: "disponible", actualizada_en: T, simulada: true },
    { id: "CB-P1", fuerza: "carabineros", central: "carabineros", comuna: null, lat: -33.41, lon: -70.575, estado: "disponible", actualizada_en: T, simulada: true },
  ];

  it("sin hook, o con un hook que no ajusta o falla, el plan es el del motor", async () => {
    const motor = await planTactico(expediente, unidades, null, AHORA);
    expect(motor.prediccion.rutas.length).toBeGreaterThanOrEqual(2);
    const nulo = await planTactico(expediente, unidades, null, AHORA, { ajustarRutas: async () => null });
    const falla = await planTactico(expediente, unidades, null, AHORA, {
      ajustarRutas: async () => {
        throw new Error("sin LLM");
      },
    });
    expect(nulo.prediccion).toEqual(motor.prediccion);
    expect(falla.prediccion).toEqual(motor.prediccion);
    expect(falla.notas).toEqual(motor.notas);
  });

  it("con ajuste, cambia la distribución (suma 1, mismas rutas) y lo anota", async () => {
    const motor = await planTactico(expediente, unidades, null, AHORA);
    const ultima = motor.prediccion.rutas.at(-1)!.id;
    const r = await planTactico(expediente, unidades, null, AHORA, {
      ajustarRutas: async (rutas) => ({ probabilidades: { [ultima]: 5 }, nota: "Agente: boletín de Carabineros" }),
    });
    const ids = (x: typeof r) => x.prediccion.rutas.map((y) => y.id).sort();
    expect(ids(r)).toEqual(ids(motor));
    expect(r.prediccion.rutas[0].id).toBe(ultima);
    expect(r.prediccion.rutas.reduce((s, x) => s + x.probabilidad, 0)).toBeCloseTo(1, 2);
    expect(r.notas).toContain("Agente: boletín de Carabineros");
  });

  it("armarPlan pasa el hook al motor; en replay el agente no ajusta (fallback)", async () => {
    const motor = await armarPlan({ expediente, unidades, ahora: AHORA, tipo_plan: "huida" });
    const conAgente = await armarPlan({ expediente, unidades, ahora: AHORA, tipo_plan: "huida", ajustarRutas: ajusteRutasDelAgente(replay, expediente) });
    expect(conAgente!.plan.prediccion).toEqual(motor!.plan.prediccion);
    expect(conAgente!.propuestas).toEqual(motor!.propuestas);
  });

  it("en vivo, el ajuste del agente entra solo sobre rutas del motor", async () => {
    const motor = await planTactico(expediente, unidades, null, AHORA);
    const ultima = motor.prediccion.rutas.at(-1)!.id;
    const { env, opciones } = vivo(
      JSON.stringify({ ajustes: [{ ruta_id: ultima, probabilidad: 0.9 }, { ruta_id: "R99", probabilidad: 1 }], justificacion: "Boletín: tomó la Costanera" }),
    );
    const hook = ajusteRutasDelAgente(env, expediente, opciones);
    const r = await planTactico(expediente, unidades, null, AHORA, { ajustarRutas: hook });
    expect(env.llamadas).toBe(1);
    expect(r.prediccion.rutas.map((x) => x.id)).not.toContain("R99");
    expect(r.prediccion.rutas[0].id).toBe(ultima);
    expect(r.notas.join(" ")).toContain("Boletín: tomó la Costanera");
  });
});

// ─── Banderas ────────────────────────────────────────────────────────────────

describe("banderas de CONFIG.agentes_ia", () => {
  it("vigía y unión encendidos (solo texto); asignación y rutas apagados para la demo", () => {
    expect(CONFIG.agentes_ia).toMatchObject({ vigia: true, union: true, asignacion: false, rutas: false, razonamiento: "low" });
  });
});
