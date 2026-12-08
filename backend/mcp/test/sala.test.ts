import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DatoNoEncontrado } from "../src/datos";
import { FaltaConfirmacion } from "../src/durante";
import {
  declararDemo,
  elegirIncidente,
  horaAIso,
  limpiarTexto,
  resolverCentral,
  resumirBandeja,
  resumirAlternativas,
  resumirCiudad,
  resumirVista,
  textoEvento,
  validarDecision,
} from "../src/sala";
import { CIUDAD, EVENTOS, INDICE, NOMBRES, PROPUESTA, VISTA } from "./fixtures/agentes";

// Imita Datos.resolverComuna con las comunas de la etapa 1.
const COMUNAS = [
  { id: 13114, nombre: "LAS CONDES" },
  { id: 13132, nombre: "VITACURA" },
  { id: 13115, nombre: "LO BARNECHEA" },
  { id: 13123, nombre: "PROVIDENCIA" },
];
async function resolverComuna(texto: string) {
  const clave = texto.toUpperCase().trim();
  const c = COMUNAS.find((x) => String(x.id) === clave || x.nombre === clave || x.nombre.includes(clave));
  if (!c) throw new DatoNoEncontrado(`No encontré la comuna "${texto}".`);
  return c;
}

describe("resolverCentral", () => {
  test("acepta fuerzas, códigos y comunas sin tildes", async () => {
    assert.equal((await resolverCentral("Carabineros de Chile", resolverComuna)).id, "carabineros");
    assert.equal((await resolverCentral("PDI", resolverComuna)).id, "pdi");
    assert.equal((await resolverCentral("vista general", resolverComuna)).id, "general");
    assert.equal((await resolverCentral("municipal-13114", resolverComuna)).id, "municipal-13114");
    assert.equal((await resolverCentral("sc-vitacura", resolverComuna)).id, "municipal-13132");
    assert.equal((await resolverCentral("Seguridad Ciudadana de Las Condes", resolverComuna)).id, "municipal-13114");
    const lc = await resolverCentral("las condes", resolverComuna);
    assert.deepEqual(lc, { id: "municipal-13114", nombre: "Seguridad municipal de Las Condes" });
  });

  test("sin comuna falla con un mensaje útil", async () => {
    await assert.rejects(resolverCentral("seguridad ciudadana", resolverComuna), DatoNoEncontrado);
    await assert.rejects(resolverCentral("marte", resolverComuna), /No encontré la comuna/);
  });
});

describe("privacidad", () => {
  test("oculta RUT, teléfonos y patentes", () => {
    const t = limpiarTexto("RUT 12.345.678-9, fono +56 9 1234 5678, patente ABCD12 y BB-1234");
    assert.equal(t, "RUT [RUT oculto], fono [teléfono oculto], patente [patente oculta] y [patente oculta]");
  });

  test("oculta el nombre de quien se presenta", () => {
    assert.equal(
      limpiarTexto("Hola, soy Carla Muñoz, vivo en Kennedy 5400"),
      "Hola, soy [nombre oculto], vivo en Kennedy 5400",
    );
    assert.equal(limpiarTexto("me llamo carla muñoz y estoy en Apoquindo"), "me llamo [nombre oculto] y estoy en Apoquindo");
    assert.equal(limpiarTexto("soy vecino de Kennedy"), "soy vecino de Kennedy");
  });

  test("no confunde frases con patentes", () => {
    assert.equal(limpiarTexto("en la de 12 de Kennedy"), "en la de 12 de Kennedy");
  });

  test("corta textos largos", () => {
    assert.equal(limpiarTexto("a".repeat(500), 10)?.length, 10);
  });
});

describe("resumirCiudad", () => {
  test("ordena por prioridad, usa nombres y oculta la patente", () => {
    const r = resumirCiudad(CIUDAD, NOMBRES);
    assert.equal(r.incidentes_activos[0].id, "inc_portonazo1");
    assert.equal(r.incidentes_activos[0].comuna, "Vitacura");
    assert.equal(r.incidentes_activos[0].vehiculo?.patente_registrada, true);
    assert.ok(!JSON.stringify(r).includes("ABCD12"));
    assert.equal(r.vigias[0].comuna, "Las Condes");
    assert.equal(r.conteo.alertas_vigia, 1);
    assert.equal(r.demo.demo, true);
    assert.ok(r.demo.demos < r.demo.total);
  });

  test("filtra por comunas", () => {
    const r = resumirCiudad(CIUDAD, NOMBRES, ["13123"]);
    assert.equal(r.incidentes_activos.length, 1);
    assert.equal(r.incidentes_activos[0].comuna, "Providencia");
    assert.equal(r.unidades_por_central.length, 0);
    assert.equal(r.demo.demo, false);
  });
});

describe("elegirIncidente", () => {
  test("por id, por pista o el único abierto", () => {
    assert.equal(elegirIncidente("inc_portonazo1", INDICE, NOMBRES), "inc_portonazo1");
    assert.equal(elegirIncidente("vitacura", INDICE, NOMBRES), "inc_portonazo1");
    assert.equal(elegirIncidente("robo telefono", INDICE, NOMBRES), "inc_telefono22");
    assert.equal(elegirIncidente(undefined, [INDICE[0]], NOMBRES), "inc_portonazo1");
  });

  test("si hay varios, devuelve las opciones", () => {
    assert.throws(() => elegirIncidente(undefined, INDICE, NOMBRES), /Hay 2 incidentes abiertos/);
    assert.throws(() => elegirIncidente("robo", INDICE, NOMBRES), /varios incidentes/);
    assert.throws(() => elegirIncidente(undefined, [], NOMBRES), /iniciar_replay/);
  });
});

describe("horaAIso", () => {
  test("HH:MM toma el día y la zona del incidente", () => {
    assert.equal(horaAIso("21:05", "2026-12-06T21:04:00-03:00"), "2026-12-06T21:05:00-03:00");
    assert.equal(horaAIso("21:05:30", "2026-12-06T21:04:00-03:00"), "2026-12-06T21:05:30-03:00");
    assert.equal(horaAIso("2026-12-06T21:05:00Z", null), "2026-12-06T21:05:00Z");
    assert.throws(() => horaAIso("25:00", "2026-12-06T21:04:00-03:00"), DatoNoEncontrado);
    assert.throws(() => horaAIso("ayer", null), /Hora no válida/);
  });
});

describe("resumirVista", () => {
  test("procedencia, privacidad y bitácora filtrada por audiencia", () => {
    const r = resumirVista(VISTA, EVENTOS, NOMBRES, { maxEventos: 30 });
    assert.deepEqual(
      r.procedencia.vehiculo?.map((p) => p.tipo),
      ["senal", "hallazgo"],
    );
    assert.equal(r.senales[0].extracto, "Me robaron el auto, RUT [RUT oculto]");
    assert.ok(!JSON.stringify(r).includes("ABCD12"));
    assert.ok(!JSON.stringify(r).includes("1234 5678"));
    // Vitacura no ve la propuesta de Carabineros.
    assert.equal(r.bitacora.total, 3);
    assert.equal(r.bitacora.eventos[1].texto, "Cruzó de Las Condes a Vitacura.");
    assert.equal(r.propuestas[0].puede_confirmar, true);
    assert.equal(r.centrales_sumadas[1].nombre, "Seguridad municipal de Vitacura");
    assert.equal(r.demo.demo, true);
  });

  test("rebobina la bitácora a una hora", () => {
    const r = resumirVista(VISTA, EVENTOS, NOMBRES, { maxEventos: 30, hasta: "2026-12-06T21:05:00-03:00" });
    assert.equal(r.bitacora.total, 1);
    assert.equal(r.periodo.hasta, "2026-12-06T21:05:00-03:00");
  });

  test("sin incidente falla", () => {
    assert.throws(() => resumirVista({ ...VISTA, incidente: null }, [], NOMBRES, { maxEventos: 5 }), DatoNoEncontrado);
  });
});

describe("textoEvento", () => {
  test("una frase por tipo, sin datos personales", () => {
    const t = textoEvento(EVENTOS[2], NOMBRES);
    assert.match(t, /Seguridad municipal de Vitacura: interceptar con vit-m2 en Kennedy con Padre Hurtado/);
  });
});

describe("bandeja y decisión", () => {
  const vitacura = { id: "municipal-13132", nombre: "Seguridad municipal de Vitacura" };

  test("bandeja solo con pendientes", () => {
    const r = resumirBandeja(vitacura, [PROPUESTA, { ...PROPUESTA, id: "pro_vieja", estado: "confirmada" }], NOMBRES);
    assert.equal(r.total, 1);
    assert.equal(r.pendientes[0].id, PROPUESTA.id);
    assert.ok(!r.pendientes[0].motivo?.includes("5678"));
  });

  test("sin confirmación del operador no decide", () => {
    assert.throws(
      () => validarDecision({ confirmado_por_operador: false, resultado: "aprobar" }, vitacura, PROPUESTA.id, [PROPUESTA]),
      FaltaConfirmacion,
    );
  });

  test("la vista general no decide", () => {
    assert.throws(
      () => validarDecision({ confirmado_por_operador: true, resultado: "aprobar" }, { id: "general", nombre: "" }, PROPUESTA.id, [PROPUESTA]),
      /no confirma nada/,
    );
  });

  test("solo la central dueña y solo pendientes", () => {
    const carabineros = { id: "carabineros", nombre: "Carabineros" };
    assert.throws(
      () => validarDecision({ confirmado_por_operador: true, resultado: "aprobar" }, carabineros, PROPUESTA.id, []),
      /no está pendiente en la bandeja de Carabineros/,
    );
    assert.throws(
      () => validarDecision({ confirmado_por_operador: true, resultado: "aprobar" }, vitacura, PROPUESTA.id, [{ ...PROPUESTA, estado: "vencida" }]),
      /ya no está pendiente/,
    );
  });

  test("cambiar sin texto ni opción es pedir las opciones: no exige el cambio", () => {
    const pide = validarDecision({ confirmado_por_operador: true, resultado: "cambiar" }, vitacura, PROPUESTA.id, [PROPUESTA]);
    assert.deepEqual(pide.datos, { resultado: "cambiada", operador: "chat-mcp", cambio: null });
    const ok = validarDecision(
      { confirmado_por_operador: true, resultado: "cambiar", cambio: "Mejor en Kennedy con Vitacura" },
      vitacura,
      PROPUESTA.id,
      [PROPUESTA],
    );
    assert.deepEqual(ok.datos, { resultado: "cambiada", operador: "chat-mcp", cambio: "Mejor en Kennedy con Vitacura" });
    const elegida = validarDecision(
      { confirmado_por_operador: true, resultado: "cambiar", cambio_unidad: "vit-m3" },
      vitacura,
      PROPUESTA.id,
      [PROPUESTA],
    );
    assert.deepEqual(elegida.datos, { resultado: "cambiada", operador: "chat-mcp", cambio: null });
  });

  test("cambiar con sus opciones: cada una con el nombre del punto", () => {
    const r = resumirAlternativas({
      incidente_id: "inc_1",
      propuesta_id: PROPUESTA.id,
      central: "municipal-13132",
      rol: "interceptar",
      calculado_en: "2026-12-06T21:06:00-03:00",
      plan_calculado_en: "2026-12-06T21:05:50-03:00",
      transcurrido_s: 10,
      original: { unidad: "vit-m2", punto: "destino" },
      unidades: [{ id: "vit-m2", estado: "disponible", actual: true }, { id: "vit-m3", estado: "disponible", actual: false }],
      puntos: [{ id: "p1", nombre: "Kennedy con Padre Hurtado", ruta: "r1", lat: -33.39, lon: -70.56, eta_auto_s: 400, actual: false }],
      opciones: [
        { unidad: "vit-m3", punto: "p1", eta_unidad_s: 300, eta_auto_s: 400, margen_s: 100, eta_fuente: "matriz" },
        { unidad: "vit-m2", punto: "destino", eta_unidad_s: 335, eta_auto_s: null, margen_s: null, eta_fuente: "matriz" },
      ],
      fuente: "argos-agents",
      limites: "ETA por matriz",
      avisos: [],
    });
    assert.equal(r.opciones[0].punto_nombre, "Kennedy con Padre Hurtado");
    assert.equal(r.opciones[0].margen_s, 100);
    assert.equal(r.opciones[1].punto_nombre, "destino");
    assert.equal(r.plan_calculado_en, "2026-12-06T21:05:50-03:00");
  });

  test("aprobar arma una decisión confirmada", () => {
    const ok = validarDecision({ confirmado_por_operador: true, resultado: "aprobar", operador: "op-17" }, vitacura, PROPUESTA.id, [PROPUESTA]);
    assert.deepEqual(ok.datos, { resultado: "confirmada", operador: "op-17", cambio: null });
  });

  test("frenar arma una decisión frenada (sin cambio obligatorio)", () => {
    const ok = validarDecision({ confirmado_por_operador: true, resultado: "frenar", operador: "op-17" }, vitacura, PROPUESTA.id, [PROPUESTA]);
    assert.deepEqual(ok.datos, { resultado: "frenada", operador: "op-17", cambio: null });
  });
});

test("declararDemo", () => {
  assert.equal(declararDemo([]).demo, false);
  assert.match(declararDemo([{ demo: true }]).texto, /Todo viene de la demo/);
});
