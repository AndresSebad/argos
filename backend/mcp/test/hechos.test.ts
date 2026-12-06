import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DatoNoEncontrado } from "../src/datos";
import { hechoEnMapa, hechosDibujables, NO_DELITOS, resolverTiposHecho, TIPOS_HECHO, ubicarPorMencion } from "../src/hechos";
import type { FilaHecho } from "../src/datos";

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

describe("hechos de redes sin punto propio", () => {
  const post: FilaHecho = {
    item_id: "udd",
    comuna: "Las Condes",
    tipo: "robo-otros",
    fuentes: "x",
    fecha: "2026-12-06T09:11:00+00:00",
    titulo: "Están robando en la UDD",
    url: null,
    lat: -33.41,
    lon: -70.55,
    lugar: null,
    precision: "comuna",
    menciones: 1,
  };

  test("el post que nombra la UDD se dibuja en la UDD", () => {
    const f = ubicarPorMencion(post)!;
    assert.equal(f.lat, -33.3921);
    assert.equal(f.lon, -70.5017);
    assert.match(f.lugar!, /Universidad del Desarrollo.*nombrado en el texto/);
    assert.equal(f.precision, "hito");
    assert.equal(hechoEnMapa(f).reportado_por, "Redes sociales (sin verificar)");
  });

  test("un lugar de otra comuna o ningún lugar: no se inventa un punto", () => {
    assert.equal(ubicarPorMencion({ ...post, comuna: "Santiago" }), null);
    assert.equal(ubicarPorMencion({ ...post, titulo: "Están robando en el paradero" }), null);
  });

  test("hechosDibujables deja los precisos y los ubicados por mención", () => {
    const preciso = { ...post, item_id: "p", titulo: "Robo en Apoquindo 3000", precision: "calle" };
    const sinLugar = { ...post, item_id: "s", titulo: "Robos en Las Condes" };
    assert.deepEqual(hechosDibujables([preciso, post, sinLugar]).map((f) => f.item_id), ["p", "udd"]);
  });
});
