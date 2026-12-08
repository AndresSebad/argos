import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { AgentesNoDisponible, ClienteAgentes, type Enlace } from "../src/agentes_cliente";
import { DatoNoEncontrado } from "../src/datos";
import { CIUDAD } from "./fixtures/agentes";

/** Un binding falso que guarda las peticiones y responde lo que se le diga. */
function enlace(responder: (r: Request) => Response | Promise<Response>) {
  const pedidos: { metodo: string; ruta: string; cuerpo: unknown }[] = [];
  const e: Enlace = {
    async fetch(r) {
      const url = new URL(r.url);
      pedidos.push({ metodo: r.method, ruta: url.pathname + url.search, cuerpo: r.method === "POST" ? await r.clone().json() : null });
      return responder(r);
    },
  };
  return { e, pedidos };
}

describe("ClienteAgentes", () => {
  test("sin binding responde un error claro", async () => {
    const c = new ClienteAgentes(undefined);
    assert.equal(c.conectado, false);
    await assert.rejects(c.estadoCiudad(), (e) => e instanceof AgentesNoDisponible && /service binding AGENTS/.test(e.message));
  });

  test("arma las rutas /api/... del contrato", async () => {
    const { e, pedidos } = enlace(() => Response.json({}));
    const c = new ClienteAgentes(e);
    await c.estadoCiudad();
    await c.incidentes();
    await c.verIncidente("inc_1", "municipal-13114", "2026-12-06T21:05:00-03:00");
    await c.eventos("inc_1", 0, "general");
    await c.bandeja("carabineros");
    await c.decidir("carabineros", "pro_1", { resultado: "confirmada", operador: "op", cambio: null });
    await c.iniciarReplay("las-condes-vitacura");
    await c.avanzarReplay("21:06:30");
    await c.avanzarReplay();
    assert.deepEqual(
      pedidos.map((p) => `${p.metodo} ${p.ruta}`),
      [
        "GET /api/ciudad",
        "GET /api/incidentes",
        "GET /api/incidentes/inc_1?central=municipal-13114&t=2026-12-06T21%3A05%3A00-03%3A00",
        "GET /api/incidentes/inc_1/eventos?desde=0&central=general",
        "GET /api/centrales/carabineros/bandeja",
        "POST /api/centrales/carabineros/propuestas/pro_1/decision",
        "POST /api/replay/iniciar",
        "POST /api/replay/avanzar",
        "POST /api/replay/avanzar",
      ],
    );
    assert.deepEqual(pedidos[5].cuerpo, { resultado: "confirmada", operador: "op", cambio: null });
    assert.deepEqual(pedidos[6].cuerpo, { escenario: "las-condes-vitacura" });
    assert.deepEqual(pedidos[7].cuerpo, { hasta: "21:06:30" });
    assert.deepEqual(pedidos[8].cuerpo, {});
  });

  test("devuelve el JSON con `simulada` de argos-agents traducido a `demo`", async () => {
    // argos-agents responde con su nombre interno; el MCP lo recibe como `demo`.
    const crudo = JSON.parse(JSON.stringify(CIUDAD).replaceAll('"demo":', '"simulada":'));
    const { e } = enlace(() => Response.json(crudo));
    assert.deepEqual(await new ClienteAgentes(e).estadoCiudad(), CIUDAD);
  });

  test("traduce los errores de argos-agents", async () => {
    const con = (estado: number, error: string) =>
      new ClienteAgentes(enlace(() => Response.json({ error }, { status: estado })).e);
    await assert.rejects(con(404, "Ruta no encontrada").bandeja("pdi"), (e) => e instanceof AgentesNoDisponible && /todavía no expone GET \/api\/centrales\/pdi\/bandeja/.test(e.message));
    await assert.rejects(con(501, "pendiente: ReplayRunner.iniciar").iniciarReplay("x"), /todavía no implementa/);
    await assert.rejects(con(400, "Cuerpo no válido").iniciarReplay("x"), (e) => e instanceof DatoNoEncontrado && !(e instanceof AgentesNoDisponible));
    await assert.rejects(con(500, "boom").estadoCiudad(), /error 500: boom/);
  });

  test("si el binding falla, lo dice", async () => {
    const c = new ClienteAgentes({ fetch: () => Promise.reject(new Error("sin red")) });
    await assert.rejects(c.estadoCiudad(), /No pude conectar con argos-agents/);
  });
});
