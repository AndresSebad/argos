import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  alertasDeVigias,
  avisosDelCaso,
  cajaCaso,
  centralesVerComo,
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
  textoCambio,
  textoMargen,
  textoTipo,
  tramosGeo,
  vence,
  vencidasPara,
  verboDecision,
  zonaGeo,
} from "./adaptadores.ts";
import type { AlternativasPropuesta, EstadoCiudad, IncidenteTablero, Tablero, VistaCaso } from "./tipos.ts";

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
  test("el clic del operador arma el cuerpo, sin operador (lo pone hack-web); rechazar es explícito", () => {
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

describe("vista del caso (#25)", () => {
  test("verbo y quién: el rechazo se ve como rechazo y sin cuenta de otra central", () => {
    assert.equal(verboDecision({ resultado: "rechazada", cambio: "Rechazada por el operador: x" }), "Rechazó");
    assert.equal(verboDecision({ resultado: "cambiada", cambio: "Rechazada por el operador: x" }), "Rechazó", "rechazo viejo");
    assert.equal(verboDecision({ resultado: "cambiada", cambio: "Va lc-r2" }), "Cambió");
    assert.equal(verboDecision({ resultado: "confirmada", cambio: null }), "Confirmó");
    assert.equal(quienDecidio({ central: "municipal-13114", operador: null }), "operador de Seguridad Las Condes");
    assert.equal(quienDecidio({ central: "municipal-13114", operador: "ana@muni.cl" }), "ana@muni.cl");
  });

  test("las vencidas van aparte y no se pueden decidir", () => {
    const p = casoLasCondes.propuestas.find((x) => x.id === "pro_c1phabnp2wpj")!;
    const vencida = { ...p, estado: "vencida" as const, puede_confirmar: false };
    // hack-agents nuevo: vienen en propuestas_vencidas.
    const nuevo: VistaCaso = { ...casoLasCondes, propuestas: [], propuestas_vencidas: [vencida] };
    assert.deepEqual(vencidasPara(nuevo, "municipal-13114").map((x) => x.id), ["pro_c1phabnp2wpj"]);
    assert.equal(propuestasPara(nuevo, "municipal-13114").length, 0);
    // hack-agents anterior: venían mezcladas; la web las separa igual.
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
