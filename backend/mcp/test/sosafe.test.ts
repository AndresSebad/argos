import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { filtrarPorComuna, fotosSosafe, leerSosafe, limpiarTexto, reporteEnMapa, resolverTiposSosafe, type ReporteEnMapa } from "../src/sosafe";
import { DatoNoEncontrado } from "../src/datos";
import { nombresComunas } from "../src/lugares";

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

describe("reportes_sosafe: entradas tolerantes", () => {
  test("tipos como los dice la gente", () => {
    assert.deepEqual(resolverTiposSosafe("encerronas"), ["Encerrona"]);
    assert.deepEqual(resolverTiposSosafe("sospechoso"), ["Actividad sospechosa"]);
    assert.deepEqual(resolverTiposSosafe("robos").sort(), ["Robo a casa", "Robo a persona", "Robo de vehículo", "Robo frustrado"]);
    assert.throws(() => resolverTiposSosafe("mascotas"), (e: unknown) => e instanceof DatoNoEncontrado && /Encerrona/.test(e.message));
  });

  test("comuna por parte del nombre, sin tildes; ambigua devuelve opciones", () => {
    const r = (comuna: string) => ({ ...reporteEnMapa(fila)!, comuna }) as ReporteEnMapa;
    const lista = [r("Las Condes"), r("Ñuñoa"), r("Santiago")];
    const todas = nombresComunas();
    assert.deepEqual(filtrarPorComuna(lista, "nunoa", todas).map((x) => x.comuna), ["Ñuñoa"]);
    assert.deepEqual(filtrarPorComuna(lista, "condes", todas).map((x) => x.comuna), ["Las Condes"]);
    assert.deepEqual(filtrarPorComuna(lista, "Santiago", todas).map((x) => x.comuna), ["Santiago"]); // exacta gana a Estación Central…
    assert.throws(() => filtrarPorComuna(lista, "san", todas), /puede ser/);
  });
});

describe("sosafe: fotos", () => {
  test("solo las fotos que subió el vecino, sin parámetros y hasta 3", () => {
    const media = JSON.stringify([
      { mimeType: "image/jpeg", url: "https://report-files.sosafeapp.com/media_1_A.jpg?token=x" },
      { mimeType: "image/jpeg", url: "https://report-maps.sosafeapp.com/mapa.png" },
      { mimeType: "video/mp4", url: "https://report-files.sosafeapp.com/media_2.mp4" },
      { mimeType: "image/png", url: "https://report-files.sosafeapp.com/media_3.png" },
      { mimeType: "image/png", url: "https://otro.com/media_4.png" },
      { url: "https://report-files.sosafeapp.com/media_5.webp" },
      { mimeType: "image/jpeg", url: "https://report-files.sosafeapp.com/media_6.jpg" },
    ]);
    assert.deepEqual(fotosSosafe(media), [
      "https://report-files.sosafeapp.com/media_1_A.jpg",
      "https://report-files.sosafeapp.com/media_3.png",
      "https://report-files.sosafeapp.com/media_5.webp",
    ]);
  });

  test("sin media, JSON roto o solo el mapa de SoSafe: sin fotos", () => {
    assert.deepEqual(fotosSosafe(null), []);
    assert.deepEqual(fotosSosafe("no es json"), []);
    assert.deepEqual(fotosSosafe('{"url":"x"}'), []);
    assert.deepEqual(fotosSosafe(JSON.stringify([{ url: "https://report-maps.sosafeapp.com/a.png", mimeType: "image/jpeg" }])), []);
  });
});
