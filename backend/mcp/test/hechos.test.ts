import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DatoNoEncontrado } from "../src/datos";
import { hechoEnMapa, NO_DELITOS, resolverTiposHecho, TIPOS_HECHO } from "../src/hechos";

describe("resolverTiposHecho", () => {
  test("como lo dice la gente", () => {
    assert.deepEqual(resolverTiposHecho("balazos"), ["disparos"]);
    assert.deepEqual(resolverTiposHecho("Balacera"), ["disparos"]);
    assert.deepEqual(resolverTiposHecho("tiroteo"), ["disparos"]);
    assert.deepEqual(resolverTiposHecho("turbazo"), ["robo-violento"]);
    assert.deepEqual(resolverTiposHecho("portonazos"), ["robo-violento"]);
    assert.deepEqual(resolverTiposHecho("balaceras en Ñuñoa"), ["disparos"]);
  });

  test("tipos de ingest y nombres", () => {
    assert.deepEqual(resolverTiposHecho("homicidios"), ["homicidio"]);
    assert.deepEqual(resolverTiposHecho("robo-violento"), ["robo-violento"]);
    assert.deepEqual(resolverTiposHecho("Delito sexual"), ["delito-sexual"]);
    assert.deepEqual(resolverTiposHecho("narcotráfico"), ["drogas"]);
  });

  test("robo a secas son todos los robos", () => {
    const robos = resolverTiposHecho("robos");
    assert.ok(robos.includes("robo-violento") && robos.includes("robo-vehiculo") && robos.length >= 5);
  });

  test("lo que no reconoce vuelve con la lista de tipos", () => {
    assert.throws(() => resolverTiposHecho("xyz"), (e: unknown) => e instanceof DatoNoEncontrado && /Tipos: homicidio/.test(e.message));
  });

  test("accidentes e incendios no son tipos de delito", () => {
    for (const t of NO_DELITOS) assert.equal(TIPOS_HECHO[t], undefined);
  });
});

describe("hechoEnMapa", () => {
  test("marcador de prensa con gravedad por tipo y distancia", () => {
    const h = hechoEnMapa(
      {
        item_id: "abc",
        comuna: "Ñuñoa",
        tipo: "disparos",
        fuentes: "google_news,prensa",
        fecha: "2026-11-30T03:09:00+00:00",
        titulo: "Balacera en Ñuñoa",
        url: null,
        lat: -33.456,
        lon: -70.6,
        lugar: "Plaza Ñuñoa",
        precision: "hito",
        menciones: 3,
      },
      { lng: -70.6, lat: -33.455 },
    );
    assert.equal(h.id, "hecho-abc");
    assert.equal(h.origen, "prensa");
    assert.equal(h.tipo, "Disparos");
    assert.equal(h.gravedad, "critica");
    assert.equal(h.reportado_en, "2026-11-30T03:09:00.000Z");
    assert.deepEqual(h.medios, ["google_news", "prensa"]);
    assert.ok(h.distancia_m! > 100 && h.distancia_m! < 120);
  });
});
