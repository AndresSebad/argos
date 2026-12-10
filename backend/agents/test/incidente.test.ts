// Pruebas del expediente: reductor (con rebobinar), fusión, vistas y reglas. Dueño: incidente.
// Todo es puro: sin bindings ni red.

import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import type {
  Decision,
  DatosAbrirIncidente,
  EventoCualquiera,
  Expediente,
  Hallazgo,
  Incidente,
  PlanTactico,
  Propuesta,
  RazonUnion,
  Senal,
  TipoEvento,
  Unidad,
} from "../src/contrato";
import { ACTORES, actorHumano, crearEvento, type DatosEvento } from "../src/eventos";
import { crearIncidente, fusionarSenal } from "../src/incidente/fusion";
import { SQL_INSERTAR_HECHO_CERRADO, valoresHechoCerrado } from "../src/incidente/hechos";
import { aplicarEvento, EXPEDIENTE_VACIO, reducir, reducirHasta } from "../src/incidente/reducir";
import {
  aplicarCambios,
  centralDeOrigen,
  debeAnotarUnidad,
  detectarSinCobertura,
  evaluarPropuesta,
  hechoDeCierre,
  propuestaSegunVeredicto,
  redondear100m,
  sumaPorArma,
  sumaPorLimite,
  sumasAlAbrir,
  sumasPorSenal,
  validarCierre,
  validarDecision,
  vencidasEnEscenario,
} from "../src/incidente/reglas";
import { OPERADOR_OCULTO, audienciaDeUri, eventoPara, eventoVisible, resumenDe, rutasParaUnion, vistaPara } from "../src/incidente/vistas";

const INC = "inc_prueba";
const T0 = "2026-12-06T21:00:00-03:00";
const min = (m: number) => new Date(Date.parse(T0) + m * 60_000).toISOString();

function senal(id: string, extra: Partial<Senal> = {}): Senal {
  return {
    id,
    puerta: "monitoreo",
    fuente: "x",
    url: null,
    extracto: "portonazo en Kennedy",
    comuna: "13114",
    comunas_posibles: [],
    lat: -33.4,
    lon: -70.57,
    ocurrio_en: T0,
    recibida_en: T0,
    confianza: 0.8,
    fuente_raiz: id,
    clasificacion: { es_delito: 0.9, tipo: "robo_vehiculo", tipo_p: 0.9, gravedad: 4, gravedad_p: 0.8, arma_p: 0.1, origen: "cache" },
    datos: null,
    simulada: true,
    ...extra,
  };
}

const razon: RazonUnion = {
  ventana_ok: true,
  distancia_ok: true,
  tipo_ok: true,
  vehiculo_ok: null,
  minutos: 5,
  distancia_m: 800,
  decidio: "regla",
  jev_p: null,
  texto: "misma ventana y cerca",
};

function datosAbrir(senales: Senal[], armaP: number | null = null): DatosAbrirIncidente {
  return {
    id: INC,
    senales,
    clasificacion: { tipo: "robo_vehiculo", tipo_p: 0.9, gravedad: 4, gravedad_p: 0.8, prioridad: "alta", arma_p: armaP },
    motivo: "llamada",
    t: T0,
  };
}

/** Arma una bitácora con seq 1..n. */
function bitacora(lista: DatosEvento<TipoEvento>[]): EventoCualquiera[] {
  return lista.map((d, i) => crearEvento({ ...d, incidente_id: INC, id: `evt_${i + 1}` }, i + 1) as EventoCualquiera);
}

function propuesta(id: string, extra: Partial<Propuesta> = {}): Propuesta {
  return {
    id,
    incidente_id: INC,
    central: "municipal-13132",
    unidad: "m-13132-1",
    rol: "seguir",
    destino: { lat: -33.39, lon: -70.6, nombre: "Kennedy con Vitacura" },
    ruta: [],
    eta: 120,
    margen: 60,
    motivo: "Llega antes que el auto",
    evidencia: ["s1"],
    accion: "unidad.despachar",
    autonomia: "aprobacion",
    estado: "pendiente",
    version_plan: 2,
    creada_en: min(3),
    vence_en: null,
    simulada: true,
    ...extra,
  };
}

function plan(extra: Partial<PlanTactico> = {}): PlanTactico {
  return {
    incidente_id: INC,
    version: 2,
    prediccion: {
      incidente_id: INC,
      rutas: [
        { id: "r1", polilinea: [[-70.57, -33.4], [-70.6, -33.39]], probabilidad: 0.3, senales: ["s1"] },
        { id: "r2", polilinea: [[-70.57, -33.4], [-70.55, -33.37]], probabilidad: 0.6, senales: ["s2"] },
      ],
      area_alcanzable: null,
      calculada_en: min(2),
      simulada: true,
    },
    zona: null,
    puntos: [{ id: "p1", incidente_id: INC, ruta: "r1", lat: -33.39, lon: -70.6, eta_auto: 200, unidad: "m-1", eta_unidad: 100, margen: 100, simulada: true }],
    propuestas: [],
    cobertura_minima: [],
    sin_cobertura: [],
    fuente_tiempos: "matriz_r2",
    calculado_en: min(2),
    simulada: true,
    ...extra,
  };
}

/** Un caso completo: abrir, unir, sumar, plan, propuesta, decisión. */
function casoCompleto(): EventoCualquiera[] {
  const s1 = senal("s1", { puerta: "llamada", fuente: "llamada" });
  const s2 = senal("s2", { comuna: "13132", recibida_en: min(5), lat: -33.38, lon: -70.59 });
  const inc = crearIncidente(datosAbrir([s1]), T0);
  return bitacora([
    { tipo: "incidente.abierto", payload: inc, actor: ACTORES.orquestador, t: T0 },
    { tipo: "senal.recibida", payload: s1, actor: ACTORES.orquestador, t: T0 },
    { tipo: "central.sumada", payload: { central: "municipal-13114", motivo: "origen", sumada_en: T0, no_confirmado: false, unidades: [] }, actor: ACTORES.orquestador, t: T0 },
    { tipo: "prediccion.actualizada", payload: plan().prediccion, actor: ACTORES.tactico, t: min(2) },
    { tipo: "propuesta.creada", payload: propuesta("pro_1"), actor: ACTORES.playbook, t: min(3) },
    { tipo: "senal.unida", payload: { senal: s2, razon }, actor: ACTORES.orquestador, t: min(5) },
    { tipo: "central.sumada", payload: { central: "municipal-13132", motivo: "señal", sumada_en: min(5), no_confirmado: true, unidades: [] }, actor: ACTORES.orquestador, t: min(5) },
    {
      tipo: "decision.tomada",
      payload: { propuesta_id: "pro_1", incidente_id: INC, central: "municipal-13132", operador: "op-7", resultado: "confirmada", cambio: null, hora: min(6), version_plan: 2 },
      actor: actorHumano("municipal-13132"),
      t: min(6),
    },
  ]);
}

function congelar<T>(x: T): T {
  if (x && typeof x === "object") {
    Object.freeze(x);
    for (const v of Object.values(x)) congelar(v);
  }
  return x;
}

// ─── Fusión ──────────────────────────────────────────────────────────────────

describe("fusión: crear el incidente", () => {
  it("toma la clasificación de Jev y funde las señales con su procedencia", () => {
    const inc = crearIncidente(datosAbrir([senal("s1"), senal("s2", { fuente_raiz: "s2" })]), T0);
    expect(inc).toMatchObject({ id: INC, version: 1, estado: "abierto", tipo: "robo_vehiculo", gravedad: 4, prioridad: "alta" });
    expect(inc.senales).toEqual(["s1", "s2"]);
    expect(inc.fuentes_independientes).toBe(2);
    expect(inc.comuna_actual).toBe("13114");
    expect(inc.procedencia.tipo).toEqual(["s1", "s2"]);
    expect(inc.procedencia.comuna_actual).toEqual(["s1", "s2"]);
    expect(inc.origen).toBe("monitoreo");
    expect(inc.simulada).toBe(true);
  });

  it("el eco de fuente cuenta como una sola fuente", () => {
    const inc = crearIncidente(datosAbrir([senal("s1"), senal("s2", { fuente_raiz: "s1" }), senal("s3", { fuente_raiz: "s1" })]), T0);
    expect(inc.fuentes_independientes).toBe(1);
  });

  it("origen llamada si alguna señal de apertura entra por llamada", () => {
    const inc = crearIncidente(datosAbrir([senal("s1"), senal("s2", { puerta: "llamada" })]), T0);
    expect(inc.origen).toBe("llamada");
  });

  it("arma: Jev con P >= umbral D16 cuenta como sí; P baja deja null", () => {
    const alto = CONFIG.autonomia.aviso_arma;
    expect(crearIncidente(datosAbrir([senal("s1")], alto), T0).arma).toBe(true);
    expect(crearIncidente(datosAbrir([senal("s1")], alto - 0.01), T0).arma).toBeNull();
  });

  it("arma: el dato del LLM manda y 'sí' no se pisa con 'no'", () => {
    const datos = { tipo: null, arma: true, vehiculo: null, ocupantes: null, huida: null, lugar: null, incertidumbre: [] };
    let inc = crearIncidente(datosAbrir([senal("s1", { datos })]), T0);
    expect(inc.arma).toBe(true);
    inc = fusionarSenal(inc, senal("s2", { datos: { ...datos, arma: false } }));
    expect(inc.arma).toBe(true);
    expect(inc.procedencia.arma).toEqual(["s1"]);
  });

  it("vehículo: llena campos vacíos; huida: la más reciente manda", () => {
    const d = (vehiculo: Senal["datos"] extends infer D ? (D extends { vehiculo: infer V } ? V : never) : never, direccion: "poniente" | "norte") => ({
      tipo: null,
      arma: null,
      vehiculo,
      ocupantes: null,
      huida: { direccion, punto: null, lat: null, lon: null, hora: null },
      lugar: null,
      incertidumbre: [],
    });
    let inc = crearIncidente(datosAbrir([senal("s1", { datos: d({ marca_modelo: "Mazda 3", color: null, patente: null, descripcion: null }, "poniente") })]), T0);
    inc = fusionarSenal(inc, senal("s2", { datos: d({ marca_modelo: "Otro", color: "gris", patente: "XX-11-11", descripcion: null }, "norte") }));
    expect(inc.vehiculo).toEqual({ marca_modelo: "Mazda 3", color: "gris", patente: "XX-11-11", descripcion: null });
    expect(inc.huida?.direccion).toBe("norte");
    expect(inc.procedencia.vehiculo).toEqual(["s1", "s2"]);
  });

  it("gravedad: se queda la más alta", () => {
    let inc = crearIncidente(datosAbrir([senal("s1")]), T0);
    const c = senal("s2").clasificacion!;
    inc = fusionarSenal(inc, senal("s2", { clasificacion: { ...c, gravedad: 5 } }));
    inc = fusionarSenal(inc, senal("s3", { clasificacion: { ...c, gravedad: 2 } }));
    expect(inc.gravedad).toBe(5);
  });
});

// ─── Reductor ────────────────────────────────────────────────────────────────

describe("reductor del expediente", () => {
  it("el expediente vacío no tiene incidente", () => {
    expect(reducir([])).toEqual(EXPEDIENTE_VACIO);
  });

  it("reduce un caso completo", () => {
    const exp = reducir(casoCompleto());
    const inc = exp.incidente!;
    expect(exp.ultimo_seq).toBe(8);
    expect(exp.t).toBe(min(6));
    expect(exp.senales.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(exp.razones_union.s2).toEqual(razon);
    expect(inc.senales).toEqual(["s1", "s2"]);
    expect(inc.fuentes_independientes).toBe(2);
    expect(inc.comuna_actual).toBe("13132");
    expect(inc.procedencia.comuna_actual).toEqual(["s1", "s2"]);
    expect(inc.ruta_probable).toEqual(plan().prediccion.rutas[1].polilinea);
    expect(inc.procedencia.ruta_probable).toEqual(["s2"]);
    expect(inc.centrales.map((c) => c.central)).toEqual(["municipal-13114", "municipal-13132"]);
    expect(inc.centrales[1].unidades).toEqual(["m-13132-1"]);
    expect(exp.propuestas[0].estado).toBe("confirmada");
    expect(exp.decisiones).toHaveLength(1);
    // abierto (1) + central (2) + predicción (3) + unida (4) + central (5) + decisión (6)
    expect(inc.version).toBe(6);
  });

  it("es puro: no muta el expediente ni los eventos", () => {
    const eventos = congelar(casoCompleto());
    const base = congelar(structuredClone(EXPEDIENTE_VACIO));
    expect(() => reducir(eventos, base)).not.toThrow();
    expect(base).toEqual(EXPEDIENTE_VACIO);
  });

  it("ordena por seq aunque lleguen desordenados", () => {
    const eventos = casoCompleto();
    expect(reducir([...eventos].reverse())).toEqual(reducir(eventos));
  });

  it("un evento repetido que no cambia nada no sube la versión", () => {
    const eventos = casoCompleto();
    const exp = reducir(eventos);
    const repetido = crearEvento({ ...eventos[2], tipo: "central.sumada", payload: eventos[2].payload as never }, 99) as EventoCualquiera;
    const despues = aplicarEvento(exp, repetido);
    expect(despues.incidente!.version).toBe(exp.incidente!.version);
    expect(despues.ultimo_seq).toBe(99);
  });

  it("un evento antes de abrir no inventa un incidente", () => {
    const [, , sumada] = casoCompleto();
    expect(aplicarEvento(EXPEDIENTE_VACIO, sumada).incidente).toBeNull();
  });

  it("plan táctico: reemplaza puntos y tramos; tramo.sin_cobertura los suma sin repetir", () => {
    let exp = reducir(casoCompleto());
    const tramo = { incidente_id: INC, ruta: "r2", comuna: "13132", central: "municipal-13132", tramo: [] };
    exp = aplicarEvento(exp, crearEvento({ tipo: "tramo.sin_cobertura", payload: tramo, actor: ACTORES.tactico, t: min(7) }, 9) as EventoCualquiera);
    exp = aplicarEvento(exp, crearEvento({ tipo: "tramo.sin_cobertura", payload: tramo, actor: ACTORES.tactico, t: min(7) }, 10) as EventoCualquiera);
    expect(exp.sin_cobertura).toHaveLength(1);
    exp = aplicarEvento(exp, crearEvento({ tipo: "plan_tactico.propuesto", payload: plan(), actor: ACTORES.tactico, t: min(8) }, 11) as EventoCualquiera);
    expect(exp.sin_cobertura).toEqual([]);
    expect(exp.puntos).toHaveLength(1);
    expect(exp.plan?.version).toBe(2);
  });

  it("aprobación vencida solo cambia propuestas pendientes", () => {
    const eventos = casoCompleto().slice(0, 5);
    let exp = reducir(eventos);
    exp = aplicarEvento(exp, crearEvento({ tipo: "aprobacion.vencida", payload: { propuesta_id: "pro_1", central: "municipal-13132", propuesta_escalar: null }, actor: ACTORES.playbook, t: min(9) }, 6) as EventoCualquiera);
    expect(exp.propuestas[0].estado).toBe("vencida");
    const decidido = reducir(casoCompleto());
    const otra = aplicarEvento(decidido, crearEvento({ tipo: "aprobacion.vencida", payload: { propuesta_id: "pro_1", central: "x", propuesta_escalar: null }, actor: ACTORES.playbook, t: min(9) }, 9) as EventoCualquiera);
    expect(otra.propuestas[0].estado).toBe("confirmada");
  });

  it("hallazgo de tipo dato suma al incidente con procedencia; una contradicción no", () => {
    const h = (id: string, tipo: Hallazgo["tipo"]): Hallazgo => ({
      id,
      incidente_id: INC,
      especialista: "patente",
      tipo,
      texto: "patente leída",
      datos: { vehiculo: { patente: "ZZ-99-99", color: "gris" } },
      evidencia: ["s1"],
      confianza: 0.8,
      creado_en: min(4),
      simulada: true,
    });
    let exp = reducir(casoCompleto());
    const v0 = exp.incidente!.version;
    exp = aplicarEvento(exp, crearEvento({ tipo: "hallazgo.agregado", payload: h("hal_2", "contradiccion"), actor: ACTORES.playbook, t: min(7) }, 9) as EventoCualquiera);
    expect(exp.incidente!.version).toBe(v0);
    expect(exp.incidente!.vehiculo).toBeNull();
    exp = aplicarEvento(exp, crearEvento({ tipo: "hallazgo.agregado", payload: h("hal_1", "dato"), actor: ACTORES.playbook, t: min(7) }, 10) as EventoCualquiera);
    expect(exp.incidente!.vehiculo?.patente).toBe("ZZ-99-99");
    expect(exp.incidente!.procedencia.vehiculo).toEqual(["hal_1"]);
    expect(exp.incidente!.version).toBe(v0 + 1);
    expect(exp.hallazgos.map((x) => x.id)).toEqual(["hal_2", "hal_1"]);
  });

  it("cerrar marca el estado y la hora", () => {
    const exp = aplicarEvento(
      reducir(casoCompleto()),
      crearEvento({ tipo: "incidente.cerrado", payload: { incidente_id: INC, operador: "op-7", motivo: "recuperado", corroborado: true }, actor: actorHumano("municipal-13114"), t: min(20) }, 9) as EventoCualquiera,
    );
    expect(exp.incidente).toMatchObject({ estado: "cerrado", cerrado_en: min(20) });
  });
});

describe("rebobinar", () => {
  it("reducir hasta t es igual a reducir el prefijo de la bitácora", () => {
    const eventos = casoCompleto();
    for (let i = 1; i <= eventos.length; i++) {
      const t = eventos[i - 1].t;
      const esperado = reducir(eventos.filter((e) => Date.parse(e.t) <= Date.parse(t)));
      expect(reducirHasta(eventos, t)).toEqual(esperado);
    }
  });

  it("antes del primer evento, el expediente está vacío", () => {
    expect(reducirHasta(casoCompleto(), min(-1))).toEqual(EXPEDIENTE_VACIO);
  });

  it("al minuto 4 hay una sola central, la propuesta pendiente y sin señal 2", () => {
    const exp = reducirHasta(casoCompleto(), min(4));
    expect(exp.incidente!.centrales.map((c) => c.central)).toEqual(["municipal-13114"]);
    expect(exp.propuestas[0].estado).toBe("pendiente");
    expect(exp.incidente!.senales).toEqual(["s1"]);
    expect(exp.ultimo_seq).toBe(5);
  });

  it("al final es igual al estado actual", () => {
    const eventos = casoCompleto();
    expect(reducirHasta(eventos, min(60))).toEqual(reducir(eventos));
  });
});

// ─── Vistas ──────────────────────────────────────────────────────────────────

describe("vistas por audiencia", () => {
  function conDosPropuestas(): Expediente {
    const eventos = casoCompleto().slice(0, 5);
    const exp = reducir(eventos);
    const p2 = propuesta("pro_2", { central: "carabineros", unidad: "c-1", rol: "interceptar" });
    const m = { incidente_id: INC, audiencia: "carabineros", texto: "Intercepte en Kennedy", propuestas: ["pro_2"], emitido_en: min(3) };
    return [
      crearEvento({ tipo: "propuesta.creada", payload: p2, actor: ACTORES.playbook, t: min(3) }, 6),
      crearEvento({ tipo: "mensaje.emitido", payload: m, actor: ACTORES.playbook, t: min(3) }, 7),
    ].reduce((acc, e) => aplicarEvento(acc, e as EventoCualquiera), exp);
  }

  it("la vista general ve todo y no confirma nada", () => {
    const v = vistaPara(conDosPropuestas(), "general");
    expect(v.propuestas).toHaveLength(2);
    expect(v.mensajes).toHaveLength(1);
    expect(v.puede_confirmar).toEqual([]);
  });

  it("una central ve el expediente completo y solo sus propuestas", () => {
    const exp = conDosPropuestas();
    const v = vistaPara(exp, "carabineros");
    expect(v.incidente).toEqual(exp.incidente);
    expect(v.senales).toEqual(exp.senales);
    expect(v.propuestas.map((p) => p.id)).toEqual(["pro_2"]);
    expect(v.puede_confirmar).toEqual(["pro_2"]);
    expect(v.mensajes).toHaveLength(1);
    const muni = vistaPara(exp, "municipal-13132");
    expect(muni.propuestas.map((p) => p.id)).toEqual(["pro_1"]);
    expect(muni.mensajes).toEqual([]);
  });

  it("eventoVisible filtra propuestas y mensajes como vistaPara", () => {
    const [, , , , pc] = casoCompleto();
    expect(eventoVisible(pc, "general")).toBe(true);
    expect(eventoVisible(pc, "municipal-13132")).toBe(true);
    expect(eventoVisible(pc, "carabineros")).toBe(false);
    expect(eventoVisible(casoCompleto()[0], "carabineros")).toBe(true);
  });

  it("el operador que decidió solo lo ve su central (#27: sin correos de Access en otra central)", () => {
    const exp = reducir(casoCompleto());
    expect(exp.decisiones[0].operador).toBe("op-7");
    expect(vistaPara(exp, "municipal-13132").decisiones[0].operador).toBe("op-7");
    for (const otra of ["carabineros", "municipal-13114", "general"]) {
      const v = vistaPara(exp, otra);
      expect(v.decisiones[0].operador).toBe(OPERADOR_OCULTO);
      expect(JSON.stringify(v)).not.toContain("op-7");
    }
    // El expediente original no cambia.
    expect(exp.decisiones[0].operador).toBe("op-7");
  });

  it("eventoPara oculta el operador de la decisión y del cierre a las otras centrales", () => {
    const decision = casoCompleto().at(-1)!;
    expect(decision.tipo).toBe("decision.tomada");
    expect(eventoPara(decision, "municipal-13132")).toBe(decision);
    expect((eventoPara(decision, "carabineros").payload as { operador: string }).operador).toBe(OPERADOR_OCULTO);
    expect((decision.payload as { operador: string }).operador).toBe("op-7");
    const cierre = crearEvento(
      { tipo: "incidente.cerrado", payload: { incidente_id: INC, operador: "op-9", motivo: "recuperado", corroborado: true }, actor: actorHumano("municipal-13114"), t: min(20) },
      12,
    ) as EventoCualquiera;
    expect((eventoPara(cierre, "municipal-13114").payload as { operador: string }).operador).toBe("op-9");
    expect((eventoPara(cierre, "general").payload as { operador: string }).operador).toBe(OPERADOR_OCULTO);
    const otro = casoCompleto()[0];
    expect(eventoPara(otro, "carabineros")).toBe(otro);
  });

  it("audiencia desde la URL del WebSocket", () => {
    expect(audienciaDeUri("https://x/agents/incidente-agent/inc_1?central=carabineros")).toBe("carabineros");
    expect(audienciaDeUri("/agents/incidente-agent/inc_1")).toBe("general");
    expect(audienciaDeUri(null)).toBe("general");
  });

  it("resumen para el orquestador", () => {
    const r = resumenDe(reducir(casoCompleto()))!;
    expect(r).toMatchObject({ id: INC, estado: "abierto", comuna_actual: "13132", lat: -33.38, lon: -70.59, ultima_senal_en: min(5), fuentes_independientes: 2 });
    expect(r.centrales).toEqual(["municipal-13114", "municipal-13132"]);
    expect(r.unidades_pedidas).toEqual(["m-13132-1"]);
    expect(resumenDe(EXPEDIENTE_VACIO)).toBeNull();
  });

  it("D18: el resumen lleva las rutas probables con su hora de partida", () => {
    const r = resumenDe(reducir(casoCompleto()))!;
    // Sin zona, el auto parte a la hora en que se calculó la predicción.
    expect(r.rutas_probables).toEqual([
      { id: "r1", polilinea: plan().prediccion.rutas[0].polilinea, probabilidad: 0.3, desde: min(2), duracion_s: null },
      { id: "r2", polilinea: plan().prediccion.rutas[1].polilinea, probabilidad: 0.6, desde: min(2), duracion_s: null },
    ]);
    const zona = { incidente_id: INC, ultimo_avistamiento: { lat: -33.4, lon: -70.57, hora: min(1), senal_id: "s1" }, velocidad_estimada: 40, isocronas: [], simulada: true };
    const conDuracion = { ...plan().prediccion, rutas: [{ ...plan().prediccion.rutas[0], duracion_s: 240 }] };
    expect(rutasParaUnion({ prediccion: conDuracion, zona })).toEqual([
      expect.objectContaining({ id: "r1", desde: min(1), duracion_s: 240 }),
    ]);
    expect(rutasParaUnion({ prediccion: null, zona })).toEqual([]);
  });

  it("D16: la confianza del incidente sube con cada fuente independiente", () => {
    const exp = reducir(casoCompleto());
    // s1 (0,9) y s2 (0,9), fuentes distintas: 1 − 0,1 × 0,1.
    expect(exp.incidente!.confianza).toBeCloseTo(0.99);
    const solo = crearIncidente(datosAbrir([senal("s1", { clasificacion: null, confianza: 0.9 })]), T0);
    expect(solo.confianza).toBeCloseTo(0.9);
    const eco = crearIncidente(datosAbrir([senal("a"), senal("b", { fuente_raiz: "a" })]), T0);
    expect(eco.confianza).toBeCloseTo(0.9);
  });
});

// ─── Reglas ──────────────────────────────────────────────────────────────────

describe("D22: plazos en la hora del escenario", () => {
  const exp = {
    propuestas: [
      propuesta("vence", { vence_en: min(6) }),
      propuesta("a_tiempo", { vence_en: min(9) }),
      propuesta("real", { vence_en: min(6), simulada: false }),
      propuesta("decidida", { vence_en: min(6), estado: "confirmada" }),
      propuesta("aviso", { vence_en: min(6), accion: "aviso.enviar" }),
      propuesta("sin_plazo", { vence_en: null }),
    ],
  };

  it("vence solo las simuladas pendientes cuyo plazo pasó en la hora del escenario", () => {
    expect(vencidasEnEscenario(exp, min(5)).map((p) => p.id)).toEqual([]);
    expect(vencidasEnEscenario(exp, min(6)).map((p) => p.id)).toEqual(["vence"]);
    expect(vencidasEnEscenario(exp, min(10)).map((p) => p.id)).toEqual(["vence", "a_tiempo"]);
  });

  it("una hora no válida no vence nada", () => {
    expect(vencidasEnEscenario(exp, "ayer")).toEqual([]);
  });
});

describe("reglas: quién se suma", () => {
  const inc = (): Incidente => reducir(casoCompleto()).incidente!;

  it("al abrir se suma la central de cada comuna de las señales", () => {
    const i = crearIncidente(datosAbrir([senal("s1"), senal("s2", { comuna: "13115" })]), T0);
    expect(sumasAlAbrir(i, [senal("s1"), senal("s2", { comuna: "13115" })]).map((s) => s.central)).toEqual(["municipal-13114", "municipal-13115"]);
  });

  it("una señal desde otra comuna suma su central; si ya está, no", () => {
    expect(sumasPorSenal(inc(), senal("s9", { comuna: "13123" }))).toEqual([{ central: "municipal-13123", motivo: expect.stringContaining("Providencia") }]);
    expect(sumasPorSenal(inc(), senal("s9", { comuna: "13132" }))).toEqual([]);
    expect(sumasPorSenal(inc(), senal("s9", { comuna: null }))).toEqual([]);
  });

  it("Carabineros se suma si hay un arma", () => {
    expect(sumaPorArma({ ...inc(), arma: true })?.central).toBe("carabineros");
    expect(sumaPorArma({ ...inc(), arma: false })).toBeNull();
    expect(sumaPorArma({ ...inc(), arma: null })).toBeNull();
  });

  it("cruzar el límite suma la central de la comuna nueva", () => {
    expect(sumaPorLimite(inc(), "13115")?.central).toBe("municipal-13115");
    expect(sumaPorLimite(inc(), "13132")).toBeNull();
  });

  it("central de origen: la primera municipal sumada", () => {
    expect(centralDeOrigen(inc())).toBe("municipal-13114");
    expect(centralDeOrigen({ centrales: [], comuna_actual: "13123" })).toBe("municipal-13123");
  });

  it("tramo sin cobertura: solo los que calcula el plan táctico, sin repetir", () => {
    // Una ruta sin punto con unidad no basta: el plan ya mira umbral, comuna y rol "seguir".
    expect(detectarSinCobertura(plan())).toEqual([]);
    const propio = { incidente_id: INC, ruta: "r2", comuna: "13115", central: "municipal-13115", tramo: [] };
    expect(detectarSinCobertura(plan({ sin_cobertura: [propio, propio] }))).toEqual([propio]);
  });
});

describe("reglas: propuestas", () => {
  const inc = (arma: boolean | null = null): Incidente => ({ ...reducir(casoCompleto()).incidente!, arma });

  it("despachar se ejecuta tras la ventana de veto (D32)", () => {
    const v = evaluarPropuesta(propuesta("p"), inc(), INC, ACTORES.playbook);
    expect(v).toMatchObject({ resultado: "ejecutar_con_veto", central_aprueba: "municipal-13132" });
    expect(propuestaSegunVeredicto(propuesta("p"), v)).toMatchObject({ estado: "pendiente", autonomia: "veto" });
  });

  it("con la regla del arma, la seguridad municipal no intercepta; Carabineros sí", () => {
    const t = CONFIG.tactico as { arma_restringe_municipal: boolean };
    const antes = t.arma_restringe_municipal;
    // Sin la regla (el default por ahora), la municipal también intercepta con arma.
    t.arma_restringe_municipal = false;
    expect(evaluarPropuesta(propuesta("p", { rol: "interceptar" }), inc(true), INC, ACTORES.playbook).resultado).toBe("ejecutar_con_veto");
    t.arma_restringe_municipal = true;
    expect(evaluarPropuesta(propuesta("p", { rol: "interceptar" }), inc(true), INC, ACTORES.playbook).resultado).toBe("bloquear");
    expect(evaluarPropuesta(propuesta("p", { rol: "seguir" }), inc(true), INC, ACTORES.playbook).resultado).toBe("ejecutar_con_veto");
    expect(evaluarPropuesta(propuesta("p", { rol: "interceptar", central: "carabineros" }), inc(true), INC, ACTORES.playbook).resultado).toBe("ejecutar_con_veto");
    t.arma_restringe_municipal = antes;
  });

  it("bloquea propuestas a la vista general, sin unidad o de otro incidente", () => {
    expect(evaluarPropuesta(propuesta("p", { central: "general" }), inc(), INC, ACTORES.playbook).resultado).toBe("bloquear");
    expect(evaluarPropuesta(propuesta("p", { unidad: null }), inc(), INC, ACTORES.playbook).resultado).toBe("bloquear");
    expect(evaluarPropuesta(propuesta("p", { incidente_id: "inc_otro" }), inc(), INC, ACTORES.playbook).resultado).toBe("bloquear");
  });

  it("un aviso con respaldo se ejecuta sin confirmar", () => {
    const p = propuesta("p", { accion: "aviso.enviar", unidad: null, central: "carabineros" });
    const v = evaluarPropuesta(p, inc(), INC, ACTORES.playbook);
    expect(v.resultado).toBe("ejecutar_no_confirmado");
    expect(propuestaSegunVeredicto(p, v)).toMatchObject({ estado: "confirmada", autonomia: "no_confirmado" });
  });
});

describe("reglas: decisiones", () => {
  const decision = (extra: Partial<Decision> = {}): Decision => ({
    propuesta_id: "pro_1",
    incidente_id: INC,
    central: "municipal-13132",
    operador: "op-7",
    resultado: "confirmada",
    cambio: null,
    hora: min(6),
    version_plan: 0,
    ...extra,
  });
  const pendiente = () => reducir(casoCompleto().slice(0, 7));

  it("la central dueña decide; la versión del plan sale de la propuesta si falta", () => {
    const v = validarDecision(pendiente(), decision());
    expect(v.ok && v.valor.decision.version_plan).toBe(2);
    expect(v.ok && v.valor.repetida).toBe(false);
  });

  it("otra central o la vista general no deciden", () => {
    expect(validarDecision(pendiente(), decision({ central: "carabineros" })).ok).toBe(false);
    expect(validarDecision(pendiente(), decision({ central: "general" })).ok).toBe(false);
  });

  it("cambiar exige decir qué cambió", () => {
    expect(validarDecision(pendiente(), decision({ resultado: "cambiada" })).ok).toBe(false);
    expect(validarDecision(pendiente(), decision({ resultado: "cambiada", cambio: "otra calle" })).ok).toBe(true);
  });

  it("una decisión repetida e igual es idempotente; una distinta se rechaza", () => {
    const decidido = reducir(casoCompleto());
    const igual = validarDecision(decidido, decision());
    expect(igual.ok && igual.valor.repetida).toBe(true);
    expect(validarDecision(decidido, decision({ resultado: "cambiada", cambio: "x" })).ok).toBe(false);
  });

  it("dos «Cambiar» con alternativas distintas: el segundo no es una repetición", () => {
    const cambioA = (unidad: string, punto: string) => ({
      unidad,
      punto,
      destino: { lat: -33.4, lon: -70.58, nombre: null },
      eta_unidad_s: 60,
      eta_auto_s: 120,
      margen_s: 60,
      eta_fuente: "matriz" as const,
      calculado_en: min(6),
    });
    const base = pendiente();
    const primera = decision({ resultado: "cambiada", cambio: "otra unidad", cambio_a: cambioA("lc-r1", "pi_a") });
    const decidido = {
      ...base,
      propuestas: base.propuestas.map((p) => (p.id === "pro_1" ? { ...p, estado: "cambiada" as const } : p)),
      decisiones: [...base.decisiones, primera],
    };
    const igual = validarDecision(decidido, primera);
    expect(igual.ok && igual.valor.repetida).toBe(true);
    const otra = validarDecision(decidido, decision({ resultado: "cambiada", cambio: "otra unidad", cambio_a: cambioA("lc-r2", "pi_a") }));
    expect(otra.ok).toBe(false);
    const otroPunto = validarDecision(decidido, decision({ resultado: "cambiada", cambio: "otra unidad", cambio_a: cambioA("lc-r1", "pi_b") }));
    expect(otroPunto.ok).toBe(false);
  });

  it("propuesta inexistente o de otro incidente", () => {
    expect(validarDecision(pendiente(), decision({ propuesta_id: "nada" })).ok).toBe(false);
    expect(validarDecision(pendiente(), decision({ incidente_id: "inc_otro" })).ok).toBe(false);
  });
});

describe("reglas: cierre y hecho", () => {
  const exp = () => reducir(casoCompleto());
  const datos = { central: "municipal-13114", operador: "op-7", motivo: "recuperado", corroborado: true };

  it("cierra una persona de una central sumada", () => {
    const v = validarCierre(exp(), datos, actorHumano("municipal-13114"));
    expect(v.ok && v.valor.resultado).toBe("aprobacion");
    expect(validarCierre(exp(), { ...datos, central: "carabineros" }, actorHumano("carabineros")).ok).toBe(false);
    expect(validarCierre(exp(), { ...datos, central: "general" }, actorHumano("general")).ok).toBe(false);
    expect(validarCierre(exp(), { ...datos, operador: "" }, actorHumano("municipal-13114")).ok).toBe(false);
    expect(validarCierre(EXPEDIENTE_VACIO, datos, actorHumano("municipal-13114")).ok).toBe(false);
  });

  it("una central de seguridad puede cerrar un incidente sin centrales sumadas", () => {
    const expediente = exp();
    expediente.incidente = { ...expediente.incidente!, comuna_actual: null, centrales: [] };
    for (const central of ["municipal-13114", "carabineros", "pdi"]) {
      const v = validarCierre(expediente, { ...datos, central }, actorHumano(central));
      expect(v.ok && v.valor).toMatchObject({ resultado: "aprobacion", central_aprueba: central });
    }
    for (const central of ["general", "central-desconocida", "municipal-00000"]) {
      expect(validarCierre(expediente, { ...datos, central }, actorHumano(central)).ok).toBe(false);
    }
    expect(validarCierre(expediente, { ...datos, operador: "" }, actorHumano(datos.central)).ok).toBe(false);
  });

  it("solo lo corroborado pasa a hecho", () => {
    expect(hechoDeCierre(exp(), { ...datos, corroborado: false }, min(20))).toBeNull();
    const h = hechoDeCierre(exp(), datos, min(20))!;
    expect(h).toMatchObject({ id: `hec_${INC}`, incidente_id: INC, tipo: "robo_vehiculo", gravedad: 4, comuna: "13132", ocurrio_en: T0, cerrado_en: min(20) });
    expect(h.fuentes).toEqual(["llamada", "x"]);
    expect(h.senales).toEqual(["s1", "s2"]);
    const valores = valoresHechoCerrado(h);
    expect(valores).toHaveLength((SQL_INSERTAR_HECHO_CERRADO.match(/\?/g) ?? []).length);
    expect(JSON.stringify(valores)).not.toMatch(/op-7/);
  });

  it("guarda el lugar redondeado a ~100 m, no el punto exacto (#31)", () => {
    const h = hechoDeCierre(exp(), datos, min(20))!;
    for (const x of [h.lat, h.lon]) {
      if (x === null) continue;
      expect(Math.round(x * 1000) / 1000).toBe(x);
    }
    expect(redondear100m(-33.412345)).toBe(-33.412);
    expect(redondear100m(-70.5996)).toBe(-70.6);
    expect(redondear100m(null)).toBeNull();
  });
});

describe("reglas: incidente.actualizar", () => {
  it("cambia solo campos editables y sube la versión", () => {
    const inc = reducir(casoCompleto()).incidente!;
    const nuevo = aplicarCambios(inc, { gravedad: 5, estado: "cerrado", senales: [], version: 99 }, min(9));
    expect(nuevo).toMatchObject({ gravedad: 5, estado: "abierto", version: inc.version + 1, actualizado_en: min(9) });
    expect(nuevo.senales).toEqual(inc.senales);
    expect(aplicarCambios(inc, { gravedad: inc.gravedad }, min(9))).toBe(inc);
  });
});

describe("unidades en la bitácora", () => {
  const u = (extra: Partial<Unidad> = {}): Unidad => ({
    id: "lc-01",
    fuerza: "seguridad_municipal",
    central: "municipal-13114",
    comuna: "13114",
    lat: -33.41,
    lon: -70.58,
    estado: "disponible",
    actualizada_en: min(0),
    simulada: true,
    ...extra,
  });

  it("anota la primera posición, un cambio de estado o una posición pasado el intervalo", () => {
    expect(debeAnotarUnidad(undefined, u(), 15)).toBe(true);
    expect(debeAnotarUnidad(u(), u({ actualizada_en: min(0.1), lat: -33.42 }), 15)).toBe(false);
    expect(debeAnotarUnidad(u(), u({ actualizada_en: min(0.1), estado: "asignada" }), 15)).toBe(true);
    expect(debeAnotarUnidad(u(), u({ actualizada_en: min(1), lat: -33.42 }), 15)).toBe(true);
    expect(debeAnotarUnidad(u(), u({ actualizada_en: min(1) }), 15)).toBe(false); // no se movió
    expect(debeAnotarUnidad(u({ actualizada_en: min(2) }), u({ actualizada_en: min(1), lat: -33.42 }), 15)).toBe(false); // vieja
  });

  it("rebobinar muestra dónde estaba cada unidad a esa hora", () => {
    const base = casoCompleto();
    let seq = Math.max(...base.map((e) => e.seq));
    const gps = (t: string, lat: number) =>
      crearEvento({ tipo: "unidad.actualizada", payload: u({ actualizada_en: t, lat }), actor: ACTORES.orquestador, incidente_id: INC, t }, ++seq) as EventoCualquiera;
    const eventos = [...base, gps(min(30), -33.4), gps(min(40), -33.5)];
    expect(reducir(eventos).unidades).toEqual([u({ actualizada_en: min(40), lat: -33.5 })]);
    expect(reducirHasta(eventos, min(35)).unidades).toEqual([u({ actualizada_en: min(30), lat: -33.4 })]);
  });
});
