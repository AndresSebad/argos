import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  type BaseD1,
  consultaSosafe,
  desdeSosafe,
  fechaSosafe,
  type FilaSosafe,
  filaAReporte,
  FUENTE_SOSAFE,
  leerSosafe,
  limpiarTexto,
  textoFechaSosafe,
  VENTANA_SOSAFE_MS,
} from "./sosafe.ts";

const filas: FilaSosafe[] = JSON.parse(readFileSync(new URL("../../fixtures/argos/sosafe-filas.json", import.meta.url), "utf8"));

describe("limpiarTexto", () => {
  test("quita teléfonos, correos, RUT, URLs y patentes", () => {
    const casos: [string, string][] = [
      ["llamar al +56 9 1234 5678 ya", "llamar al [teléfono] ya"],
      ["fono 912345678", "fono [teléfono]"],
      ["fijo (2) 2345-6789", "fijo [teléfono]"],
      ["escribir a vecino.prueba@ejemplo.cl", "escribir a [correo]"],
      ["RUT 12.345.678-9 y 9876543-K", "RUT [RUT] y [RUT]"],
      ["ver https://ejemplo.cl/x?y=1 y www.ejemplo.cl", "ver [enlace] y [enlace]"],
      ["auto BBCL·23 gris", "auto [patente] gris"],
      ["auto bbcl23 gris", "auto [patente] gris"],
      ["patente antigua AB-1234", "patente antigua [patente]"],
      ["patente AB CD 12", "patente [patente]"],
      ["patente HJKL 23", "patente [patente]"],
      ["auto patente hjkl 23 huyó", "auto patente [patente] huyó"],
      ["moto patente JKL12", "moto patente [patente]"],
      ["auto HJKL 23 gris y moto JKL12", "auto [patente] gris y moto [patente]"],
      ["llamar 22 345 6789", "llamar [teléfono]"],
      ["fono 9 876 543 21", "fono [teléfono]"],
    ];
    for (const [entrada, salida] of casos) assert.equal(limpiarTexto(entrada), salida, entrada);
  });

  test("no tapa direcciones, años ni horas", () => {
    assert.equal(limpiarTexto("Av. Kennedy 5413 a las 21:30, desde el año 2024"), "Av. Kennedy 5413 a las 21:30, desde el año 2024");
    assert.equal(limpiarTexto("Robo en Kennedy con Manquehue, Las Condes, a las 21:30"), "Robo en Kennedy con Manquehue, Las Condes, a las 21:30");
    // Tapar de más no expone datos: "DE 2024" en mayúsculas parece una patente antigua.
    assert.equal(limpiarTexto("DE 2024"), "[patente]");
  });

  test("deja una línea y corta en 140 con elipsis", () => {
    assert.equal(limpiarTexto("  uno\n\n dos\tTres  "), "uno dos Tres");
    const largo = limpiarTexto("a".repeat(300));
    assert.equal(largo.length, 140);
    assert.ok(largo.endsWith("…"));
    assert.equal(limpiarTexto(null), "");
  });
});

describe("fechas", () => {
  test("created_at del recolector es UTC", () => {
    assert.equal(fechaSosafe("2026-12-06 08:15:34"), "2026-12-06T08:15:34.000Z");
    assert.equal(fechaSosafe("2026-12-06T07:20:00Z"), "2026-12-06T07:20:00.000Z");
    assert.equal(fechaSosafe("no es fecha"), null);
    assert.equal(textoFechaSosafe(Date.parse("2026-12-06T08:15:34.000Z")), "2026-12-06 08:15:34");
  });

  test("desde: 48 h por defecto y tope de 7 días", () => {
    const ahora = Date.parse("2026-12-06T09:00:00Z");
    assert.equal(desdeSosafe(null, ahora), ahora - VENTANA_SOSAFE_MS);
    assert.equal(desdeSosafe("abc", ahora), ahora - VENTANA_SOSAFE_MS);
    assert.equal(desdeSosafe(String(ahora - 3_600_000), ahora), ahora - 3_600_000);
    assert.equal(desdeSosafe("1", ahora), ahora - 7 * 24 * 3_600_000);
  });
});

describe("filaAReporte", () => {
  const reportes = filas.map(filaAReporte);

  test("solo tipos de seguridad con coordenadas", () => {
    assert.deepEqual(
      reportes.map((r) => r?.id ?? null),
      ["sosafe-900001", "sosafe-900002", "sosafe-900003", "sosafe-900004", null, null],
    );
  });

  test("forma publicada: 4 decimales, ISO, texto limpio y fuente", () => {
    assert.deepEqual(reportes[0], {
      id: "sosafe-900001",
      tipo: "Robo a persona",
      gravedad: "alta",
      lng: -70.5943,
      lat: -33.4168,
      reportado_en: "2026-12-06T08:40:12.000Z",
      texto: "Texto de prueba: le quitaron el celular a la salida del metro. Llamar al [teléfono] o escribir a [correo]",
      fuente: FUENTE_SOSAFE,
    });
    assert.match(reportes[1]!.texto, /\[patente\]/);
    assert.match(reportes[2]!.texto, /\[RUT\]/);
    assert.equal(reportes[2]!.gravedad, "baja");
  });

  test("nunca publica uuid, share_url, media ni likes", () => {
    const conTodo = { ...filas[0], uuid: "u-1", share_url: "https://x", media: "[]", likes: 3, comments: 1 } as FilaSosafe;
    const r = filaAReporte(conTodo)!;
    for (const clave of ["uuid", "share_url", "media", "likes", "comments", "description", "lugar"]) {
      assert.equal(clave in r, false, clave);
    }
  });
});

describe("leerSosafe", () => {
  test("pide solo las columnas publicables y filtra por tipo y fecha", async () => {
    let sql = "";
    let valores: unknown[] = [];
    const db: BaseD1 = {
      prepare(s) {
        sql = s;
        return {
          bind(...v) {
            valores = v;
            return { all: async <T>() => ({ results: filas as T[] }) };
          },
        };
      },
    };
    const lista = await leerSosafe(db, Date.parse("2026-12-05T09:00:00Z"));
    assert.equal(lista.length, 4);
    assert.equal(sql, consultaSosafe());
    assert.doesNotMatch(sql, /uuid|share_url|media|likes/);
    assert.equal(valores.at(-1), "2026-12-05 09:00:00");
    assert.ok(valores.includes("Robo a persona"));
  });

  test("sin binding o con error: lista vacía", async () => {
    assert.deepEqual(await leerSosafe(undefined, 0), []);
    const rota: BaseD1 = {
      prepare() {
        throw new Error("no such table: reports");
      },
    };
    const original = console.warn;
    console.warn = () => {};
    try {
      assert.deepEqual(await leerSosafe(rota, 0), []);
    } finally {
      console.warn = original;
    }
  });
});
