import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  alertasDeVigias,
  cajaCaso,
  calorGeo,
  detalleCalor,
  leyendaCalor,
  numero,
  textoSectorPlan,
  textoTipoHecho,
  centralesVerComo,
  cuerpoDecision,
  duracion,
  hace,
  incidenteVista,
  nivelDe,
  nombreCentral,
  nombreComuna,
  normalizarDecision,
  ordenarIncidentes,
  propuestasPara,
  puedeDecidir,
  recorridoGeo,
  resumenPatrullas,
  rutasCasoGeo,
  rutasCiudadGeo,
  textoTipo,
  tramosGeo,
  vence,
  zonaGeo,
} from "./adaptadores.ts";
import type { CapaPuntosCalientes, ContextoPlanCaso, EstadoCiudad, IncidenteTablero, Tablero, VistaCaso } from "./tipos.ts";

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
  test("el clic del operador arma el cuerpo, sin operador (lo pone hack-web)", () => {
    assert.deepEqual(cuerpoDecision("confirmar"), { resultado: "confirmada" });
    assert.deepEqual(cuerpoDecision("rechazar", "la unidad está en otro procedimiento"), {
      resultado: "cambiada",
      cambio: "Rechazada por el operador: la unidad está en otro procedimiento",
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
      datos: { resultado: "cambiada", operador: "ana@muni.cl", cambio: "Rechazada por el operador: sin unidad" },
    });
    // El cuerpo que ya armó la web (rechazo como "cambiada") pasa igual.
    const web = cuerpoDecision("rechazar", "sin unidad");
    assert.deepEqual(normalizarDecision(web, "ana@muni.cl"), { ok: true, datos: { ...(web as object), operador: "ana@muni.cl" } });
    assert.equal(normalizarDecision({ resultado: "confirmada" }, "   ").ok, false);
    assert.equal(normalizarDecision({ resultado: "cambiada" }, "ana@muni.cl").ok, false);
    assert.equal(normalizarDecision({ resultado: "despachar" }, "ana@muni.cl").ok, false);
    assert.equal(normalizarDecision(null, "ana@muni.cl").ok, false);
  });
});

describe("contexto del lugar (#26, #30)", () => {
  // Forma de hack-agents (src/historial/hechos.ts y src/mundo/plan.ts): datos de prueba.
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
    assert.equal(calorGeo({}).features.length, 0, "hack-agents anterior a #26");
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
