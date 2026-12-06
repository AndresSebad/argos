// Prueba de humo contra un servidor corriendo: `bun test/smoke.ts [url]`.
export {};
// Habla JSON-RPC por Streamable HTTP, como lo haría Claude o ChatGPT.
const URL_MCP = process.argv[2] ?? "http://localhost:8788/mcp";
const PROTOCOLO = "2025-11-25";
let id = 0;

async function rpc(method: string, params?: unknown): Promise<any> {
  const res = await fetch(URL_MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOLO,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const texto = await res.text();
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status} ${texto.slice(0, 300)}`);
  // Respuesta JSON directa o un evento SSE con el JSON en `data:`.
  const json = res.headers.get("content-type")?.includes("event-stream")
    ? JSON.parse(texto.split("\n").find((l) => l.startsWith("data:"))!.slice(5))
    : JSON.parse(texto);
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

function check(cond: unknown, mensaje: string) {
  if (!cond) throw new Error(`FALLA: ${mensaje}`);
  console.log(`ok  ${mensaje}`);
}

const init = await rpc("initialize", {
  protocolVersion: PROTOCOLO,
  capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
  clientInfo: { name: "smoke", version: "0" },
});
check(init.serverInfo?.name === "leystop", `initialize: ${init.serverInfo?.name} ${init.serverInfo?.version}`);
check(init.instructions?.includes("Ley STOP"), "el servidor entrega instrucciones");

const { tools } = await rpc("tools/list");
const nombres = tools.map((t: any) => t.name).sort();
check(nombres.length === 9, `tools: ${nombres.join(", ")}`);
check(tools.every((t: any) => t.title && t.annotations?.readOnlyHint === true), "todas con title y readOnlyHint");
const panel = tools.find((t: any) => t.name === "mostrar_panel");
check(panel?._meta?.ui?.resourceUri === "ui://leystop/panel.html", "mostrar_panel apunta al recurso UI");

const recurso = await rpc("resources/read", { uri: "ui://leystop/panel.html" });
const html = recurso.contents[0];
check(html.mimeType === "text/html;profile=mcp-app" && html.text.startsWith("<!doctype html>"), `recurso UI: ${html.text.length} bytes`);

const llamar = (name: string, args: Record<string, unknown> = {}) => rpc("tools/call", { name, arguments: args });

const cat = (await llamar("catalogo_datos")).structuredContent;
check(cat.semanas.cantidad > 0 && cat.delitos.length === 21, `catálogo: ${cat.semanas.cantidad} semanas, última ${cat.semanas.ultima.nombre}`);

const busca = (await llamar("buscar_comunas", { texto: "conde" })).structuredContent;
check(busca.comunas.some((c: any) => c.nombre === "LAS CONDES"), "buscar 'conde' encuentra LAS CONDES");

const serie = (await llamar("serie_semanal", { comunas: ["las condes", "Vitacura"], delito: "sorpresa" })).structuredContent;
check(serie.delito === "ROBOS POR SORPRESA" && serie.comunas.length === 2, `serie: ${serie.comunas.map((c: any) => `${c.comuna}=${c.semanas_con_datos} semanas`).join(", ")}`);

const ranking = (await llamar("ranking_comunas", { region_id: 13, limite: 3 })).structuredContent;
check(ranking.ranking.length === 3 && ranking.ranking[0].casos >= ranking.ranking[1].casos, `ranking: ${ranking.ranking.map((r: any) => `${r.comuna} ${r.casos}`).join(", ")}`);

const desglose = (await llamar("delitos_comuna", { comuna: "13101" })).structuredContent;
check(desglose.delitos.length >= 20 && desglose.total > 0, `desglose ${desglose.comuna}: ${desglose.total} casos en ${desglose.semana}`);

const vista = await llamar("mostrar_panel", { comunas: ["Las Condes", "Vitacura"] });
check(vista.structuredContent?.desglose?.delitos?.length > 0, "mostrar_panel trae serie y desglose");

const daño = await llamar("daño_esperado", { comuna: "Las Condes" });
check(daño.structuredContent?.daño > 0, `daño_esperado: ${daño.structuredContent?.daño} puntos en ${daño.structuredContent?.semanas} semanas`);

const plan = await llamar("plan_despliegue", { comunas: ["Las Condes", "Vitacura"] });
check(plan.structuredContent?.comunas?.length === 2, `plan: ${plan.structuredContent?.comunas?.map((c: any) => `${c.comuna}=${c.nuestro_plan}`).join(", ")}`);

const recursos = await llamar("plan_recursos", { comunas: ["Las Condes", "Vitacura"], tipo: "camioneta" });
check(recursos.structuredContent?.unidades_total > 0, `plan_recursos: ${recursos.structuredContent?.unidades_total} unidades (${recursos.structuredContent?.tipo})`);

const error = await llamar("serie_semanal", { comunas: ["San"] });
check(error.isError && /varias comunas/.test(error.content[0].text), `nombre ambiguo: "${error.content[0].text.slice(0, 70)}…"`);

console.log("\nTodo bien.");
