// Pruebas de los playbooks: definiciones, política por fuerza, avisos, escalamiento,
// supervisor y mensajes por audiencia. Dueño: playbook. Sin red.

import { afterEach, describe, expect, it, vi } from "vitest";
import { COMUNAS_ETAPA, CONFIG } from "../src/config";
import type { Accion, Expediente, Propuesta, Senal, TipoPlaybook } from "../src/contrato";
import { ROLES } from "../src/especialistas/roles";
import { MARCA_SIN_RESPALDO } from "../src/especialistas/auditor";
import { actorAgente } from "../src/eventos";
import { especialistasDe, PLAYBOOKS, playbookDe } from "../src/playbooks/definiciones";
import { lineaPropuesta, plantilla, porQue, redactarMensaje } from "../src/playbooks/mensajes";
import {
  ajustarPropuesta,
  audienciasDe,
  avisosDelPlaybook,
  centralesAlInicio,
  centralesDelPlan,
  conVencimiento,
  fuerzaDeCentral,
  propuestaEscalar,
} from "../src/playbooks/politica";
import { evaluarAccion } from "../src/supervisor";
import { ACTORES } from "../src/eventos";
import { evaluarPropuesta } from "../src/incidente/reglas";

const T0 = "2026-12-06T21:04:00.000Z";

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
    puerta: "llamada",
    fuente: "llamada",
    url: null,
    extracto: "Portonazo en Av. Kennedy, auto gris huye al poniente",
    comuna: "13114",
    comunas_posibles: [],
    lat: -33.4,
    lon: -70.57,
    ocurrio_en: T0,
    recibida_en: T0,
    confianza: 0.9,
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

function expediente(
  opciones: { arma?: boolean; tipo?: TipoPlaybook; centrales?: string[]; origen?: "llamada" | "monitoreo"; fuentes?: number; confianza?: number } = {},
): Expediente {
  const s = senal("sen_a");
  if (opciones.arma) s.datos!.arma = true;
  return {
    ...EXPEDIENTE_VACIO,
    incidente: {
      id: "inc_prueba",
      version: 2,
      estado: "abierto",
      tipo: opciones.tipo === "banda" ? "robo_vehiculo" : (opciones.tipo ?? "robo_vehiculo"),
      gravedad: 4,
      prioridad: "alta",
      arma: opciones.arma ?? false,
      vehiculo: s.datos!.vehiculo,
      huida: s.datos!.huida,
      comuna_actual: "13114",
      ruta_probable: null,
      senales: [s.id],
      procedencia: {},
      centrales: (opciones.centrales ?? ["municipal-13114"]).map((central) => ({
        central,
        motivo: "prueba",
        sumada_en: T0,
        no_confirmado: false,
        unidades: [],
      })),
      origen: opciones.origen ?? "llamada",
      fuentes_independientes: opciones.fuentes ?? 1,
      // Jev del incidente (D16): una llamada da 0,9.
      confianza: opciones.confianza ?? 0.9,
      abierto_en: T0,
      actualizado_en: T0,
      cerrado_en: null,
      playbook_id: "wf_1",
      simulada: true,
    },
    senales: [s],
    t: T0,
  };
}

function propuesta(extra: Partial<Propuesta> = {}): Propuesta {
  return {
    id: "pro_1",
    incidente_id: "inc_prueba",
    central: "municipal-13114",
    unidad: "LC-12",
    rol: "interceptar",
    destino: { lat: -33.41, lon: -70.6, nombre: "Kennedy con Vitacura" },
    ruta: [],
    eta: 240,
    margen: 60,
    motivo: "Mejor margen en la ruta más probable",
    evidencia: ["sen_a"],
    accion: "unidad.despachar",
    autonomia: "aprobacion",
    estado: "pendiente",
    version_plan: 2,
    creada_en: T0,
    vence_en: null,
    simulada: true,
    ...extra,
  };
}

/** Acción del supervisor a partir de una propuesta (lo mismo que hará IncidenteAgent.proponer). */
function accionDe(p: Propuesta): Accion {
  const base = { incidente_id: p.incidente_id, actor: actorAgente("playbook"), motivo: p.motivo };
  if (p.accion === "aviso.enviar") return { ...base, tipo: "aviso.enviar", destino: p.central, texto: p.motivo };
  return { ...base, tipo: "unidad.despachar", unidad: p.unidad ?? "", central: p.central, propuesta_id: p.id };
}

const ctx = { ahora: T0, plazo_s: 180 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("definiciones", () => {
  it("están los 7 playbooks de la tabla, más 'otro'", () => {
    const tipos: TipoPlaybook[] = ["robo_vehiculo", "robo_telefono", "disparos", "secuestro", "banda", "robo_sin_urgencia", "nino_perdido", "otro"];
    for (const t of tipos) {
      expect(PLAYBOOKS[t].tipo).toBe(t);
      expect(PLAYBOOKS[t].audiencias).toContain("general");
      for (const rol of PLAYBOOKS[t].especialistas) expect(ROLES[rol]).toBeDefined();
    }
    expect(playbookDe("desconocido").tipo).toBe("otro");
  });

  it("el Contradictor se lanza siempre, sin repetir", () => {
    for (const def of Object.values(PLAYBOOKS)) {
      const roles = especialistasDe(def);
      expect(roles).toContain("contradictor");
      expect(new Set(roles).size).toBe(roles.length);
    }
    expect(especialistasDe(PLAYBOOKS.robo_vehiculo)).toEqual(["patente", "huida", "intercepcion", "serie", "contradictor"]);
  });

  it("de treg solo se usa X: ninguna fuente de otra red", () => {
    for (const def of Object.values(PLAYBOOKS)) {
      expect(def.fuentes.some((f) => ["tiktok", "instagram", "facebook"].includes(f))).toBe(false);
    }
  });
});

describe("centrales que se suman", () => {
  it("con un arma se suma Carabineros; sin arma, no", () => {
    expect(centralesAlInicio(PLAYBOOKS.robo_vehiculo, expediente({ arma: true }), COMUNAS_ETAPA).map((c) => c.central)).toEqual(["carabineros"]);
    expect(centralesAlInicio(PLAYBOOKS.robo_vehiculo, expediente(), COMUNAS_ETAPA)).toEqual([]);
  });

  it("secuestro suma todas las centrales de la etapa, Carabineros y PDI (desde la config)", () => {
    const sumadas = centralesAlInicio(PLAYBOOKS.secuestro, expediente({ tipo: "secuestro" }), COMUNAS_ETAPA).map((c) => c.central);
    expect(sumadas).toEqual(expect.arrayContaining(["carabineros", "pdi", ...COMUNAS_ETAPA.filter((c) => c !== "13114").map((c) => `municipal-${c}`)]));
    expect(sumadas).not.toContain("municipal-13114"); // ya estaba sumada
    // Otra etapa: otras comunas, misma lógica.
    expect(centralesAlInicio(PLAYBOOKS.secuestro, expediente(), ["13101"]).map((c) => c.central)).toContain("municipal-13101");
  });

  it("el plan suma la central de un tramo sin cobertura y la dueña de cada propuesta", () => {
    const e = expediente();
    const r = centralesDelPlan(
      { sin_cobertura: [{ incidente_id: "inc_prueba", ruta: "r1", comuna: "13132", central: "municipal-13132", tramo: [] }] },
      [propuesta({ central: "carabineros" })],
      e.incidente,
    );
    expect(r.map((c) => c.central)).toEqual(["municipal-13132", "carabineros"]);
  });
});

describe("avisos automáticos", () => {
  it("disparos avisa a Carabineros y al SAMU, y los dos avisos salen (no se bloquean)", async () => {
    const e = expediente({ tipo: "disparos", centrales: ["municipal-13114", "carabineros"] });
    const avisos = await avisosDelPlaybook(PLAYBOOKS.disparos, e, COMUNAS_ETAPA, ctx);
    expect(avisos.map((a) => a.central)).toEqual(["carabineros", "samu"]);
    expect(avisos.every((a) => a.accion === "aviso.enviar" && a.unidad === null)).toBe(true);
    // El mismo camino que IncidenteAgent.proponer: ningún aviso queda bloqueado.
    const veredictos = avisos.map((a) => evaluarPropuesta(a, e.incidente, "inc_prueba", ACTORES.playbook).resultado);
    expect(veredictos).toEqual(["ejecutar_no_confirmado", "ejecutar_no_confirmado"]);
  });

  it("robo de auto con patente avisa a Carabineros; robo sin urgencia no avisa a nadie", async () => {
    expect((await avisosDelPlaybook(PLAYBOOKS.robo_vehiculo, expediente(), COMUNAS_ETAPA, ctx)).map((a) => a.central)).toEqual(["carabineros"]);
    expect(await avisosDelPlaybook(PLAYBOOKS.robo_sin_urgencia, expediente(), COMUNAS_ETAPA, ctx)).toEqual([]);
  });

  it("el supervisor deja salir el aviso solo si viene de una llamada o de 2 fuentes", async () => {
    const [aviso] = await avisosDelPlaybook(PLAYBOOKS.disparos, expediente({ tipo: "disparos" }), COMUNAS_ETAPA, ctx);
    const conLlamada = evaluarAccion(accionDe(aviso), { incidente_del_agente: "inc_prueba", incidente: expediente().incidente });
    expect(conLlamada.resultado).toBe("ejecutar_no_confirmado");
    const unaFuente = evaluarAccion(accionDe(aviso), {
      incidente_del_agente: "inc_prueba",
      incidente: expediente({ origen: "monitoreo", fuentes: 1 }).incidente,
    });
    expect(unaFuente.resultado).toBe("aprobacion");
  });

  it("D16: con Jev entre 0,5 y 0,8 el aviso no sale solo, aunque venga de una llamada", async () => {
    const [aviso] = await avisosDelPlaybook(PLAYBOOKS.disparos, expediente({ tipo: "disparos" }), COMUNAS_ETAPA, ctx);
    const v = evaluarAccion(accionDe(aviso), { incidente_del_agente: "inc_prueba", incidente: expediente({ confianza: 0.6 }).incidente });
    expect(v).toMatchObject({ resultado: "aprobacion", nivel_jev: "senal" });
  });
});

describe("reglas por fuerza", () => {
  it("con la regla del arma, la seguridad municipal no intercepta: sigue a distancia", () => {
    const t = CONFIG.tactico as { arma_restringe_municipal: boolean };
    const antes = t.arma_restringe_municipal;
    t.arma_restringe_municipal = false;
    expect(ajustarPropuesta(propuesta(), PLAYBOOKS.robo_vehiculo, true)!.rol).toBe("interceptar");
    t.arma_restringe_municipal = true;
    const p = ajustarPropuesta(propuesta(), PLAYBOOKS.robo_vehiculo, true)!;
    expect(p.rol).toBe("seguir");
    expect(p.motivo).toContain("arma");
    expect(ajustarPropuesta(propuesta({ central: "carabineros" }), PLAYBOOKS.robo_vehiculo, true)!.rol).toBe("interceptar");
    expect(ajustarPropuesta(propuesta(), PLAYBOOKS.robo_vehiculo, false)!.rol).toBe("interceptar");
    t.arma_restringe_municipal = antes;
  });

  it("en disparos la seguridad municipal se aleja y cubre", () => {
    expect(ajustarPropuesta(propuesta({ rol: "observar" }), PLAYBOOKS.disparos, false)!.rol).toBe("cubrir");
  });

  it("un playbook sin plan de despacho no propone unidades", () => {
    expect(ajustarPropuesta(propuesta(), PLAYBOOKS.banda, false)).toBeNull();
  });

  it("mover una unidad se ejecuta tras la ventana de veto (D32)", () => {
    const v = evaluarAccion(accionDe(propuesta()), { incidente_del_agente: "inc_prueba", incidente: expediente().incidente });
    expect(v).toMatchObject({ resultado: "ejecutar_con_veto", central_aprueba: "municipal-13114" });
    expect(fuerzaDeCentral("municipal-13114")).toBe("seguridad_municipal");
  });

  it("pone la hora límite de decisión con el plazo de la config", () => {
    expect(conVencimiento(propuesta(), ctx).vence_en).toBe("2026-12-06T21:07:00.000Z");
    expect(CONFIG.aprobacion.plazo).toBe("3 minutes");
  });
});

describe("escalar a Carabineros", () => {
  it("si vence la aprobación municipal, propone que Carabineros cubra el punto", async () => {
    const original = propuesta();
    const e = (await propuestaEscalar(original, ctx))!;
    expect(e).toMatchObject({ central: "carabineros", unidad: null, rol: "interceptar", accion: "unidad.despachar", estado: "pendiente" });
    expect(e.evidencia).toContain(original.id);
    expect(e.id).not.toBe(original.id);
    expect((await propuestaEscalar(original, ctx))!.id).toBe(e.id); // determinista
  });

  it("la propuesta escalada pasa el supervisor y llega a la bandeja de Carabineros", async () => {
    const e = (await propuestaEscalar(propuesta(), ctx))!;
    const inc = expediente({ centrales: ["municipal-13114", "carabineros"] }).incidente;
    const v = evaluarPropuesta(e, inc, "inc_prueba", ACTORES.playbook);
    expect(v).toMatchObject({ resultado: "ejecutar_con_veto", central_aprueba: "carabineros" });
    // Sin unidad solo se permite a Carabineros: una municipal sin unidad se bloquea.
    const municipal = evaluarPropuesta({ ...e, central: "municipal-13114" }, inc, "inc_prueba", ACTORES.playbook);
    expect(municipal.resultado).toBe("bloquear");
  });

  it("no escala lo que ya es de Carabineros ni un aviso", async () => {
    expect(await propuestaEscalar(propuesta({ central: "carabineros" }), ctx)).toBeNull();
    expect(await propuestaEscalar(propuesta({ accion: "aviso.enviar" }), ctx)).toBeNull();
  });
});

describe("mensajes por audiencia", () => {
  const e = expediente({ arma: true, centrales: ["municipal-13114", "municipal-13132", "carabineros"] });
  const props = [propuesta(), propuesta({ id: "pro_2", central: "municipal-13132", unidad: "VI-3", rol: "seguir" }), propuesta({ id: "pro_3", central: "carabineros", unidad: "Z-1" })];

  it("audiencias: general, origen, vecina y Carabineros", () => {
    expect(audienciasDe(PLAYBOOKS.robo_vehiculo, e.incidente, props)).toEqual(["general", "municipal-13114", "municipal-13132", "carabineros"]);
    expect(audienciasDe(PLAYBOOKS.robo_sin_urgencia, e.incidente, [])).toEqual(["general", "municipal-13114"]);
  });

  it("la plantilla habla de las unidades de cada central; reservado no repite el vehículo", () => {
    expect(plantilla("municipal-13132", PLAYBOOKS.robo_vehiculo, e, props)).toContain("VI-3");
    expect(plantilla("municipal-13132", PLAYBOOKS.robo_vehiculo, e, props)).not.toContain("LC-12");
    expect(plantilla("general", PLAYBOOKS.secuestro, e, props)).not.toContain("BBCL12");
    expect(lineaPropuesta(props[0])).toContain("4 min");
  });

  it("en replay sin caché: plantilla, mismo 'por qué' para todos y sin datos personales", async () => {
    const fetchFalso = vi.fn();
    vi.stubGlobal("fetch", fetchFalso);
    const porque = porQue(PLAYBOOKS.robo_vehiculo, e, null);
    expect(porque).toContain("arma");
    const mensajes = await Promise.all(
      audienciasDe(PLAYBOOKS.robo_vehiculo, e.incidente, props).map((a) => redactarMensaje({ MODO: "replay" }, a, PLAYBOOKS.robo_vehiculo, e, null, props, T0)),
    );
    expect(fetchFalso).not.toHaveBeenCalled();
    for (const m of mensajes) {
      expect(m.origen).toBe("fallback");
      expect(m.mensaje.texto.endsWith(porque)).toBe(true);
    }
    expect(mensajes[0].mensaje.propuestas).toEqual(["pro_1", "pro_2", "pro_3"]);
    expect(mensajes[2].mensaje.propuestas).toEqual(["pro_2"]);
  });

  it("con LLM: el auditor marca lo inventado y la limpieza quita el teléfono", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const cuerpo = JSON.parse(String(init.body)) as { messages: { content: string }[] };
        const auditor = cuerpo.messages[0].content.includes("auditor de afirmaciones");
        const texto = auditor
          ? JSON.stringify({ frases: [{ indice: 0, respaldada: true, evidencia: ["sen_a"] }, { indice: 1, respaldada: false, evidencia: [] }] })
          : JSON.stringify({ texto: "LC-12 intercepta en Kennedy con Vitacura en 4 min. El auto es un camión rojo, avisar al 9 8765 4321." });
        return Response.json({ choices: [{ message: { content: texto } }], usage: { prompt_tokens: 50, completion_tokens: 20 } });
      }),
    );
    const r = await redactarMensaje(
      { MODO: "vivo", LLM_BASE_URL: "https://llm.test/v1", LLM_API_KEY: "k" },
      "municipal-13114",
      PLAYBOOKS.robo_vehiculo,
      e,
      null,
      props,
      T0,
    );
    expect(r.origen).toBe("red");
    expect(r.sin_respaldo).toBe(1);
    expect(r.mensaje.texto).toContain(`${MARCA_SIN_RESPALDO} El auto es un camión rojo`);
    expect(r.mensaje.texto).not.toContain("8765");
    expect(r.mensaje.texto).toContain("Por qué:");
  });
});

describe("plan táctico desde el playbook", () => {
  const unidad = (id: string, central: string, fuerza: "seguridad_municipal" | "carabineros", lon: number, lat: number) => ({
    id,
    fuerza,
    central,
    comuna: fuerza === "carabineros" ? null : "13114",
    lat,
    lon,
    estado: "disponible" as const,
    actualizada_en: T0,
    simulada: true,
  });
  const unidades = [
    unidad("LC-1", "municipal-13114", "seguridad_municipal", -70.585, -33.405),
    unidad("LC-2", "municipal-13114", "seguridad_municipal", -70.56, -33.41),
    unidad("LC-3", "municipal-13114", "seguridad_municipal", -70.6, -33.4),
    unidad("Z-1", "carabineros", "carabineros", -70.59, -33.402),
  ];

  it("arma un plan determinista con propuestas para cada central dueña", async () => {
    const { armarPlan } = await import("../src/playbooks/plan");
    const e = expediente({ arma: true });
    const a = await armarPlan({ expediente: e, unidades, ahora: "2026-12-06T21:06:00.000Z", tipo_plan: "huida" });
    const b = await armarPlan({ expediente: e, unidades, ahora: "2026-12-06T21:06:00.000Z", tipo_plan: "huida" });
    expect(a).not.toBeNull();
    expect(a!.plan.prediccion.rutas.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
    for (const p of a!.propuestas) {
      expect(["municipal-13114", "carabineros"]).toContain(p.central);
      const ajustada = ajustarPropuesta(p, PLAYBOOKS.robo_vehiculo, true)!;
      if (p.central !== "carabineros") expect(ajustada.rol).not.toBe("interceptar");
    }
  });

  it("sin último punto no hay plan", async () => {
    const { armarPlan } = await import("../src/playbooks/plan");
    const e = expediente();
    e.senales = e.senales.map((s) => ({ ...s, lat: null, lon: null, datos: s.datos && { ...s.datos, huida: null } }));
    e.incidente = { ...e.incidente!, huida: null };
    expect(await armarPlan({ expediente: e, unidades, ahora: T0, tipo_plan: "huida" })).toBeNull();
  });
});
