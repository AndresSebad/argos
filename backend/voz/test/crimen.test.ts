import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  armarCrimen,
  buscarEsquina,
  categoriaDe,
  comunaDe,
  lugarConocido,
  numerosPermitidos,
  sinDatosPersonales,
  ubicar,
} from "../src/crimen";
import { faltantes, type EntradaLlamada } from "../../shared/voz/contrato";

const AHORA = new Date("2026-12-06T21:04:00Z");

const llamadaBase = (conversation_id = "CA1"): EntradaLlamada => ({
  conversation_id,
  tipo: "portonazo",
  lugar: "Kennedy con Manquehue",
  huida: "por Kennedy hacia el poniente",
  vehiculo: "sedán gris",
  personas: 2,
  arma: "si",
});

describe("lista blanca", () => {
  test("normaliza los números a dígitos", () => {
    const p = numerosPermitidos("+56 9 1111 2222, +1 (415) 555-0100");
    assert.ok(p.has("56911112222"));
    assert.ok(p.has("14155550100"));
  });

  test("sin lista no hay nadie autorizado", () => {
    assert.equal(numerosPermitidos(undefined).size, 0);
    assert.equal(numerosPermitidos("123").size, 0);
  });
});

describe("armar el crimen", () => {
  test("lo ubica, con categoría y gravedad", async () => {
    const c = await armarCrimen(llamadaBase(), null, AHORA);
    assert.equal(c.id, "LLA-CA1");
    assert.equal(c.categoria, "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
    assert.equal(c.gravedad, 6);
    assert.equal(c.lugar.precision, "lugar_conocido");
    assert.equal(c.lugar.comuna, "Las Condes");
    assert.equal(c.fuente, "Llamada a la central (Twilio)");
    assert.equal(c.simulado, true); // contrato con argos-agents
    assert.deepEqual(faltantes(c), []);
  });

  test("una corrección actualiza el mismo crimen", async () => {
    const primero = await armarCrimen(llamadaBase(), null, AHORA);
    const c = await armarCrimen({ ...llamadaBase(), personas: 3 }, primero, new Date("2026-12-06T21:05:00Z"));
    assert.equal(c.id, primero.id);
    assert.equal(c.version, 2);
    assert.equal(c.personas, 3);
    assert.equal(c.recibido_en, primero.recibido_en);
  });

  test("pide lo que falta y no inventa", async () => {
    const { huida, vehiculo, ...sinDatos } = llamadaBase();
    const c = await armarCrimen({ ...sinDatos, arma: "no_se_sabe" }, null, AHORA);
    assert.deepEqual(faltantes(c), ["hacia dónde huyeron", "en qué vehículo y su patente", "si vio un arma"]);
    assert.equal(c.huida, null);
    assert.equal(c.vehiculo, null);
    assert.equal(c.arma, "no_se_sabe");
  });

  test("la categoría dada (por el LLM) manda sobre las reglas", async () => {
    const c = await armarCrimen(llamadaBase(), null, AHORA, undefined, "HURTOS");
    assert.equal(c.categoria, "HURTOS");
    assert.equal(c.gravedad, 3);
  });
});

describe("privacidad", () => {
  test("conserva patentes, RUT y teléfonos para identificar el delito", () => {
    assert.equal(sinDatosPersonales("sedán gris patente BBCL-12"), "sedán gris patente BBCL-12");
    assert.equal(sinDatosPersonales("auto AB1234"), "auto AB1234");
    assert.equal(sinDatosPersonales("RUT 12.345.678-9"), "RUT 12.345.678-9");
    assert.equal(sinDatosPersonales("llamar al +56 9 1234 5678"), "llamar al +56 9 1234 5678");
    assert.equal(sinDatosPersonales("dos tipos en un auto gris"), "dos tipos en un auto gris");
  });

  test("el número que llama no queda en el crimen", async () => {
    const c = await armarCrimen(llamadaBase(), null, AHORA);
    assert.doesNotMatch(JSON.stringify(c), /1111|2222/);
  });
});

describe("tipo y ubicación", () => {
  test("categoría de Carabineros desde el tipo", () => {
    assert.equal(categoriaDe("Portonazo"), "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
    assert.equal(categoriaDe("un motochorro"), "ROBOS POR SORPRESA");
    assert.equal(categoriaDe("me robaron el auto"), null);
    assert.equal(categoriaDe("robo de auto"), "ROBOS DE VEHÍCULOS Y SUS ACCESORIOS");
    assert.equal(categoriaDe("algo raro"), null);
  });

  test("comuna por los límites BCN", () => {
    assert.equal(comunaDe(-70.57118, -33.39793), "Las Condes");
    assert.equal(comunaDe(-70.59404, -33.40195), "Vitacura");
    assert.equal(comunaDe(-71.5, -33.0), null);
  });

  test("lugar conocido solo con coincidencia completa", () => {
    assert.equal(lugarConocido("Av. Kennedy con Manquehue")?.id, "kennedy-manquehue");
    assert.equal(lugarConocido("kennedy y manquehue")?.id, "kennedy-manquehue");
    assert.equal(lugarConocido("Apoquindo con Tobalaba"), null);
    assert.equal(lugarConocido("Manquehue"), null);
  });

  test("esquinas de OSM, aunque una calle pase sobre la otra", () => {
    const r1 = buscarEsquina("Apoquindo con Tobalaba");
    assert.equal(r1?.tipo, "esquina");
    if (r1?.tipo === "esquina") assert.ok(Math.abs(r1.lat - -33.4182) < 0.001 && Math.abs(r1.lon - -70.6015) < 0.001);
    // Manquehue pasa sobre Kennedy: no comparten nodo en OSM.
    const r2 = buscarEsquina("Av. Kennedy y Manquehue");
    assert.equal(r2?.tipo, "esquina");
    if (r2?.tipo === "esquina") assert.ok(Math.abs(r2.lat - -33.3979) < 0.001 && Math.abs(r2.lon - -70.5713) < 0.001);
    assert.equal(buscarEsquina("Tobalaba"), null);
    assert.equal(buscarEsquina("Calle Inventada con Otra Inventada"), null);
  });

  test("una esquina tiene prioridad sobre el geocodificador", async () => {
    const l = await ubicar("Apoquindo con Tobalaba", null, async () => ({ lon: -70.557, lat: -33.477, nombre: "Tobalaba, Peñalolén" }));
    assert.equal(l.precision, "esquina");
    assert.equal(l.lat, -33.418);
  });

  test("lugar desconocido: usa el geocodificador y redondea a ~100 m", async () => {
    const l = await ubicar("Costanera Center", "Providencia", async () => ({
      lon: -70.601234,
      lat: -33.417654,
      nombre: "Av. Apoquindo & Av. Tobalaba",
    }));
    assert.equal(l.precision, "geocodificado");
    assert.equal(l.lat, -33.418);
    assert.equal(l.lon, -70.601);
  });

  test("esquina mal transcrita: tolera g/j, h muda, gua/hua y artículos que faltan", () => {
    for (const dicho of ["Jerónimo Alderete con Gualtatas", "Gualtatas con Jerónimo Alderete", "Geronimo de Alderete y Las Hualtatas"]) {
      const r = buscarEsquina(dicho);
      assert.equal(r?.tipo, "esquina", dicho);
      if (r?.tipo === "esquina") {
        assert.equal(r.comuna, "Vitacura", dicho);
        assert.ok(Math.abs(r.lat - -33.3916) < 0.001 && Math.abs(r.lon - -70.563) < 0.001, dicho);
      }
    }
    assert.equal(buscarEsquina("Calle Inventada con Otra Inventada"), null);
  });

  test("sin comuna dicha, un resultado del geocodificador fuera de la etapa no se acepta", async () => {
    const l = await ubicar("Calle Rara con Otra Rara", null, async () => ({ lon: -70.561, lat: -33.527, nombre: "Jardín Alto, La Florida" }));
    assert.equal(l.precision, "sin_ubicar");
    assert.equal(l.lat, null);
    // Si la persona dijo esa comuna, sí se acepta.
    const l2 = await ubicar("Calle Rara con Otra Rara", "La Florida", async () => ({ lon: -70.561, lat: -33.527, nombre: "Jardín Alto, La Florida" }));
    assert.equal(l2.precision, "geocodificado");
  });

  test("si el geocodificador cae fuera de la RM, queda sin ubicar", async () => {
    const l = await ubicar("Calle inventada 123", null, async () => ({ lon: -71.5, lat: -33.0, nombre: "x" }));
    assert.equal(l.precision, "sin_ubicar");
    assert.equal(l.lat, null);
  });
});
