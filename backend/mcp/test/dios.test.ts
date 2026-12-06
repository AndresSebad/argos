import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Enlace } from "../src/agentes_cliente";
import { manejarDios } from "../src/dios";
import worker from "../src/index";

const HTML = '<meta name="mapbox-token" content="__MAPBOX_TOKEN__" /><main>modo dios</main>';
const DIOS = { generado_en: "2026-12-06T21:05:00.000Z", simulado: true, crimenes: [{ crimen_id: "cri_1", activo: true }] };
const MUNDO = { generado_en: "2026-12-06T21:05:00.000Z", fuente: "Mundo vivo de la demo (simulado)", moviles: [{ id: "LC-1" }], incidentes: [] };

/** Un binding falso de hack-agents que guarda las peticiones (ruta y header de la clave). */
function agentes(responder: (r: Request) => Response = () => Response.json({})) {
  const pedidos: { ruta: string; clave: string | null }[] = [];
  const e: Enlace = {
    async fetch(r) {
      pedidos.push({ ruta: new URL(r.url).pathname, clave: r.headers.get("x-modo-dios") });
      return responder(r);
    },
  };
  return { e, pedidos };
}

/** hack-agents con MODO_DIOS_CLAVE = "clave-buena". */
const conClave = (r: Request) => {
  const ruta = new URL(r.url).pathname;
  if (ruta === "/api/mundo/dios") {
    return r.headers.get("x-modo-dios") === "clave-buena" ? Response.json(DIOS) : Response.json({ error: "No autorizado." }, { status: 401 });
  }
  if (ruta === "/api/mundo/estado") return Response.json(MUNDO);
  return Response.json({ error: "Ruta no encontrada" }, { status: 404 });
};

const pedir = (ruta: string, headers: Record<string, string> = {}, method = "GET") =>
  new Request(`https://hack-mcp.test${ruta}`, { method, headers });

describe("modo dios: GET /dios/estado", () => {
  test("sin clave responde 401 y no llama a hack-agents", async () => {
    const { e, pedidos } = agentes(conClave);
    const res = await manejarDios(pedir("/dios/estado"), { AGENTS: e }, HTML);
    assert.equal(res.status, 401);
    assert.match(((await res.json()) as { error: string }).error, /X-Modo-Dios/);
    assert.equal(pedidos.length, 0);
  });

  test("con clave reenvía el header a /api/mundo/dios y suma las patrullas", async () => {
    const { e, pedidos } = agentes(conClave);
    const res = await manejarDios(pedir("/dios/estado", { "X-Modo-Dios": "clave-buena" }), { AGENTS: e }, HTML);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { dios: DIOS, mundo: MUNDO });
    assert.deepEqual(pedidos, [
      { ruta: "/api/mundo/dios", clave: "clave-buena" },
      // La vista pública no lleva la clave.
      { ruta: "/api/mundo/estado", clave: null },
    ]);
  });

  test("clave incorrecta: 401 y no pide las patrullas", async () => {
    const { e, pedidos } = agentes(conClave);
    const res = await manejarDios(pedir("/dios/estado", { "X-Modo-Dios": "otra" }), { AGENTS: e }, HTML);
    assert.equal(res.status, 401);
    assert.deepEqual(pedidos.map((p) => p.ruta), ["/api/mundo/dios"]);
  });

  test("hack-agents sin MODO_DIOS_CLAVE: 404 con un mensaje claro", async () => {
    const { e } = agentes(() => Response.json({ error: "Ruta no encontrada" }, { status: 404 }));
    const res = await manejarDios(pedir("/dios/estado", { "X-Modo-Dios": "x" }), { AGENTS: e }, HTML);
    assert.equal(res.status, 404);
    assert.match(((await res.json()) as { error: string }).error, /MODO_DIOS_CLAVE/);
  });

  test("sin binding AGENTS: 503", async () => {
    const res = await manejarDios(pedir("/dios/estado", { "X-Modo-Dios": "x" }), {}, HTML);
    assert.equal(res.status, 503);
  });

  test("si fallan las patrullas, igual entrega la verdad con un aviso", async () => {
    const { e } = agentes((r) => (new URL(r.url).pathname === "/api/mundo/dios" ? Response.json(DIOS) : new Response("caído", { status: 500 })));
    const res = await manejarDios(pedir("/dios/estado", { "X-Modo-Dios": "x" }), { AGENTS: e }, HTML);
    assert.equal(res.status, 200);
    const cuerpo = (await res.json()) as { dios: unknown; mundo: unknown; aviso?: string };
    assert.deepEqual(cuerpo.dios, DIOS);
    assert.equal(cuerpo.mundo, null);
    assert.match(cuerpo.aviso ?? "", /patrullas/);
  });

  test("solo GET", async () => {
    const res = await manejarDios(pedir("/dios/estado", { "X-Modo-Dios": "x" }, "POST"), {}, HTML);
    assert.equal(res.status, 405);
  });
});

describe("modo dios: GET /dios", () => {
  test("sirve la página con el token de Mapbox, sin datos y sin llamar a hack-agents", async () => {
    const { e, pedidos } = agentes(conClave);
    const res = await manejarDios(pedir("/dios"), { AGENTS: e, MAPBOX_TOKEN: "pk.prueba" }, HTML);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/html/);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const html = await res.text();
    assert.match(html, /content="pk\.prueba"/);
    assert.doesNotMatch(html, /__MAPBOX_TOKEN__/);
    assert.equal(pedidos.length, 0);
  });
});

describe("modo dios fuera del MCP", () => {
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  const env = { DB: {} as D1Database } as Parameters<typeof worker.fetch>[1];

  async function rpc(method: string): Promise<Record<string, unknown>> {
    const res = await worker.fetch(
      new Request("https://hack-mcp.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
      }),
      env,
      ctx,
    );
    const texto = await res.text();
    const datos = texto.split("\n").find((l) => l.startsWith("data:"));
    return (JSON.parse(datos ? datos.slice(5) : texto) as { result: Record<string, unknown> }).result;
  }

  test("ni las tools ni los recursos mencionan el modo dios", async () => {
    const { tools } = (await rpc("tools/list")) as { tools: unknown[] };
    const { resources } = (await rpc("resources/list")) as { resources: unknown[] };
    const { resourceTemplates } = (await rpc("resources/templates/list")) as { resourceTemplates: unknown[] };
    assert.ok(tools.length > 0 && resources.length > 0);
    for (const t of [...tools, ...resources, ...resourceTemplates]) {
      assert.doesNotMatch(JSON.stringify(t), /\bdios\b|x-modo-dios/i);
    }
  });

  test("el Worker enruta /dios/estado al modo dios (401 sin clave)", async () => {
    const res = await worker.fetch(pedir("/dios/estado"), env, ctx);
    assert.equal(res.status, 401);
  });
});
