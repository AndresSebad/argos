import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  adelantar,
  deLaPunta,
  alertasDeVigias,
  avisosDelCaso,
  cajaCaso,
  calorGeo,
  detalleCalor,
  leyendaCalor,
  leyendaCaso,
  numero,
  textoSectorPlan,
  textoTipoHecho,
  centralesVerComo,
  cuerpoCambio,
  cuerpoDecision,
  duracion,
  hace,
  incidenteVista,
  nivelDe,
  nombreCentral,
  nombreComuna,
  normalizarDecision,
  opcionOriginal,
  ordenarIncidentes,
  propuestasPara,
  puedeDecidir,
  quienDecidio,
  recorridoGeo,
  resumenPatrullas,
  rutasCasoGeo,
  rutasCiudadGeo,
  segundosVeto,
  sinPrefijoRechazo,
  textoCambio,
  textoMargen,
  textoTipo,
  tramosGeo,
  vence,
  vencidasPara,
  verboDecision,
  esAvisoPlaybook,
  textoEstadoPropuesta,
  zonaGeo,
} from "./adaptadores.ts";
import type { AlternativasPropuesta, CapaPuntosCalientes, ContextoPlanCaso, EstadoCiudad, IncidenteTablero, Tablero, VistaCaso } from "./tipos.ts";

const leer = <T>(nombre: string): T =>
  JSON.parse(readFileSync(new URL(`../../fixtures/argos/${nombre}`, import.meta.url), "utf8")) as T;

const tablero = leer<Tablero>("tablero.json");
const casoGeneral = leer<VistaCaso>("caso-general.json");
const casoLasCondes = leer<VistaCaso>("caso-municipal-13114.json");

describe("textos y niveles", () => {
  test("tipo y comuna", () => {
    assert.equal(textoTipo("robo_vehiculo"), "Robo de vehículo");
    assert.equal(textoTipo(null), "Incidente en curso");
    assert.equal(textoTipo("otro"), "Incidente en curso");
    assert.equal(nombreComuna("13114"), "Las Condes");
    assert.equal(nombreComuna("13999"), "Comuna 13999");
    assert.equal(nombreCentral("municipal-13132"), "Seguridad Vitacura");
    assert.equal(nombreCentral("carabineros"), "Carabineros");
  });

  test("manda la prioridad; sin ella, la gravedad 1 a 5", () => {
    assert.equal(nivelDe("critica", 4), "critica");
    assert.equal(nivelDe("maxima", 2), "critica");
    assert.equal(nivelDe("serie", 5), "media");
    assert.equal(nivelDe(null, 5), "critica");
    assert.equal(nivelDe(null, 4), "alta");
    assert.equal(nivelDe(null, 3), "media");
    assert.equal(nivelDe(null, 2), "baja");
    assert.equal(nivelDe(null, null), "media");
  });

  test("tiempos", () => {
    const ahora = Date.parse("2026-12-06T09:00:00Z");
    assert.equal(hace("2026-12-06T08:57:34Z", ahora), "hace 2 min");
    assert.equal(hace("2026-12-06T08:59:50Z", ahora), "recién");
    assert.equal(duracion(159), "2 min 39 s");
    assert.equal(duracion(45), "45 s");
    assert.equal(duracion(null), "—");
    assert.equal(vence("2026-12-06T09:02:10Z", ahora), "vence en 2:10");
    assert.equal(vence("2026-12-06T08:59:00Z", ahora), "vencida");
  });
});

describe("ciudad", () => {
  test("incidente vivo del tablero", () => {
    const v = incidenteVista(tablero.incidentes[0], tablero.moviles);
    assert.equal(v.tipo, "Robo de vehículo");
    assert.equal(v.nivel, "critica");
    assert.equal(v.comuna, "Las Condes");
    assert.equal(v.estado, "nuevo");
    assert.equal(v.pendientes, 3);
    assert.equal(v.llamadas, 1);
    assert.equal(v.lng, -70.571);
    assert.ok(v.ruta && v.ruta.length > 1 && v.ruta.length <= 81);
    assert.equal(v.ruta_p, 0.356);
  });

  test("estado: cerrado con resultado, en atención con unidades en escena", () => {
    const base = tablero.incidentes[0];
    assert.equal(incidenteVista({ ...base, resultado: "atrapado" }).estado, "cerrado");
    assert.equal(incidenteVista({ ...base, en_escena: ["lc-r1"] }).estado, "en_atencion");
    const enRuta = tablero.moviles.map((m) => (m.id === "lc-r1" ? { ...m, estado: "en_ruta" as const } : m));
    assert.equal(incidenteVista(base, enRuta).estado, "en_atencion");
  });

  test("orden: abiertos primero, después gravedad y el más nuevo", () => {
    const base = tablero.incidentes[0];
    const mk = (id: string, cambios: Partial<IncidenteTablero>) => incidenteVista({ ...base, id, ...cambios });
    const lista = ordenarIncidentes([
      mk("cerrado", { resultado: "escapado" }),
      mk("media", { prioridad: "media" }),
      mk("critica-vieja", { abierto_en: "2026-12-06T08:00:00Z" }),
      mk("critica-nueva", { abierto_en: "2026-12-06T08:59:00Z" }),
    ]);
    assert.deepEqual(lista.map((i) => i.id), ["critica-nueva", "critica-vieja", "media", "cerrado"]);
    assert.equal(rutasCiudadGeo(lista).features.length, 3, "los cerrados no dibujan ruta");
  });

  test("patrullas", () => {
    const r = resumenPatrullas(tablero.moviles);
    assert.equal(r.total, 10);
    assert.equal(r.en_ronda, 10);
    assert.equal(r.con_mision, 0);
    assert.equal(r.por_central.length, 5);
    assert.equal(r.por_central.find((c) => c.central === "carabineros")?.color, "#32a467");
  });

  test("alertas de vigías", () => {
    const ciudad: EstadoCiudad = {
      actualizado_en: "2026-12-06T09:00:00Z",
      vigias: [
        { comuna: "13114", senales_ultima_hora: 3, actualizado_en: "", alertas_activas: [
          { id: "a1", comuna: "13114", regla: "r", sector: null, tipo: null, senales: [], texto: "3 robos en una hora", emitida_en: "2026-12-06T08:50:00Z", simulada: true },
        ] },
        { comuna: "13132", senales_ultima_hora: 0, actualizado_en: "", alertas_activas: [] },
      ],
    };
    assert.deepEqual(alertasDeVigias(ciudad).map((a) => [a.comuna, a.texto]), [["Las Condes", "3 robos en una hora"]]);
    assert.deepEqual(alertasDeVigias(null), []);
    assert.equal(alertasDeVigias(ciudad)[0].opinion, null);
    const conOpinion: EstadoCiudad = {
      ...ciudad,
      vigias: [{ ...ciudad.vigias[0], alertas_activas: [{ ...ciudad.vigias[0].alertas_activas[0], segunda_opinion: { es_hecho: true, texto: "Tres fuentes en 10 min", origen: "cache", simulada: true } }] }],
    };
    assert.equal(alertasDeVigias(conOpinion)[0].opinion, "Parece un hecho: Tres fuentes en 10 min (IA · caché)");
  });
});

describe("caso", () => {
  test("capas del mapa", () => {
    const rutas = rutasCasoGeo(casoGeneral);
    assert.deepEqual(rutas.features.map((f) => f.properties.id), ["R1", "R2", "R3"]);
    assert.equal(rutas.features[0].properties.peso, 1);
    assert.ok((rutas.features[2].properties.peso as number) < 1);
    const zona = zonaGeo(casoGeneral);
    assert.deepEqual(zona.features.map((f) => f.properties.minutos), [10, 5, 2]);
    for (const f of zona.features) {
      const anillo = (f.geometry as { coordinates: [number, number][][] }).coordinates[0];
      assert.deepEqual(anillo[0], anillo.at(-1), "anillo cerrado");
    }
    assert.equal(tramosGeo(casoGeneral).features.length, casoGeneral.sin_cobertura.length);
    assert.equal(recorridoGeo(casoGeneral).features.length, 0, "una sola señal no hace línea");
    const c = cajaCaso(casoGeneral);
    assert.ok(c && c[0][0] < c[1][0] && c[0][1] < c[1][1]);
  });

  test("Ver como: la general y las centrales del incidente", () => {
    assert.deepEqual(centralesVerComo(casoGeneral), ["general", "carabineros", "municipal-13114", "municipal-13132"]);
    assert.deepEqual(centralesVerComo(casoGeneral, { modo: "demo", central: null }).length, 4);
    assert.deepEqual(centralesVerComo(casoGeneral, { modo: "asignada", central: "municipal-13114" }), ["general", "municipal-13114"]);
    assert.deepEqual(centralesVerComo(casoGeneral, { modo: "sin_asignar", central: null }), ["general"]);
  });

  test("solo la central dueña decide lo pendiente", () => {
    const propias = propuestasPara(casoLasCondes, "municipal-13114");
    assert.ok(propias.length >= 1);
    const p = propias.find((x) => x.id === "pro_c1phabnp2wpj")!;
    assert.equal(puedeDecidir(p, "municipal-13114"), true);
    assert.equal(puedeDecidir(p, "general"), false, "la vista general no decide");
    assert.equal(puedeDecidir(p, "carabineros"), false);
    assert.equal(puedeDecidir({ ...p, estado: "confirmada" }, "municipal-13114"), false);
    assert.equal(puedeDecidir({ ...p, puede_confirmar: false }, "municipal-13114"), false);
    assert.equal(propuestasPara(casoGeneral, "general").length, casoGeneral.propuestas.length);
    assert.equal(propuestasPara(casoGeneral, "general")[0].estado, "pendiente");
  });
});

describe("decisiones", () => {
  test("el clic del operador arma el cuerpo, sin operador (lo pone argos-web); rechazar es explícito", () => {
    assert.deepEqual(cuerpoDecision("confirmar"), { resultado: "confirmada" });
    assert.deepEqual(cuerpoDecision("rechazar", "la unidad está en otro procedimiento"), {
      resultado: "rechazada",
      cambio: "la unidad está en otro procedimiento",
    });
    assert.equal(typeof cuerpoDecision("rechazar", ""), "string", "rechazar pide motivo");
  });

  test("normalizarDecision (worker): el operador es el de Access, no el del cuerpo", () => {
    assert.deepEqual(normalizarDecision({ resultado: "confirmada", operador: "Intruso" }, "ana@muni.cl"), {
      ok: true,
      datos: { resultado: "confirmada", operador: "ana@muni.cl" },
    });
    assert.deepEqual(normalizarDecision({ resultado: "rechazada", motivo: "sin unidad" }, "ana@muni.cl"), {
      ok: true,
      datos: { resultado: "rechazada", operador: "ana@muni.cl", cambio: "sin unidad" },
    });
    // Con el prefijo viejo, no se repite.
    assert.deepEqual(normalizarDecision({ resultado: "rechazada", cambio: "Rechazada por el operador: sin unidad" }, "ana@muni.cl"), {
      ok: true,
      datos: { resultado: "rechazada", operador: "ana@muni.cl", cambio: "sin unidad" },
    });
    const web = cuerpoDecision("rechazar", "sin unidad");
    assert.deepEqual(normalizarDecision(web, "ana@muni.cl"), { ok: true, datos: { ...(web as object), operador: "ana@muni.cl" } });
    assert.equal(normalizarDecision({ resultado: "confirmada" }, "   ").ok, false);
    assert.equal(normalizarDecision({ resultado: "cambiada" }, "ana@muni.cl").ok, false);
    assert.equal(normalizarDecision({ resultado: "despachar" }, "ana@muni.cl").ok, false);
    assert.equal(normalizarDecision(null, "ana@muni.cl").ok, false);
  });
});

describe("contexto del lugar (#26, #30)", () => {
  // Forma de argos-agents (src/historial/hechos.ts y src/mundo/plan.ts): datos de prueba.
  const calor: CapaPuntosCalientes = {
    fuente: "Publicaciones recolectadas por ingest (prensa, fuentes web y redes sociales), sin verificar.",
    periodo: { desde: "2026-11-06", hasta: "2026-12-06", texto: "hechos recientes, 06/11 a 06/12/2026" },
    radio_m: 6300,
    total: 3,
    parecidos: 2,
    puntos: [
      { lat: -33.398, lon: -70.571, n: 2, tipos: ["robo-vehiculo", "robo-violento"], ultima: "2026-12-05" },
      { lat: -33.401, lon: -70.573, n: 1, tipos: ["hurto"], ultima: "2026-11-26" },
    ],
    limites: "Publicaciones sin verificar.",
    simulado: false,
  };
  const plan: ContextoPlanCaso = {
    plan_id: "plan-las-condes-vitacura",
    fuente: "Carabineros de Chile (Ley STOP), semanas 47 a 48/2026",
    periodo: "semanas 47 a 48/2026",
    sector: { id: "13114-001", nombre: "Unidad vecinal C1 (LAS CONDES)", comuna: "13114", dano_esperado: 92.6, casos: 36.1, moviles_plan: 1, distancia_m: 1800 },
    nota: "Casos estimados.",
    simulado: true,
  };

  test("calorGeo: un punto por coordenada con n y tipos legibles; sin capa, vacía", () => {
    const g = calorGeo({ puntos_calientes: calor });
    assert.equal(g.features.length, 2);
    assert.deepEqual(g.features[0].geometry, { type: "Point", coordinates: [-70.571, -33.398] });
    assert.deepEqual(g.features[0].properties, { n: 2, tipos: "Robo de vehículo, Robo violento", ultima: "2026-12-05" });
    assert.equal(calorGeo({ puntos_calientes: null }).features.length, 0);
    assert.equal(calorGeo({}).features.length, 0, "argos-agents anterior a #26");
  });

  test("la leyenda cita período y fuente; el popup, fecha y que no está verificado", () => {
    assert.equal(leyendaCalor(calor), "Hechos recientes, 06/11 a 06/12/2026 · 3 hechos · prensa y redes, sin verificar");
    assert.equal(detalleCalor({ n: 1, tipos: "Hurto", ultima: "2026-11-26" }), "1 hecho · último 26/11/2026 · prensa y redes, sin verificar");
    assert.equal(textoTipoHecho("robo-violento"), "Robo violento");
    assert.equal(textoTipoHecho("hurto"), "Hurto");
  });

  test("el sector del plan del turno con su daño esperado", () => {
    assert.equal(textoSectorPlan(plan), "Unidad vecinal C1 (LAS CONDES) · daño esperado 92,6 · 36,1 casos estimados · 1 móvil en el plan");
    assert.match(textoSectorPlan({ ...plan, sector: null }), /no tiene plan del turno/);
    assert.equal(numero(814), "814");
  });
});

describe("vista del caso (#25)", () => {
  test("verbo y quién: el rechazo se ve como rechazo y sin cuenta de otra central", () => {
    assert.equal(verboDecision({ resultado: "rechazada", cambio: "Rechazada por el operador: x" }), "Rechazó");
    assert.equal(verboDecision({ resultado: "cambiada", cambio: "Rechazada por el operador: x" }), "Rechazó", "rechazo viejo");
    assert.equal(verboDecision({ resultado: "cambiada", cambio: "Va lc-r2" }), "Cambió");
    assert.equal(verboDecision({ resultado: "confirmada", cambio: null }), "Confirmó");
    assert.equal(quienDecidio({ central: "municipal-13114", operador: null }), "operador de Seguridad Las Condes");
    assert.equal(quienDecidio({ central: "municipal-13114", operador: "ana@muni.cl" }), "ana@muni.cl");
  });

  test("la insignia dice lo que pasó: sin veto, frenada, rechazada o aviso enviado (D32)", () => {
    const confirmada = { estado: "confirmada" as const };
    assert.equal(textoEstadoPropuesta(confirmada, { resultado: "confirmada", cambio: null, decidido_por: "sistema" }), "Ejecutada sin veto");
    assert.equal(textoEstadoPropuesta(confirmada, { resultado: "confirmada", cambio: null, decidido_por: "operador" }), "Confirmada");
    assert.equal(textoEstadoPropuesta(confirmada, null), "Confirmada");
    const rechazada = { estado: "rechazada" as const };
    assert.equal(textoEstadoPropuesta(rechazada, { resultado: "rechazada", cambio: "Frenada por el operador: ocupada" }), "Frenada");
    assert.equal(textoEstadoPropuesta(rechazada, { resultado: "rechazada", cambio: "Rechazada por el operador: x" }), "Rechazada");
    const aviso = { estado: "confirmada" as const, accion: "aviso.enviar" };
    assert.equal(esAvisoPlaybook(aviso), true);
    assert.equal(textoEstadoPropuesta(aviso, null), "Avisado");
    assert.equal(textoEstadoPropuesta({ estado: "pendiente" as const }, null), "Por decidir");
  });

  test("las vencidas van aparte y no se pueden decidir", () => {
    const p = casoLasCondes.propuestas.find((x) => x.id === "pro_c1phabnp2wpj")!;
    const vencida = { ...p, estado: "vencida" as const, puede_confirmar: false };
    // argos-agents nuevo: vienen en propuestas_vencidas.
    const nuevo: VistaCaso = { ...casoLasCondes, propuestas: [], propuestas_vencidas: [vencida] };
    assert.deepEqual(vencidasPara(nuevo, "municipal-13114").map((x) => x.id), ["pro_c1phabnp2wpj"]);
    assert.equal(propuestasPara(nuevo, "municipal-13114").length, 0);
    // argos-agents anterior: venían mezcladas; la web las separa igual.
    const viejo: VistaCaso = { ...casoLasCondes, propuestas: [vencida] };
    assert.equal(propuestasPara(viejo, "municipal-13114").length, 0);
    assert.equal(vencidasPara(viejo, "municipal-13114").length, 1);
    assert.equal(vencidasPara(viejo, "carabineros").length, 0);
    assert.equal(puedeDecidir(vencida, "municipal-13114"), false);
  });

  test("avisos armados: el más nuevo primero; sin avisos, vacío", () => {
    const aviso = (id: string, armado_en: string) => ({
      id,
      propuesta_id: "pro_1",
      origen: "municipal-13114",
      destino: "carabineros",
      texto: "x",
      armado_en,
      entrega: "simulado_no_enviado" as const,
      simulado: true as const,
    });
    const caso = { avisos: [aviso("a", "2026-12-06T09:00:00Z"), aviso("b", "2026-12-06T09:01:00Z")] };
    assert.deepEqual(avisosDelCaso(caso).map((a) => a.id), ["b", "a"]);
    assert.deepEqual(avisosDelCaso({}), []);
  });

  test("cambiar: el texto sale de la opción que calculó el motor, nunca de un tiempo inventado", () => {
    const alt: AlternativasPropuesta = {
      incidente_id: "inc_1",
      propuesta_id: "pro_1",
      central: "municipal-13114",
      rol: "seguir",
      calculado_en: "2026-12-06T09:00:00Z",
      plan_calculado_en: "2026-12-06T08:59:50Z",
      transcurrido_s: 10,
      original: { unidad: "lc-r1", punto: "pi_a" },
      unidades: [
        { id: "lc-r1", estado: "disponible", actual: true },
        { id: "lc-r2", estado: "disponible", actual: false },
      ],
      puntos: [
        { id: "pi_a", nombre: "Av. Kennedy con Manquehue", ruta: "R1", lat: -33.39, lon: -70.57, eta_auto_s: 120, actual: true },
        { id: "pi_b", nombre: "Cerca de Av. Kennedy con Américo Vespucio", ruta: "R1", lat: -33.4, lon: -70.58, eta_auto_s: 200, actual: false },
      ],
      opciones: [
        { unidad: "lc-r1", punto: "pi_a", eta_unidad_s: 150, eta_auto_s: 120, margen_s: -30, eta_fuente: "matriz" },
        { unidad: "lc-r1", punto: "pi_b", eta_unidad_s: 100, eta_auto_s: 200, margen_s: 100, eta_fuente: "matriz" },
        { unidad: "lc-r2", punto: "pi_a", eta_unidad_s: 60, eta_auto_s: 120, margen_s: 60, eta_fuente: "linea_recta" },
      ],
      fuente: "prueba",
      limites: "prueba",
      avisos: [],
      simulado: true,
    };
    assert.equal(opcionOriginal(alt)?.margen_s, -30);
    assert.equal(textoCambio(alt, "lc-r1", "pi_a"), null, "sin cambio no hay texto");
    assert.equal(textoCambio(alt, "lc-r2", "pi_b"), null, "combinación que el motor no calculó");
    assert.equal(
      textoCambio(alt, "lc-r2", "pi_a"),
      "Cambio: lc-r2 en vez de lc-r1. Llega en 1 min, margen 1 min (la original, recalculada: llega 30 s tarde). Fuente: línea recta, sin matriz.",
    );
    assert.equal(
      textoCambio(alt, "lc-r1", "pi_b"),
      "Cambio: punto «Cerca de Av. Kennedy con Américo Vespucio» en vez de «Av. Kennedy con Manquehue». Llega en 1 min 40 s, margen 1 min 40 s (la original, recalculada: llega 30 s tarde). Fuente: matriz de rutas.",
    );
    assert.equal(textoMargen(null), "sin llegada del auto");
  });
});

describe("ventana de veto (D32) con el ciclo de decisión (#25)", () => {
  const alt: AlternativasPropuesta = {
    incidente_id: "inc_1",
    propuesta_id: "pro_1",
    central: "municipal-13114",
    rol: "seguir",
    calculado_en: "2026-12-06T09:00:00Z",
    plan_calculado_en: "2026-12-06T08:59:50Z",
    transcurrido_s: 10,
    original: { unidad: "lc-r1", punto: "pi_a" },
    unidades: [
      { id: "lc-r1", estado: "disponible", actual: true },
      { id: "lc-r2", estado: "disponible", actual: false },
    ],
    puntos: [{ id: "pi_a", nombre: "Av. Kennedy con Manquehue", ruta: "R1", lat: -33.39, lon: -70.57, eta_auto_s: 120, actual: true }],
    opciones: [
      { unidad: "lc-r1", punto: "pi_a", eta_unidad_s: 150, eta_auto_s: 120, margen_s: -30, eta_fuente: "matriz" },
      { unidad: "lc-r2", punto: "pi_a", eta_unidad_s: 60, eta_auto_s: 120, margen_s: 60, eta_fuente: "matriz" },
    ],
    fuente: "prueba",
    limites: "prueba",
    avisos: [],
    simulado: true,
  };

  test("frenar es el rechazo explícito con motivo", () => {
    assert.deepEqual(cuerpoDecision("frenar", "la unidad está ocupada"), { resultado: "frenada", cambio: "la unidad está ocupada" });
    assert.equal(typeof cuerpoDecision("frenar", ""), "string", "frenar pide motivo");
    assert.deepEqual(normalizarDecision({ resultado: "frenada", motivo: "ocupada", operador: "Intruso" }, "ana@muni.cl"), {
      ok: true,
      datos: { resultado: "frenada", cambio: "ocupada", operador: "ana@muni.cl" },
    });
    assert.equal(normalizarDecision({ resultado: "frenada" }, "ana@muni.cl").ok, false);
  });

  test("cambiar manda la unidad y el punto elegidos: argos-agents ejecuta esa versión", () => {
    const c = cuerpoCambio(alt, "lc-r2", "pi_a");
    assert.equal(typeof c, "object");
    assert.deepEqual((c as { alternativa: unknown }).alternativa, { unidad: "lc-r2", punto: "pi_a" });
    assert.equal((c as { resultado: string }).resultado, "cambiada");
    assert.equal(typeof cuerpoCambio(alt, "lc-r1", "pi_a"), "string", "sin cambio no hay cuerpo");
    const n = normalizarDecision(c, "ana@muni.cl");
    assert.equal(n.ok, true);
    assert.deepEqual(n.ok && n.datos.alternativa, { unidad: "lc-r2", punto: "pi_a" });
    assert.equal(normalizarDecision({ resultado: "cambiada", alternativa: { unidad: "x y", punto: "pi_a" } }, "ana@muni.cl").ok, false);
    assert.equal(normalizarDecision({ resultado: "cambiada", alternativa: { unidad: "lc-r2", punto: "pi_a" } }, "ana@muni.cl").ok, true);
  });

  test("la cuenta regresiva sale de vence_en con el reloj de la página", () => {
    const p = { autonomia: "veto", estado: "pendiente" as const, vence_en: "2026-12-06T09:00:15Z" };
    assert.equal(segundosVeto(p, Date.parse("2026-12-06T09:00:00Z")), 15);
    assert.equal(segundosVeto(p, Date.parse("2026-12-06T09:00:20Z")), 0);
    assert.equal(segundosVeto({ ...p, autonomia: "aprobacion" }, 0), null);
    assert.equal(segundosVeto({ ...p, estado: "confirmada" }, 0), null);
  });

  test("la bitácora dice quién decidió: el sistema o el operador", () => {
    assert.equal(verboDecision({ resultado: "confirmada", cambio: null, decidido_por: "sistema" }), "Ejecutó sin veto");
    assert.equal(quienDecidio({ central: "municipal-13114", operador: "sistema", decidido_por: "sistema" }), "Argos (sistema)");
    assert.equal(verboDecision({ resultado: "rechazada", cambio: "Frenada por el operador: ocupada", decidido_por: "operador" }), "Frenó");
    assert.equal(sinPrefijoRechazo("Frenada por el operador: ocupada"), "ocupada");
    assert.equal(sinPrefijoRechazo("Frenada por el operador."), "");
    assert.equal(quienDecidio({ central: "municipal-13114", operador: null, decidido_por: "operador" }), "operador de Seguridad Las Condes");
  });
});

describe("leyendaCaso", () => {
  test("solo lo que el mapa dibuja: con un solo punto visto no hay «Lo visto»", () => {
    assert.deepEqual(
      leyendaCaso(casoGeneral, false).map((x) => x.texto),
      ["Ruta más probable", "Otras rutas", "Alcance 2 · 5 · 10 min", "Intercepción", "Tramo sin unidad", "Salida sin cubrir"],
    );
  });

  test("atrapado: queda el recorrido visto y la captura", () => {
    const caso = { ...casoGeneral, recorrido: [[-70.57, -33.39], [-70.58, -33.4]] as VistaCaso["recorrido"] };
    assert.deepEqual(
      leyendaCaso(caso, true).map((x) => x.pieza),
      ["visto", "captura"],
    );
  });
});

describe("sospechoso a la vista", () => {
  test("adelantar: sigue el sentido de marcha; sin movimiento, el mismo punto", () => {
    const [lng, lat] = adelantar([-70.6, -33.4], [-70.599, -33.4], 60);
    assert.ok(lng > -70.599);
    assert.ok(Math.abs(lat - -33.4) < 1e-9);
    assert.deepEqual(adelantar(null, [-70.6, -33.4], 60), [-70.6, -33.4]);
    assert.deepEqual(adelantar([-70.6, -33.4], [-70.6, -33.4], 60), [-70.6, -33.4]);
  });
});

describe("la que va adelante", () => {
  test("deLaPunta: de dos que lo siguen, la de adelante en su sentido de marcha", () => {
    const atras = { id: "a", lon: -70.6, lat: -33.4 };
    const punta = { id: "b", lon: -70.599, lat: -33.4 };
    const previa = (id: string): [number, number] => (id === "a" ? [-70.601, -33.4] : [-70.6, -33.4]);
    assert.equal(deLaPunta([atras, punta], previa)?.id, "b");
    assert.equal(deLaPunta([punta], () => null)?.id, "b");
    assert.equal(deLaPunta([], () => null), null);
  });
});
