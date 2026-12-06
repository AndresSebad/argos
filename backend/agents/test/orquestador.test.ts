// Pruebas del orquestador: eco, regla de unión, apertura, clasificación y jefe de turno.
// Sin red: Jev entra como función inyectada o en MODO "replay" (cae a las reglas).

import { describe, expect, it } from "vitest";
import type { Incidente, ResumenIncidente, Senal, Serie } from "../src/contrato";
import { comunasDeVigia } from "../src/orquestador/reparto";
import { agregarAlerta, estadoInicial, resumenDesdeIncidente, upsertResumen } from "../src/orquestador/ciudad";
import { clasificarApertura, interpretarClasificacion, prioridadDe, reglasClasificacion, tipoPorPalabras } from "../src/orquestador/clasificar";
import { buscarEco, similitud, type RegistroSenal } from "../src/orquestador/eco";
import { distanciaAPolilinea, distanciaM, hashCorto } from "../src/orquestador/geo";
import { claveConflicto, detectarConflictos, detectarSeries, incidenteParaBanda } from "../src/orquestador/jefe";
import { PARAMETROS_ORQUESTADOR } from "../src/orquestador/parametros";
import { decidirSenal, esDescartable, probabilidadGrupo, separarSimulado, type DepsRecepcion } from "../src/orquestador/recepcion";
import { compararVehiculos, evaluarUnion, familiaColor, razonUnion, tiposCompatibles } from "../src/orquestador/union";

// ─── Datos de prueba ─────────────────────────────────────────────────────────

const T0 = "2026-12-06T21:00:00-03:00";
const min = (m: number) => new Date(Date.parse(T0) + m * 60_000).toISOString();

// Av. Kennedy con Manquehue (Las Condes), aprox.
const KENNEDY = { lat: -33.4005, lon: -70.5672 };

function senal(parcial: Partial<Senal> & { id: string }): Senal {
  return {
    puerta: "monitoreo",
    fuente: "x",
    url: null,
    extracto: "Portonazo en Kennedy, se llevaron un auto gris",
    comuna: "13114",
    comunas_posibles: [],
    lat: KENNEDY.lat,
    lon: KENNEDY.lon,
    ocurrio_en: T0,
    recibida_en: T0,
    confianza: 0.5,
    fuente_raiz: parcial.id,
    clasificacion: {
      es_delito: 0.8,
      tipo: "robo_vehiculo",
      tipo_p: 0.8,
      gravedad: 3,
      gravedad_p: 0.6,
      arma_p: null,
      origen: "fallback",
    },
    datos: null,
    simulada: true,
    ...parcial,
  };
}

function resumen(parcial: Partial<ResumenIncidente> & { id: string }): ResumenIncidente {
  return {
    version: 1,
    estado: "abierto",
    tipo: "robo_vehiculo",
    gravedad: 3,
    prioridad: "alta",
    arma: false,
    vehiculo: { marca_modelo: "Toyota Yaris", color: "gris", patente: null, descripcion: null },
    comuna_actual: "13114",
    lat: KENNEDY.lat,
    lon: KENNEDY.lon,
    ruta_probable: null,
    ultima_senal_en: T0,
    centrales: ["municipal-13114"],
    unidades_pedidas: [],
    origen: "llamada",
    fuentes_independientes: 1,
    simulada: true,
    ...parcial,
  };
}

function registro(s: Senal, estado: RegistroSenal["estado"] = "en_espera", incidente_id: string | null = null): RegistroSenal {
  return { senal: s, t_ms: Date.parse(s.ocurrio_en ?? s.recibida_en), estado, incidente_id };
}

const sinJev: DepsRecepcion = {
  mismoHecho: async () => {
    throw new Error("no debía preguntar a Jev");
  },
};
const jevDice = (p: number): DepsRecepcion & { llamadas: number } => {
  const deps = {
    llamadas: 0,
    mismoHecho: async () => {
      deps.llamadas += 1;
      return p;
    },
  };
  return deps;
};

// ─── Geometría ───────────────────────────────────────────────────────────────

describe("geometría", () => {
  it("mide distancias en metros", () => {
    // 0,01° de latitud ≈ 1112 m.
    expect(distanciaM({ lat: -33.4, lon: -70.6 }, { lat: -33.41, lon: -70.6 })).toBeCloseTo(1112, -1);
    const linea = [
      [-70.6, -33.4],
      [-70.58, -33.4],
    ];
    expect(distanciaAPolilinea({ lat: -33.401, lon: -70.59 }, linea)).toBeCloseTo(111, -1);
    expect(distanciaAPolilinea({ lat: -33.4, lon: -70.6 }, [])).toBe(Number.POSITIVE_INFINITY);
  });

  it("el hash corto es determinista", () => {
    expect(hashCorto("abc")).toBe(hashCorto("abc"));
    expect(hashCorto("abc")).not.toBe(hashCorto("abd"));
  });
});

// ─── Eco ─────────────────────────────────────────────────────────────────────

describe("eco de fuente", () => {
  it("tres posts que copian el mismo relato cuentan como una fuente", () => {
    const original = senal({ id: "sen_a", extracto: "Portonazo en Av. Kennedy con Manquehue, auto gris huye al poniente" });
    const rt = senal({ id: "sen_b", extracto: "RT @vecino: Portonazo en Av. Kennedy con Manquehue, auto gris huye al poniente!!" });
    expect(similitud(original.extracto, rt.extracto)).toBeGreaterThanOrEqual(0.8);
    const eco = buscarEco(rt, [registro(original)]);
    expect(eco).toMatchObject({ motivo: "texto", original: { senal: { id: "sen_a" } } });
  });

  it("misma fuente raíz o misma URL es eco; una llamada nunca", () => {
    const original = senal({ id: "sen_a", url: "https://x.com/1" });
    expect(buscarEco(senal({ id: "sen_b", fuente_raiz: "sen_a", extracto: "otro" }), [registro(original)])?.motivo).toBe("fuente_raiz");
    expect(buscarEco(senal({ id: "sen_c", url: "https://x.com/1", extracto: "otro" }), [registro(original)])?.motivo).toBe("url");
    expect(buscarEco(senal({ id: "sen_d", puerta: "llamada", fuente: "llamada" }), [registro(original)])).toBeNull();
    expect(buscarEco(senal({ id: "sen_e", extracto: "Balazos en Vitacura" }), [registro(original)])).toBeNull();
  });
});

// ─── Regla de unión ──────────────────────────────────────────────────────────

describe("regla de unión", () => {
  it("compara vehículos: la patente manda y el color va por familia", () => {
    const gris = { marca_modelo: "Toyota Yaris", color: "gris", patente: null, descripcion: null };
    expect(familiaColor("plateada")).toBe("gris");
    expect(compararVehiculos({ ...gris, color: "plateado" }, gris)).toBe("coincide");
    expect(compararVehiculos({ ...gris, color: "rojo" }, gris)).toBe("no_coincide");
    expect(compararVehiculos({ ...gris, patente: "AB-CD-12" }, { ...gris, color: "rojo", patente: "abcd12" })).toBe("coincide");
    expect(compararVehiculos({ ...gris, patente: "ABCD12" }, { ...gris, patente: "ZZZZ99" })).toBe("no_coincide");
    expect(compararVehiculos(gris, null)).toBe("sin_dato");
  });

  it("tipos compatibles", () => {
    expect(tiposCompatibles("robo_vehiculo", "disparos")).toBe(true);
    expect(tiposCompatibles("robo_vehiculo", "nino_perdido")).toBe(false);
    expect(tiposCompatibles(null, "nino_perdido")).toBe(true);
  });

  it("une por regla cuando todo calza", () => {
    const s = senal({
      id: "sen_1",
      ocurrio_en: min(8),
      lat: -33.405,
      lon: -70.575,
      datos: {
        tipo: "robo_vehiculo",
        arma: null,
        vehiculo: { marca_modelo: null, color: "gris", patente: null, descripcion: null },
        ocupantes: null,
        huida: null,
        lugar: null,
        incertidumbre: [],
      },
    });
    const e = evaluarUnion(s, resumen({ id: "inc_1" }));
    expect(e).toMatchObject({ veredicto: "unir", ventana_ok: true, tipo_ok: true, distancia: "ok", vehiculo: "coincide", minutos: 8 });
    const razon = razonUnion(e, "regla", null);
    expect(razon).toMatchObject({ decidio: "regla", vehiculo_ok: true, distancia_ok: true });
    expect(razon.texto).toContain("Unida por la regla");
  });

  it("no une fuera de la ventana, lejos o con otro vehículo", () => {
    expect(evaluarUnion(senal({ id: "s", ocurrio_en: min(90) }), resumen({ id: "i" })).veredicto).toBe("no_unir");
    expect(evaluarUnion(senal({ id: "s", lat: -33.5, lon: -70.7 }), resumen({ id: "i" })).veredicto).toBe("no_unir");
    const rojo = senal({
      id: "s",
      datos: {
        tipo: null,
        arma: null,
        vehiculo: { marca_modelo: null, color: "rojo", patente: null, descripcion: null },
        ocupantes: null,
        huida: null,
        lugar: null,
        incertidumbre: [],
      },
    });
    expect(evaluarUnion(rojo, resumen({ id: "i" })).veredicto).toBe("no_unir");
  });

  it("la distancia se mide también contra la ruta probable", () => {
    const lejosDelPunto = senal({ id: "s", lat: -33.4005, lon: -70.62 });
    const conRuta = resumen({
      id: "i",
      ruta_probable: [
        [KENNEDY.lon, KENNEDY.lat],
        [-70.63, -33.4005],
      ],
    });
    expect(evaluarUnion(lejosDelPunto, resumen({ id: "i" })).distancia).toBe("lejos");
    expect(evaluarUnion(lejosDelPunto, conRuta).distancia).toBe("ok");
  });

  it("sin coordenadas la regla no decide (dudoso)", () => {
    const e = evaluarUnion(senal({ id: "s", lat: null, lon: null }), resumen({ id: "i" }));
    expect(e.veredicto).toBe("dudoso");
    expect(e.p_reglas).toBeGreaterThanOrEqual(0.6);
  });
});

// ─── Camino de una señal ─────────────────────────────────────────────────────

describe("decidirSenal", () => {
  const indice = [resumen({ id: "inc_1" })];

  it("eco: no se une ni abre", async () => {
    const original = senal({ id: "sen_a" });
    const plan = await decidirSenal(senal({ id: "sen_b", fuente_raiz: "sen_a" }), { indice, registros: [registro(original, "unida", "inc_1")] }, sinJev);
    expect(plan).toMatchObject({ accion: "eco", incidente_id: "inc_1" });
  });

  it("descarta ruido de monitoreo bajo el umbral", async () => {
    const s = senal({ id: "s", clasificacion: { ...senal({ id: "x" }).clasificacion!, es_delito: 0.1 } });
    expect(esDescartable(s)).toBe(true);
    expect((await decidirSenal(s, { indice: [], registros: [] }, sinJev)).accion).toBe("descartada");
  });

  it("une por regla sin preguntar a Jev", async () => {
    const plan = await decidirSenal(senal({ id: "s", ocurrio_en: min(5) }), { indice, registros: [] }, sinJev);
    expect(plan).toMatchObject({ accion: "unida", incidente_id: "inc_1", razon: { decidio: "regla" } });
  });

  it("si la regla no decide, Jev desempata y la razón queda registrada", async () => {
    const s = senal({ id: "s", lat: null, lon: null, ocurrio_en: min(5) });
    const si = jevDice(0.9);
    const plan = await decidirSenal(s, { indice, registros: [] }, si);
    expect(plan).toMatchObject({ accion: "unida", razon: { decidio: "jev", jev_p: 0.9 } });
    expect(si.llamadas).toBe(1);

    const no = jevDice(0.2);
    expect((await decidirSenal(s, { indice, registros: [] }, no)).accion).toBe("en_espera");
  });

  it("una llamada abre al momento", async () => {
    const llamada = senal({ id: "sen_ll", puerta: "llamada", fuente: "llamada", comuna: "13132", lat: -33.38, lon: -70.6 });
    const plan = await decidirSenal(llamada, { indice, registros: [] }, sinJev);
    expect(plan).toMatchObject({ accion: "abierto", motivo: "llamada", senales: [{ id: "sen_ll" }] });
  });

  it("un post suelto queda en espera; con otra fuente independiente abre", async () => {
    const a = senal({ id: "sen_a", extracto: "Portonazo en Kennedy, auto gris" });
    expect((await decidirSenal(a, { indice: [], registros: [] }, sinJev)).accion).toBe("en_espera");

    const b = senal({ id: "sen_b", extracto: "Se robaron un auto en Manquehue, iba hacia Vitacura", ocurrio_en: min(4), lat: -33.402, lon: -70.568 });
    const plan = await decidirSenal(b, { indice: [], registros: [registro(a)] }, sinJev);
    expect(plan).toMatchObject({ accion: "abierto", motivo: "2 fuentes independientes", companeras: ["sen_a"] });
    if (plan.accion === "abierto") expect(plan.senales.map((s) => s.id)).toEqual(["sen_b", "sen_a"]);
  });

  it("dos copias del mismo relato no abren (una sola fuente)", async () => {
    const a = senal({ id: "sen_a" });
    const copia = senal({ id: "sen_c", fuente_raiz: "sen_a", extracto: "otro texto" });
    // La copia es eco antes de llegar a la apertura.
    expect((await decidirSenal(copia, { indice: [], registros: [registro(a)] }, sinJev)).accion).toBe("eco");
  });

  it("P de grupo: fuentes independientes suman; copias no", () => {
    const a = senal({ id: "a", clasificacion: null, confianza: 0.5 });
    const b = senal({ id: "b", clasificacion: null, confianza: 0.5 });
    expect(probabilidadGrupo([a, b])).toBeCloseTo(0.75);
    expect(probabilidadGrupo([a, { ...b, fuente_raiz: "a" }])).toBeCloseTo(0.5);
  });
});

// ─── Clasificación ───────────────────────────────────────────────────────────

describe("clasificación al abrir", () => {
  it("reglas: tipo, arma y gravedad desde las señales", () => {
    const s = senal({ id: "s", clasificacion: null, extracto: "Portonazo con arma en Kennedy" });
    const c = interpretarClasificacion(reglasClasificacion([s]));
    expect(c).toMatchObject({ tipo: "robo_vehiculo", gravedad: 4, prioridad: "critica" });
    expect(c.arma_p).toBeGreaterThanOrEqual(0.8);
    expect(tipoPorPalabras("Balazos en la plaza")).toBe("disparos");
  });

  it("prioridad: la del playbook, un nivel más con gravedad alta", () => {
    expect(prioridadDe("robo_telefono", 2)).toBe("media");
    expect(prioridadDe("robo_telefono", 4)).toBe("alta");
    expect(prioridadDe("secuestro", 5)).toBe("maxima");
  });

  it("en replay sin caché usa las reglas (sin red)", async () => {
    const r = await clasificarApertura({ MODO: "replay" }, [senal({ id: "s" })]);
    expect(r.origen).toBe("fallback");
    expect(r.clasificacion.tipo).toBe("robo_vehiculo");
  });
});

// ─── Jefe de turno ───────────────────────────────────────────────────────────

describe("jefe de turno", () => {
  it("detecta una unidad pedida por dos incidentes", () => {
    const c = detectarConflictos([
      resumen({ id: "inc_b", unidades_pedidas: ["m1", "m2"] }),
      resumen({ id: "inc_a", unidades_pedidas: ["m1"] }),
      resumen({ id: "inc_c", unidades_pedidas: ["m1"], estado: "cerrado" }),
    ]);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ unidad: "m1", incidentes: ["inc_a", "inc_b"] });
    expect(claveConflicto(c[0])).toBe("m1|inc_a,inc_b");
  });

  it("detecta una serie entre comunas y reusa su ID", () => {
    const a = resumen({ id: "inc_a", comuna_actual: "13114" });
    const b = resumen({ id: "inc_b", comuna_actual: "13132", ultima_senal_en: min(120) });
    const otraComunaOtroAuto = resumen({
      id: "inc_c",
      comuna_actual: "13123",
      vehiculo: { marca_modelo: null, color: "rojo", patente: null, descripcion: null },
    });
    const mismaComuna = resumen({ id: "inc_d", comuna_actual: "13114" });
    // Con 2 incidentes no hay serie: el playbook Banda pide 3 o más (doc 12).
    expect(PARAMETROS_ORQUESTADOR.series.min_incidentes).toBe(3);
    expect(detectarSeries([a, b, otraComunaOtroAuto], []).series).toHaveLength(0);
    const p = { ...PARAMETROS_ORQUESTADOR.series, min_incidentes: 2 };
    const r1 = detectarSeries([a, b, otraComunaOtroAuto], [], p);
    expect(r1.series).toHaveLength(1);
    expect(r1.cambiadas[0]).toMatchObject({ incidentes: ["inc_a", "inc_b"], comunas: ["13114", "13132"] });

    const sinCambio = detectarSeries([a, b], r1.series, p);
    expect(sinCambio.cambiadas).toHaveLength(0);
    expect(sinCambio.series[0].id).toBe(r1.series[0].id);

    const crece = detectarSeries([a, b, mismaComuna], r1.series, p);
    expect(crece.cambiadas[0].id).toBe(r1.series[0].id);
    expect(crece.cambiadas[0].incidentes).toEqual(["inc_a", "inc_b", "inc_d"]);

    const previa: Serie = r1.series[0];
    expect(detectarSeries([a, mismaComuna], [previa], p).cambiadas).toHaveLength(0);
  });

  it("3 incidentes de 2 comunas forman serie; el playbook banda va al abierto más reciente", () => {
    const a = resumen({ id: "inc_a", comuna_actual: "13114" });
    const b = resumen({ id: "inc_b", comuna_actual: "13132", ultima_senal_en: min(120) });
    const c = resumen({ id: "inc_c", comuna_actual: "13114", ultima_senal_en: min(60) });
    const r = detectarSeries([a, b, c], []);
    expect(r.cambiadas[0].incidentes).toEqual(["inc_a", "inc_b", "inc_c"]);
    expect(incidenteParaBanda(r.cambiadas[0], [a, b, c])).toBe("inc_b");
    expect(incidenteParaBanda(r.cambiadas[0], [a, c])).toBe("inc_c");
    expect(incidenteParaBanda(r.cambiadas[0], [])).toBeNull();
  });
});

// ─── Estado de la ciudad y cola ──────────────────────────────────────────────

describe("estado de la ciudad", () => {
  it("el índice no retrocede de versión y saca los cerrados", () => {
    let indice = upsertResumen([], resumen({ id: "inc_1", version: 3 }));
    indice = upsertResumen(indice, resumen({ id: "inc_1", version: 2, tipo: "otro" }));
    expect(indice[0].tipo).toBe("robo_vehiculo");
    indice = upsertResumen(indice, resumen({ id: "inc_1", version: 4, lat: null, lon: null, ultima_senal_en: min(-5) }));
    expect(indice[0]).toMatchObject({ version: 4, lat: KENNEDY.lat, ultima_senal_en: T0 });
    expect(upsertResumen(indice, resumen({ id: "inc_1", version: 5, estado: "cerrado" }))).toEqual([]);
  });

  it("arma el resumen desde el incidente y la señal", () => {
    const inc = {
      id: "inc_1",
      version: 2,
      estado: "abierto",
      tipo: "robo_vehiculo",
      gravedad: 3,
      prioridad: "alta",
      arma: null,
      vehiculo: null,
      huida: null,
      comuna_actual: "13114",
      ruta_probable: null,
      senales: ["s"],
      procedencia: {},
      centrales: [{ central: "municipal-13114", motivo: "", sumada_en: T0, no_confirmado: false, unidades: ["m1"] }],
      origen: "llamada",
      fuentes_independientes: 1,
      abierto_en: T0,
      actualizado_en: T0,
      cerrado_en: null,
      playbook_id: null,
      simulada: true,
    } satisfies Incidente;
    const r = resumenDesdeIncidente(inc, null, senal({ id: "s", ocurrio_en: min(3) }));
    expect(r).toMatchObject({ centrales: ["municipal-13114"], unidades_pedidas: ["m1"], ultima_senal_en: min(3), lat: KENNEDY.lat });
  });

  it("empieza con un vigía por comuna de la etapa y suma alertas sin duplicar", () => {
    const e = estadoInicial(["13114", "13132"]);
    expect(e.vigias.map((v) => v.comuna)).toEqual(["13114", "13132"]);
    const alerta = {
      id: "ale_1",
      comuna: "13114",
      regla: "concentracion" as const,
      sector: null,
      tipo: null,
      senales: [],
      texto: "",
      emitida_en: T0,
      simulada: true,
    };
    const v = agregarAlerta(agregarAlerta(e.vigias, alerta), alerta);
    expect(v.find((x) => x.comuna === "13114")?.alertas_activas).toHaveLength(1);
  });

  it("la cola entrega a la comuna o a cada comuna posible, sin códigos raros", () => {
    expect(comunasDeVigia({ comuna: "13114", comunas_posibles: [] })).toEqual(["13114"]);
    expect(comunasDeVigia({ comuna: null, comunas_posibles: ["13132", "13115", "13132", "99999"] })).toEqual(["13132", "13115"]);
  });
});

describe("recepción: actualización de una llamada y lo simulado", () => {
  it("la actualización de la misma llamada se une a su incidente sin regla ni Jev", async () => {
    const primera = senal({ id: "sen_ll0", puerta: "llamada", fuente: "llamada", datos: null });
    const n2 = senal({
      id: "sen_ll2",
      puerta: "llamada",
      fuente: "llamada",
      fuente_raiz: "sen_ll0",
      lat: -33.3,
      lon: -70.4,
      datos: { ...(primera.datos ?? {}), vehiculo: { marca_modelo: null, color: "gris", patente: null, descripcion: "sedán gris" } } as Senal["datos"],
    });
    const indice = [resumen({ id: "inc_ll", vehiculo: null })];
    const plan = await decidirSenal(n2, { indice, registros: [registro(primera, "abierto", "inc_ll")] }, sinJev);
    expect(plan).toMatchObject({ accion: "unida", incidente_id: "inc_ll", razon: { decidio: "regla", jev_p: null } });
    if (plan.accion === "unida") expect(plan.razon.texto).toContain("misma llamada");
    // Si el incidente ya no está abierto, no se usa este atajo.
    const sinIndice = await decidirSenal(n2, { indice: [], registros: [registro(primera, "abierto", "inc_ll")] }, sinJev);
    expect(sinIndice.accion).toBe("abierto");
  });

  it("lo simulado y lo real no se mezclan", () => {
    const real = senal({ id: "sen_real", simulada: false });
    const sim = senal({ id: "sen_sim", simulada: true });
    const ctx = {
      indice: [resumen({ id: "inc_real", simulada: false }), resumen({ id: "inc_sim", simulada: true })],
      registros: [registro(real), registro(sim)],
    };
    const r = separarSimulado(sim, ctx);
    expect(r.indice.map((i) => i.id)).toEqual(["inc_sim"]);
    expect(r.registros.map((x) => x.senal.id)).toEqual(["sen_sim"]);
    expect(separarSimulado(real, ctx).indice.map((i) => i.id)).toEqual(["inc_real"]);
  });
});
