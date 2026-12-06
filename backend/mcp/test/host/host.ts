// Host mínimo de MCP Apps para probar el panel en local: hace lo que haría Claude o
// ChatGPT (llama la tool, lee el recurso ui://, monta el iframe y conecta el puente).
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const params = new URLSearchParams(location.search);
const URL_MCP = params.get("mcp") ?? "http://localhost:8788/mcp";
const COMUNAS = (params.get("comunas") ?? "Las Condes,Vitacura,Providencia").split(",");
let id = 0;

const registro = document.getElementById("registro")!;
const log = (texto: string) => {
  registro.textContent = `${new Date().toLocaleTimeString()} ${texto}\n${registro.textContent}`;
};

async function rpc(method: string, p?: unknown): Promise<any> {
  const res = await fetch(URL_MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: p }),
  });
  const texto = await res.text();
  const json = res.headers.get("content-type")?.includes("event-stream")
    ? JSON.parse(texto.split("\n").find((l) => l.startsWith("data:"))!.slice(5))
    : JSON.parse(texto);
  if (json.error) throw new Error(JSON.stringify(json.error));
  return json.result;
}

const argumentos = { comunas: COMUNAS, ultimas: 12 };
document.getElementById("pedido")!.textContent =
  `Usuario: muéstrame un gráfico de ${COMUNAS.join(", ")} → tools/call mostrar_panel`;

const resultado = await rpc("tools/call", { name: "mostrar_panel", arguments: argumentos });
const { tools } = await rpc("tools/list");
const uri = tools.find((t: any) => t.name === "mostrar_panel")._meta.ui.resourceUri;
const recurso = await rpc("resources/read", { uri });
log(`recurso ${uri}: ${recurso.contents[0].text.length} bytes`);

const iframe = document.getElementById("vista") as HTMLIFrameElement;
let tema: "light" | "dark" = params.get("tema") === "oscuro" ? "dark" : "light";
document.body.classList.toggle("oscuro", tema === "dark");
const bridge = new AppBridge(
  null,
  { name: "host-de-prueba", version: "0.0.0" },
  { serverTools: {}, openLinks: {} },
  { hostContext: { theme: tema, displayMode: "inline" } },
);
bridge.oncalltool = async (p) => {
  log(`panel → tools/call ${p.name} ${JSON.stringify(p.arguments)}`);
  return rpc("tools/call", p);
};
bridge.onupdatemodelcontext = async (p) => {
  log(`panel → contexto para el modelo: ${JSON.stringify(p.content)}`);
  return {};
};
bridge.onmessage = async (p) => {
  log(`panel → mensaje de usuario: ${JSON.stringify(p.content)}`);
  return {};
};
bridge.onsizechange = (p) => {
  if (p.height) iframe.style.height = `${Math.ceil(p.height) + 2}px`;
};
bridge.oninitialized = () => {
  log("panel inicializado; enviando input y resultado");
  void bridge.sendToolInput({ arguments: argumentos });
  void bridge.sendToolResult(resultado);
};

iframe.srcdoc = recurso.contents[0].text;
await new Promise((r) => iframe.addEventListener("load", r, { once: true }));
await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));

document.getElementById("tema")!.addEventListener("click", (ev) => {
  tema = tema === "light" ? "dark" : "light";
  document.body.classList.toggle("oscuro", tema === "dark");
  (ev.target as HTMLButtonElement).textContent = tema === "light" ? "Tema oscuro" : "Tema claro";
  bridge.setHostContext({ theme: tema, displayMode: "inline" });
});
