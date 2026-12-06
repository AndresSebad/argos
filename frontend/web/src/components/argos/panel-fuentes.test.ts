import assert from "node:assert/strict";
import { test } from "node:test";

import { DIAS_PRENSA, leerFuentesCiudad } from "./panel-fuentes.ts";

const fecha = "2026-12-06T13:00:00.000Z";
const hecho = {
  id: "hecho-1", tipo: "Robo de vehículo", comuna: "Vitacura", gravedad: "alta",
  lat: -33.391, lng: -70.581, reportado_en: fecha, precision: "sector", titulo: "Titular de prueba",
};

test("lee las fuentes MCP y conserva solo filas con punto y campos públicos del panel", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/mcp");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(String(init.body)).params, { name: "mostrar_incidentes", arguments: { dias_hechos: DIAS_PRENSA } });
    const respuesta = { jsonrpc: "2.0", id: 1, result: { structuredContent: {
      generado_en: fecha,
      incidentes: [{ ...hecho, id: "llamada-1" }, { ...hecho, id: "llamada-2", estado: "cerrado" }],
      hechos_en_mapa: [{ ...hecho, comuna: "VITACURA" }, { ...hecho, precision: "comuna" }, { ...hecho, lng: null }, { ...hecho, comuna: "Santiago" }],
      hechos: { fuente: { nombre: "Prensa de prueba" } },
    } } };
    return new Response(`event: message\r\ndata: ${JSON.stringify(respuesta)}\r\n\r\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const datos = await leerFuentesCiudad();
  assert.deepEqual(datos.llamadas.map((l) => l.id), ["llamada-1"]);
  assert.deepEqual(datos.prensa, [{
    id: "hecho-1", tipo: "Robo de vehículo", comuna: "Vitacura", gravedad: "alta",
    lat: -33.391, lng: -70.581, reportado_en: fecha,
  }]);
  assert.equal(datos.fuentePrensa, "Prensa de prueba");
  assert.equal(datos.generadoEn, fecha);
});

test("un error de la herramienta no se presenta como una lista vacía", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ id: 1, result: { isError: true } }));
  await assert.rejects(leerFuentesCiudad, /prensa no disponibles/);
});
