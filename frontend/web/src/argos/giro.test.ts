// Ruta favorita y su giro en el mapa (A3).
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { favoritaDe, giroReciente, nombreRuta, puntoALo, puntoRotulo, rutasCasoGeo, textoGiro } from "./adaptadores.ts";
import type { GiroRuta, RutaResumen } from "./tipos.ts";

const ruta = (id: string, probabilidad: number, polilinea: [number, number][]): RutaResumen => ({ id, probabilidad, duracion_s: null, polilinea });
// Dos rutas que comparten el primer tramo hacia el oriente y después se separan.
const COMUN: [number, number][] = [[-70.571, -33.398], [-70.566, -33.396]];
const NORTE = ruta("R1", 0.36, [...COMUN, [-70.566, -33.39], [-70.566, -33.38]]);
const SUR = ruta("R2", 0.39, [...COMUN, [-70.566, -33.402], [-70.566, -33.412]]);

const giro = (extra: Partial<GiroRuta> = {}): GiroRuta => ({
  hora: "2026-12-06T13:32:53.171Z",
  de: { id: "R1", probabilidad: 0.356, polilinea: NORTE.polilinea },
  a: { id: "R2", probabilidad: 0.39, antes: 0.329 },
  reanclada: false,
  senal: { id: "sen_1", puerta: "llamada", fuente: "llamada", hora: "2026-12-06T13:32:53.000Z", lat: -33.39, lon: -70.56 },
  ...extra,
});

describe("ruta favorita", () => {
  test("es la más probable y va marcada en el GeoJSON", () => {
    const caso = { rutas: [NORTE, SUR] };
    assert.equal(favoritaDe(caso), "R2");
    const geo = rutasCasoGeo(caso);
    assert.deepEqual(
      geo.features.map((f) => [f.properties.id, f.properties.favorita]),
      [["R1", false], ["R2", true]],
    );
    assert.equal(favoritaDe({ rutas: [] }), null);
  });

  test("el rótulo va donde la ruta ya es solo suya, no en el tramo común", () => {
    const p = puntoRotulo(NORTE.polilinea, [SUR.polilinea]);
    assert.ok(p[1] > -33.395, `rótulo en el tramo norte, no en el común: ${p}`);
    assert.deepEqual(puntoALo(NORTE.polilinea, 0), NORTE.polilinea[0]);
    assert.deepEqual(puntoALo(NORTE.polilinea, 1), NORTE.polilinea.at(-1));
  });
});

describe("giro de la favorita", () => {
  test("chip: de qué ruta a cuál y por qué señal, con la probabilidad de antes", () => {
    const t = textoGiro(giro());
    assert.match(t.titulo, /^Ruta 1 → Ruta 2 · por otra llamada \(\d\d:\d\d:\d\d\)$/);
    assert.equal(t.detalle, "Ruta 2: 33 → 39 %");
    assert.match(textoGiro(giro({ senal: { ...giro().senal!, puerta: "monitoreo", fuente: "terreno" } })).titulo, /por avistamiento de patrulla/);
  });

  test("re-anclada: no compara ids ni inventa la probabilidad de antes", () => {
    const t = textoGiro(giro({ reanclada: true, a: { id: "R1", probabilidad: 0.5, antes: null } }));
    assert.match(t.titulo, /^Rutas recalculadas desde lo visto · por otra llamada/);
    assert.ok(!t.titulo.includes("→"));
    assert.equal(t.detalle, "Ruta 1 ahora es la más probable (50 %)");
  });

  test("sin señal conocida no dice «por»", () => {
    assert.equal(textoGiro(giro({ senal: null })).titulo, "Ruta 1 → Ruta 2");
  });

  test("solo es novedad por unos segundos", () => {
    assert.equal(giroReciente(giro(), "2026-12-06T13:33:00.000Z", 12), true);
    assert.equal(giroReciente(giro(), "2026-12-06T13:33:20.000Z", 12), false);
    assert.equal(giroReciente(null, "2026-12-06T13:33:00.000Z"), false);
    assert.equal(nombreRuta("R3"), "Ruta 3");
    assert.equal(nombreRuta("X"), "X");
  });
});
