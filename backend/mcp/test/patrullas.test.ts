import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ClienteAgentes, type Unidad } from "../src/agentes_cliente";
import { CENTRALES_MUNDO, conMision, estadoTexto, resumenUnidad, unidadesDelMundo } from "../src/patrullas";

function enlace(responder: (r: Request) => Response | Promise<Response>) {
  const pedidos: { metodo: string; ruta: string; cuerpo: unknown }[] = [];
  const e = {
    async fetch(r: Request) {
      const url = new URL(r.url);
      pedidos.push({ metodo: r.method, ruta: url.pathname + url.search, cuerpo: r.method === "POST" ? await r.clone().json() : null });
      return responder(r);
    },
  };
  return { e, pedidos };
}

const UNIDAD: Unidad = {
  id: "lc-r1",
  fuerza: "seguridad_municipal",
  central: "municipal-13114",
  comuna: "13114",
  lat: -33.4,
  lon: -70.57,
  estado: "disponible",
  actualizada_en: "2026-12-06T21:06:00-03:00",
  simulada: true,
};

describe("patrullas: helpers", () => {
  test("estadoTexto traduce los estados del contrato", () => {
    assert.equal(estadoTexto("disponible"), "en ronda");
    assert.equal(estadoTexto("en_ruta"), "asignada, en ruta");
    assert.equal(estadoTexto("ocupada"), "asignada, en atención");
    assert.equal(estadoTexto("otro"), "otro");
  });

  test("conMision distingue ronda de misión", () => {
    assert.equal(conMision("disponible"), false);
    assert.equal(conMision("en_ruta"), true);
    assert.equal(conMision("ocupada"), true);
  });

  test("resumenUnidad trae el resumen con su fuente", () => {
    const r = resumenUnidad(UNIDAD, () => "Seguridad municipal de Las Condes");
    assert.equal(r.id, "lc-r1");
    assert.equal(r.central_nombre, "Seguridad municipal de Las Condes");
    assert.equal(r.estado_texto, "en ronda");
    assert.equal(r.simulado, true);
  });
});

describe("patrullas: cliente", () => {
  test("arma las rutas del contrato", async () => {
    const { e, pedidos } = enlace(() => Response.json([UNIDAD]));
    const c = new ClienteAgentes(e as never);
    await c.unidadesDe("municipal-13114");
    await c.despacharMovil("municipal-13114", "lc-r1", { lat: -33.4, lon: -70.57, operador: "op" });
    await c.liberarMovil("municipal-13114", "lc-r1", "op");
    assert.deepEqual(
      pedidos.map((p) => `${p.metodo} ${p.ruta}`),
      [
        "GET /api/centrales/municipal-13114/unidades",
        "POST /api/centrales/municipal-13114/moviles/lc-r1/despacho",
        "POST /api/centrales/municipal-13114/moviles/lc-r1/liberar",
      ],
    );
    assert.deepEqual(pedidos[1].cuerpo, { lat: -33.4, lon: -70.57, operador: "op" });
    assert.deepEqual(pedidos[2].cuerpo, { operador: "op" });
  });

  test("unidadesDelMundo trae las unidades de las centrales pedidas", async () => {
    const { e } = enlace(() => Response.json([UNIDAD]));
    const c = new ClienteAgentes(e as never);
    const { unidades, actualizado_en } = await unidadesDelMundo(c, ["municipal-13114", "carabineros"], () => "Central");
    assert.equal(unidades.length, 2);
    assert.equal(unidades[0].id, "lc-r1");
    assert.equal(actualizado_en, "2026-12-06T21:06:00-03:00");
  });

  test("CENTRALES_MUNDO cubre las municipalidades de D23 y Carabineros", () => {
    assert.deepEqual([...CENTRALES_MUNDO], ["municipal-13114", "municipal-13132", "municipal-13115", "municipal-13123", "carabineros"]);
  });
});
