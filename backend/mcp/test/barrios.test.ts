import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { LUGARES_CONOCIDOS, lugarConocido, lugarMencionado } from "../src/barrios";
import { normalizar } from "../src/datos";
import { comunaEn, ubicarLugar } from "../src/lugares";

describe("lugarConocido", () => {
  test("barrios e hitos por su nombre popular, sin tildes ni mayúsculas", () => {
    assert.equal(lugarConocido("Barrio Bellavista")?.nombre, "Barrio Bellavista");
    assert.equal(lugarConocido("bellavista")?.nombre, "Barrio Bellavista");
    assert.equal(lugarConocido("el sector Bellavista")?.nombre, "Barrio Bellavista");
    assert.equal(lugarConocido("Plaza Italia")?.nombre, "Plaza Baquedano (Plaza Italia)");
    assert.equal(lugarConocido("plaza de la dignidad")?.nombre, "Plaza Baquedano (Plaza Italia)");
    assert.equal(lugarConocido("Barrio Lastarria, Santiago")?.nombre, "Barrio Lastarria");
    assert.equal(lugarConocido("Cerro Santa Lucía")?.nombre, "Cerro Santa Lucía");
    assert.equal(lugarConocido("parque o’higgins")?.nombre, "Parque O'Higgins");
    assert.equal(lugarConocido("UDD")?.nombre, "Universidad del Desarrollo (campus Las Condes)");
    assert.equal(lugarConocido("la Universidad del Desarrollo")?.nombre, "Universidad del Desarrollo (campus Las Condes)");
  });

  test("no tapa calles ni comunas que se llaman igual", () => {
    assert.equal(lugarConocido("Bellavista 0550"), null);
    assert.equal(lugarConocido("Bellavista, La Florida"), null);
    assert.equal(lugarConocido("Brasil"), null); // Av. Brasil
    assert.equal(lugarConocido("Italia"), null); // Av. Italia
    assert.equal(lugarConocido("Estación Central"), null); // la comuna
    assert.equal(lugarConocido("Barrio Brasil")?.nombre, "Barrio Brasil");
  });

  test("cada punto cae dentro de su comuna (o de una de las que cruza)", () => {
    for (const l of LUGARES_CONOCIDOS) {
      const c = comunaEn(l);
      assert.ok(c, `${l.nombre} cae fuera de la RM`);
      if (l.comunas) {
        assert.ok(
          l.comunas.some((n) => normalizar(n) === normalizar(c.nombre)),
          `${l.nombre} cae en ${c.nombre}, no en ${l.comunas.join(" / ")}`,
        );
      }
    }
  });

  test("los alias no se repiten entre lugares", () => {
    const vistos = new Map<string, string>();
    for (const l of LUGARES_CONOCIDOS) {
      for (const a of l.alias) {
        assert.ok(!vistos.has(a) || vistos.get(a) === l.nombre, `"${a}" está en ${vistos.get(a)} y ${l.nombre}`);
        vistos.set(a, l.nombre);
      }
    }
  });
});

describe("lugarMencionado", () => {
  test("encuentra el lugar dentro de un texto más largo", () => {
    const udd = "Universidad del Desarrollo (campus Las Condes)";
    assert.equal(lugarMencionado("Están robando en la UDD!!")?.nombre, udd);
    assert.equal(lugarMencionado("Campus UDD San Carlos de Apoquindo")?.nombre, udd);
    assert.equal(lugarMencionado("Universidad del Desarrollo campus San Carlos de Apoquindo")?.nombre, udd);
    assert.equal(lugarMencionado("balacera cerca de Plaza Italia")?.nombre, "Plaza Baquedano (Plaza Italia)");
  });

  test("solo palabras completas", () => {
    assert.equal(lugarMencionado("asaltaron a un estudiante en la calle"), null);
    assert.equal(lugarMencionado("Cuddle"), null);
  });
});

describe("ubicarLugar con un lugar conocido", () => {
  test("no llama a Mapbox y trae radio, comunas y nota", async () => {
    const [b] = await ubicarLugar("Barrio Bellavista", "token-que-no-se-usa");
    assert.equal(b.precision, "barrio");
    assert.equal(b.radio_m, 600);
    assert.deepEqual(b.comunas?.map((c) => c.nombre), ["Recoleta", "Providencia"]);
    assert.match(b.nota ?? "", /Pío Nono/);
    assert.ok(b.comuna === "Recoleta" || b.comuna === "Providencia");
  });
});
