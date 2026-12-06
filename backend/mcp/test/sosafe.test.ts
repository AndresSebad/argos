import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { leerSosafe, limpiarTexto, reporteEnMapa } from "../src/sosafe";

const fila = {
  id: 7,
  type_name: "Robo a persona",
  description: "Me robaron el celular, llamar al +56 9 1234 5678 o escribir a juan@correo.cl",
  lat: -33.39213,
  lng: -70.50171,
  created_at: "2026-12-06 08:15:34",
};

describe("SoSafe en el mapa", () => {
  test("reporte de seguridad: marcador con comuna, gravedad y texto limpio", () => {
    const r = reporteEnMapa(fila, { lng: -70.5017, lat: -33.3921 })!;
    assert.equal(r.id, "sosafe-7");
    assert.equal(r.origen, "sosafe");
    assert.equal(r.gravedad, "alta");
    assert.equal(r.comuna, "Las Condes");
    assert.equal(r.reportado_en, "2026-12-06T08:15:34.000Z");
    assert.equal(r.lat, -33.3921);
    assert.ok(!r.titulo!.includes("5678") && !r.titulo!.includes("juan@"));
    assert.ok(r.distancia_m! < 5);
  });

  test("fuera de la RM, sin tipo de seguridad o accidente: no entra", () => {
    assert.equal(reporteEnMapa({ ...fila, lat: -36.82, lng: -73.05 }), null); // Concepción
    assert.equal(reporteEnMapa({ ...fila, type_name: "Mascota perdida" }), null);
    assert.equal(reporteEnMapa({ ...fila, type_name: "Accidente" }), null);
    assert.equal(reporteEnMapa({ ...fila, created_at: null }), null);
  });

  test("limpia patentes y RUT", () => {
    assert.equal(limpiarTexto("auto BBCL-12 de 12.345.678-9"), "auto [patente] de [RUT]");
  });

  test("sin binding o con error de la base: lista vacía", async () => {
    assert.deepEqual(await leerSosafe(undefined, 48), []);
    const rota = { prepare: () => { throw new Error("no such table"); } } as unknown as D1Database;
    assert.deepEqual(await leerSosafe(rota, 48), []);
  });
});
