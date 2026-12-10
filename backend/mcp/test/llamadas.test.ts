import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { faltantes, gravedadMapa, incidentesDeLlamadas, type CrimenLlamada } from "../src/llamadas";

function crimen(id: string, lugar: Partial<CrimenLlamada["lugar"]>, extra: Partial<CrimenLlamada> = {}): CrimenLlamada {
  return {
    id,
    conversation_id: id.replace("LLA-", ""),
    recibido_en: "2026-12-06T21:04:00.000Z",
    actualizado_en: "2026-12-06T21:04:00.000Z",
    version: 1,
    tipo: "portonazo",
    categoria: "ROBOS CON VIOLENCIA E INTIMIDACIÓN",
    gravedad: 6,
    lugar: { texto: "Kennedy con Manquehue", nombre: null, comuna: null, lat: null, lon: null, precision: "sin_ubicar", ...lugar },
    huida: null,
    vehiculo: null,
    personas: null,
    arma: "no_se_sabe",
    descripcion: null,
    fuente: "Llamada a la central (Twilio)",
    simulado: true,
    ...extra,
  };
}

describe("llamadas en el mapa", () => {
  const ubicada = crimen("LLA-CA123", {
    nombre: "Av. Kennedy con Manquehue",
    comuna: "Las Condes",
    lat: -33.398,
    lon: -70.571,
    precision: "lugar_conocido",
  });
  const sinPunto = crimen("LLA-CA999", {}, { tipo: "algo raro", categoria: null, gravedad: null });

  test("solo las que tienen punto y están en la ventana, con gravedad del mapa y distancia", () => {
    const desde = Date.parse("2026-12-06T20:00:00Z");
    const mapa = incidentesDeLlamadas([ubicada, sinPunto], desde, { lng: -70.578, lat: -33.404 });
    assert.equal(mapa.length, 1);
    assert.equal(mapa[0].id, "LLA-CA123");
    assert.equal(mapa[0].gravedad, "alta");
    assert.equal(mapa[0].reportado_por, "Llamada a la central");
    assert.equal(mapa[0].comuna, "Las Condes");
    assert.ok(mapa[0].distancia_m! < 1500);
    assert.equal(incidentesDeLlamadas([ubicada], Date.parse("2026-12-06T22:00:00Z")).length, 0);
  });

  test("gravedad D11 a la del mapa; sin categoría, media", () => {
    assert.equal(gravedadMapa(10), "critica");
    assert.equal(gravedadMapa(6), "alta");
    assert.equal(gravedadMapa(3), "media");
    assert.equal(gravedadMapa(1), "baja");
    assert.equal(gravedadMapa(null), "media");
  });

  test("lo que falta para el operador", () => {
    assert.deepEqual(faltantes(sinPunto), [
      "una esquina o un punto de referencia del lugar",
      "hacia dónde huyeron",
      "en qué vehículo y su patente",
      "si vio un arma",
    ]);
  });
});
