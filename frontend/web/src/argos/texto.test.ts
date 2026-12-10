import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  accionCierre,
  escapeCierre,
  fraccionVeto,
  limpiarTexto,
  limpiarTextos,
  mejoresAlternativas,
  MOTIVOS_FRENO,
  resumenCierre,
  textoDiferenciaMargen,
  textoReloj,
  comunasCaso,
  etiquetaCaso,
  listaY,
  notaZona,
} from "./texto.ts";
import type { AlternativasPropuesta, PropuestaCaso, VistaCaso } from "./tipos.ts";

describe("B1: veto que se usa en vivo", () => {
  it("la barra baja de 1 a 0 con la ventana", () => {
    const fin = "2026-12-06T12:00:25.000Z";
    const t = Date.parse(fin);
    assert.equal(fraccionVeto(fin, t - 25_000, 25), 1);
    assert.equal(fraccionVeto(fin, t - 5_000, 25), 0.2);
    assert.equal(fraccionVeto(fin, t + 1_000, 25), 0);
    assert.equal(fraccionVeto(fin, t - 40_000, 25), 1);
    assert.equal(fraccionVeto(null, t, 25), 0);
  });

  it("frena con motivos de un clic, todos aceptados por argos-web (3 o más letras)", () => {
    assert.deepEqual([...MOTIVOS_FRENO], ["Unidad ocupada", "Riesgo para civiles", "Va otra unidad"]);
    for (const m of MOTIVOS_FRENO) assert.ok(m.length >= 3);
  });

  it("dice contra qué compara la diferencia de margen", () => {
    assert.equal(textoDiferenciaMargen(48), "48 s más de margen");
    assert.equal(textoDiferenciaMargen(-72), "1 min 12 s menos de margen");
    assert.equal(textoDiferenciaMargen(120), "2 min más de margen");
    assert.equal(textoDiferenciaMargen(0.2), "mismo margen");
  });

  it("muestra como mucho 3 alternativas, sin la original, por margen", () => {
    const op = (unidad: string, punto: string, margen_s: number | null, eta_unidad_s = 60) => ({
      unidad,
      punto,
      eta_unidad_s,
      eta_auto_s: 100,
      margen_s,
      eta_fuente: "matriz" as const,
    });
    const alt = {
      original: { unidad: "lc-r1", punto: "p1" },
      puntos: [
        { id: "p1", nombre: "Kennedy con Manquehue" },
        { id: "p2", nombre: "Kennedy con Vespucio" },
      ],
      opciones: [op("lc-r1", "p1", 10), op("lc-r2", "p1", 58), op("lc-r2", "p2", -5), op("cb-r1", "p2", null, 30), op("cb-r2", "p2", 20), op("cb-r1", "p1", 5)],
    } as unknown as AlternativasPropuesta;
    const filas = mejoresAlternativas(alt);
    assert.equal(filas.length, 3);
    assert.deepEqual(
      filas.map((f) => [f.unidad, f.punto, f.delta_s]),
      [
        ["lc-r2", "p1", 48],
        ["cb-r2", "p2", 10],
        ["cb-r1", "p1", -5],
      ],
    );
    assert.equal(filas[0].nombrePunto, "Kennedy con Manquehue");
  });
});

describe("B3: cierre con momento propio", () => {
  it("reloj T+ desde que se abrió el caso", () => {
    assert.equal(textoReloj(142), "T+02:22");
    assert.equal(textoReloj(3725), "T+1:02:05");
    assert.equal(textoReloj(-3), "T+00:00");
  });

  const prop = (id: string, unidad: string, rol: PropuestaCaso["rol"], nombre: string): PropuestaCaso =>
    ({ id, central: "carabineros", unidad, rol, destino: { lat: 0, lon: 0, nombre }, estado: "confirmada", accion: "unidad.despachar" }) as PropuestaCaso;
  const base = {
    resultado: "atrapado" as const,
    incidente: { abierto_en: "2026-12-06T12:00:00.000Z", centrales: [{}, {}, {}] } as unknown as VistaCaso["incidente"],
    propuestas: [prop("p1", "lc-r1", "seguir", "Kennedy con Manquehue"), prop("p2", "cb-r2", "interceptar", "Kennedy con Vespucio")],
    decisiones: [
      { propuesta_id: "p2", central: "carabineros", resultado: "confirmada", cambio: null, hora: "2026-12-06T12:00:40.000Z", operador: "sistema", decidido_por: "sistema" },
      { propuesta_id: "p1", central: "municipal-13114", resultado: "confirmada", cambio: null, hora: "2026-12-06T12:00:50.000Z", operador: "sistema", decidido_por: "sistema" },
    ] as VistaCaso["decisiones"],
  };

  it("sin `final`: la acción que cortó la ruta, sin hora ni duración inventadas", () => {
    const c = resumenCierre(base);
    assert.ok(c);
    assert.equal(c.unidad, "cb-r2");
    assert.equal(c.central, "carabineros");
    assert.equal(c.rol, "interceptar");
    assert.equal(c.punto, "Kennedy con Vespucio");
    assert.equal(c.hora, null);
    assert.equal(c.duracion_s, null);
    assert.equal(c.centrales, 3);
  });

  it("con `final` (D2): unidad, central y hora del final", () => {
    const c = resumenCierre({
      ...base,
      final: { resultado: "atrapado", hora: "2026-12-06T12:02:22.000Z", unidad: "lc-r1", central: "municipal-13114", lat: 0, lon: 0 },
    });
    assert.ok(c);
    assert.equal(c.unidad, "lc-r1");
    assert.equal(c.central, "municipal-13114");
    assert.equal(c.duracion_s, 142);
    assert.equal(c.punto, "Kennedy con Manquehue");
  });

  const enEscena = (id: string, central: string) =>
    [{ id, central, en_plan: true, estado: "ocupada", lat: 0, lon: 0 }] as unknown as VistaCaso["unidades"];

  it("sin `final`: manda la unidad que quedó en escena, la misma que marca el mapa", () => {
    const c = resumenCierre({ ...base, unidades: enEscena("lc-r1", "municipal-13114") });
    assert.ok(c);
    assert.equal(c.unidad, "lc-r1");
    assert.equal(c.central, "municipal-13114");
    assert.equal(c.punto, "Kennedy con Manquehue");
  });

  it("sin `final`: la unidad en escena aunque la central que mira no vea su propuesta", () => {
    const c = resumenCierre({
      ...base,
      propuestas: base.propuestas.filter((p) => p.id === "p1"),
      unidades: enEscena("cb-r2", "carabineros"),
    });
    assert.ok(c);
    assert.equal(c.unidad, "cb-r2");
    assert.equal(c.central, "carabineros");
    assert.equal(c.punto, null);
    assert.equal(c.rol, null);
  });

  it("abierto: sin cierre", () => {
    assert.equal(resumenCierre({ ...base, resultado: null }), null);
  });
});

describe("cierre según cómo terminó (choque, a pie, panne)", () => {
  it("el evento manda sobre el rol de la misión", () => {
    assert.equal(accionCierre({ rol: "interceptar", como: "choque" }), "lo detuvo tras el choque");
    assert.equal(accionCierre({ rol: "seguir", como: "a_pie" }), "los alcanzó a pie");
    assert.equal(accionCierre({ rol: "interceptar", como: null }), "cortó la ruta");
  });

  it("el escape dice cómo se fueron", () => {
    assert.equal(escapeCierre({ como: "choque" }), "chocó y huyeron a pie");
    assert.equal(escapeCierre({ como: "sin_rastro" }), "se perdió el rastro");
    assert.equal(escapeCierre({ como: null }), null);
  });
});

describe("D33: el dashboard no dice «simulado»", () => {
  it("quita la palabra de los textos de argos-agents sin dejarlos cojos", () => {
    assert.equal(limpiarTexto("Simulado. Se ejecuta en 15 s, salvo que el operador frene."), "Se ejecuta en 15 s, salvo que el operador frene.");
    assert.equal(limpiarTexto("Simulado: el móvil lc-m12 ve un auto gris."), "El móvil lc-m12 ve un auto gris.");
    assert.equal(limpiarTexto("Orquestador de Argos: expediente del incidente (simulado)"), "Orquestador de Argos: expediente del incidente");
    assert.equal(limpiarTexto("Se ejecuta en 15 s, salvo que el operador frene. Simulado."), "Se ejecuta en 15 s, salvo que el operador frene.");
    assert.equal(limpiarTexto("Sin la palabra"), "Sin la palabra");
  });

  it("deja las claves y los valores de enumeración", () => {
    const v = limpiarTextos({ simulada: true, entrega: "simulado_no_enviado", fuente: "Motor táctico de Argos (simulado). Tiempos: Mapbox", n: 3 });
    assert.deepEqual(v, { simulada: true, entrega: "simulado_no_enviado", fuente: "Motor táctico de Argos. Tiempos: Mapbox", n: 3 });
  });
});

describe("etiquetas del caso sin id", () => {
  it("dice el tipo y las comunas, con flecha si cruzó", () => {
    assert.equal(etiquetaCaso({ tipo: "robo_vehiculo", comuna_origen: "13114", comuna_actual: "13132" }), "Robo de vehículo · Las Condes → Vitacura");
    assert.equal(etiquetaCaso({ tipo: "robo_vehiculo", comuna_origen: "13114", comuna_actual: "13114" }), "Robo de vehículo · Las Condes");
    assert.equal(comunasCaso({ comuna_actual: null }), "");
  });

  it("une con «y» y omite las partes en 0", () => {
    assert.equal(listaY(["2", "5", "10"]), "2, 5 y 10");
    assert.equal(listaY(["2"]), "2");
    const zona = { velocidad_kmh: 36, isocronas: [2, 5, 10].map((minutos) => ({ minutos, anillo: [] })) };
    const punto = (unidad: string | null) => ({ id: "p", ruta: "R1", lat: 0, lon: 0, eta_auto_s: 1, unidad, eta_unidad_s: null, margen_s: null });
    assert.equal(
      notaZona({ zona, puntos: [punto("cb-r2"), punto(null), punto(null)], sin_cobertura: [] }),
      "Zona alcanzable a 36 km/h: 2, 5 y 10 min · 1 punto con unidad · 2 salidas sin unidad",
    );
    assert.equal(notaZona({ zona: null, puntos: [], sin_cobertura: [] }), "");
  });
});
