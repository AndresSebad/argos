import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ClienteAgentes, type Unidad } from "../src/agentes_cliente";
import { asignadasA, CENTRALES_MUNDO, conMision, estadoTexto, llamadasResueltas, masCercana, resumenUnidad, unidadesDelMundo } from "../src/patrullas";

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
  mundo_vivo: true,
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

describe("patrullas: asignación a llamadas", () => {
  const EN_RUTA: Unidad = {
    ...UNIDAD,
    id: "lc-r2",
    estado: "en_ruta",
    mision: { incidente_id: "INC-9", fase: "ida", destino: { lat: -33.41, lon: -70.58 }, ruta: [[-70.57, -33.4], [-70.58, -33.41]], llega_en: "2026-12-06T21:10:00-03:00" },
  };
  const nombre = () => "Central";

  test("la misión trae las llamadas del incidente (del tablero) y su ruta", () => {
    const r = resumenUnidad(EN_RUTA, nombre, new Map([["INC-9", ["LLA-1", "LLA-2"]]]));
    assert.deepEqual(r.mision?.llamadas, ["LLA-1", "LLA-2"]);
    assert.equal(r.mision?.ruta.length, 2);
    assert.equal(r.mision?.fase, "ida");
  });

  test("despachada directo a una llamada: la llamada es el incidente", () => {
    const r = resumenUnidad({ ...EN_RUTA, mision: { ...EN_RUTA.mision!, incidente_id: "LLA-7" } }, nombre);
    assert.deepEqual(r.mision?.llamadas, ["LLA-7"]);
  });

  test("en ronda no hay misión aunque quede una vieja", () => {
    assert.equal(resumenUnidad({ ...EN_RUTA, estado: "disponible" }, nombre).mision, null);
  });

  test("asignadasA y masCercana: la más cercana en ronda, nunca una con misión", () => {
    const lejos = resumenUnidad({ ...UNIDAD, id: "cb-r1", lat: -33.5, lon: -70.7 }, nombre);
    const cerca = resumenUnidad(UNIDAD, nombre);
    const ocupada = resumenUnidad(EN_RUTA, nombre, new Map([["INC-9", ["LLA-1"]]]));
    const todas = [lejos, cerca, ocupada];
    assert.deepEqual(asignadasA(todas, "LLA-1").map((u) => u.id), ["lc-r2"]);
    assert.deepEqual(asignadasA(todas, "LLA-3"), []);
    // lc-r2 está más cerca del punto pero va en misión.
    const r = masCercana(todas, { lat: -33.41, lon: -70.58 });
    assert.equal(r?.unidad.id, "lc-r1");
    assert.ok(r!.distancia_m > 1000 && r!.distancia_m < 1700);
    assert.equal(masCercana([ocupada], { lat: -33.41, lon: -70.58 }), null);
    // Una del replay (sin mundo_vivo) nunca se elige, aunque esté en ronda y al lado.
    const replay = resumenUnidad({ ...UNIDAD, id: "lc-m07", mundo_vivo: undefined, lat: -33.41, lon: -70.58 }, nombre);
    assert.equal(masCercana([replay, cerca], { lat: -33.41, lon: -70.58 })?.unidad.id, "lc-r1");
  });

  test("unidadesDelMundo cruza las misiones con el tablero", async () => {
    const { e } = enlace((r) =>
      new URL(r.url).pathname === "/api/tablero" ? Response.json({ incidentes: [{ id: "INC-9", llamadas: ["LLA-1"] }] }) : Response.json([EN_RUTA]),
    );
    const { unidades } = await unidadesDelMundo(new ClienteAgentes(e as never), ["municipal-13114"], nombre);
    assert.deepEqual(unidades[0].mision?.llamadas, ["LLA-1"]);
  });
});

describe("patrullas: llamadas resueltas al llegar", () => {
  test("lleva cada llegada a su llamada: directa o por el incidente del orquestador", async () => {
    const { e } = enlace((r) => {
      const ruta = new URL(r.url).pathname;
      if (ruta === "/api/tablero") return Response.json({ incidentes: [{ id: "INC-9", llamadas: ["llam-a", "llam-b"] }] });
      if (ruta === "/api/centrales/municipal-13114/llegadas") {
        return Response.json([
          { incidente_id: "INC-9", llamada_id: "llam-a", unidad_id: "lc-r1", llego_en: "2026-12-06T21:10:00Z" },
          { incidente_id: "llam-c", llamada_id: null, unidad_id: "lc-r2", llego_en: "2026-12-06T21:12:00Z" },
        ]);
      }
      if (ruta === "/api/centrales/carabineros/llegadas") {
        return Response.json([{ incidente_id: "INC-9", llamada_id: null, unidad_id: "cb-r1", llego_en: "2026-12-06T21:15:00Z" }]);
      }
      if (ruta.endsWith("/llegadas")) return Response.json([]);
      return new Response("no", { status: 404 });
    });
    const r = await llamadasResueltas(new ClienteAgentes(e as never));
    assert.deepEqual(r.get("llam-a"), { unidad: "lc-r1", central: "municipal-13114", en: "2026-12-06T21:10:00Z" });
    assert.equal(r.get("llam-c")?.unidad, "lc-r2");
    // Sin llamada_id, el incidente del orquestador marca todas sus llamadas (llam-a ya tenía una).
    assert.equal(r.get("llam-b")?.unidad, "cb-r1");
    assert.equal(r.get("llam-a")?.unidad, "lc-r1");
  });

  test("sin hack-agents, nada resuelto (el mapa sigue)", async () => {
    assert.equal((await llamadasResueltas(new ClienteAgentes(undefined))).size, 0);
    const { e } = enlace(() => new Response("caído", { status: 500 }));
    assert.equal((await llamadasResueltas(new ClienteAgentes(e as never))).size, 0);
  });
});

