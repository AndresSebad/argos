// Host mínimo de MCP Apps para probar el panel en local: hace lo que haría Claude o
// ChatGPT (llama la tool, lee el recurso ui://, monta el iframe y conecta el puente).
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const params = new URLSearchParams(location.search);
const URL_MCP = params.get("mcp") ?? "http://localhost:8788/mcp";
const DELITO = params.get("delito") ?? undefined;
// ?lugar=Dublé Almeyda con Pedro de Valdivia abre el mapa en vivo centrado en ese lugar.
const LUGAR = params.get("lugar") ?? undefined;
// ?panel=ciudad abre la tarjeta de la ciudad (ver_ciudad); ?lugar=... la de un lugar
// (mostrar_incidentes); ?panel=caso (o replay) la del caso de demo (estado_caso, &hora=21:07);
// ?panel=propuesta hace el flujo de un incidente contado en el chat: proponer_respuesta con lo que
// extrae el modelo (&args={...} o el portonazo de la demo) y luego el panel del caso;
// por defecto, el semáforo (mostrar_mapa).
const PANEL = params.get("panel");
const PROPUESTA = PANEL === "propuesta";
const REPLAY = PANEL === "caso" || PANEL === "replay" || PROPUESTA;
const CIUDAD = PANEL === "ciudad" || (PANEL === "incidentes" && LUGAR == null);
const PATRULLAS = PANEL === "patrullas" || PANEL === "mundo";
const EN_VIVO = LUGAR != null;
const TOOL = REPLAY ? "estado_caso" : CIUDAD ? "ver_ciudad" : EN_VIVO ? "mostrar_incidentes" : PATRULLAS ? "patrullas" : "mostrar_mapa";
const HASTA = params.get("hora") ?? params.get("hasta") ?? undefined;
// Lo que el modelo del host extrae del prompt de la demo (#23). Este host no tiene modelo.
const PROMPT = "portonazo en Kennedy con Manquehue, huyeron al poniente en un sedán gris, uno con pistola";
const ARGS_PROMPT = params.get("args")
  ? JSON.parse(params.get("args")!)
  : { tipo: "portonazo", lugar: "Kennedy con Manquehue", huida: "al poniente", vehiculo: "sedán gris", arma: "si", hora: "21:04" };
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

const CENTRAL = params.get("central") ?? undefined;
const argumentos = REPLAY ? (HASTA ? { hora: HASTA } : PROPUESTA ? { hora: ARGS_PROMPT.hora ?? "21:04" } : {}) : CIUDAD ? {} : EN_VIVO ? { lugar: LUGAR } : PATRULLAS ? (CENTRAL ? { central: CENTRAL } : {}) : DELITO ? { delito: DELITO } : {};
const pedido = PROPUESTA
  ? PROMPT
  : REPLAY
  ? "¿cómo va el caso?"
  : CIUDAD
    ? "¿cómo está la ciudad ahora?"
    : PATRULLAS
      ? "¿dónde están las patrullas?"
      : LUGAR
        ? `¿qué delitos hay en ${LUGAR}?`
        : "¿cómo están las comunas? muéstramelo";
document.getElementById("pedido")!.textContent =
  `Usuario: ${pedido} → tools/call ${TOOL} ${JSON.stringify(argumentos)}`;

if (PROPUESTA) {
  // Paso 1 del chat: el modelo llama a proponer_respuesta con lo que extrajo del prompt.
  const p = await rpc("tools/call", { name: "proponer_respuesta", arguments: ARGS_PROMPT });
  const pr = p.structuredContent;
  const resumen = p.isError
    ? `ERROR ${p.content?.[0]?.text}`
    : `rutas: ${pr.plan?.rutas?.map((r: any) => `${r.hacia} ${Math.round(r.probabilidad * 100)} %`).join("; ")}\n` +
      `unidades: ${pr.acciones?.filter((a: any) => a.unidad).map((a: any) => `${a.accion} ${a.unidad} (${a.fuerza})`).join("; ")}\n` +
      `cruce: ${pr.cruce ? `${pr.cruce.comuna} ~${pr.cruce.hora_estimada}` : "no"} · requiere_confirmacion: ${pr.requiere_confirmacion}`;
  document.getElementById("pedido")!.textContent =
    `Usuario: ${PROMPT}\n→ tools/call proponer_respuesta ${JSON.stringify(ARGS_PROMPT)}\n${resumen}\n→ tools/call ${TOOL} ${JSON.stringify(argumentos)}`;
  (document.getElementById("pedido")! as HTMLElement).style.whiteSpace = "pre-wrap";
  log(`proponer_respuesta → ${resumen.replace(/\n/g, " | ")}`);
  (window as unknown as { propuesta: unknown }).propuesta = pr;
}

const resultado = await rpc("tools/call", { name: TOOL, arguments: argumentos });
const { tools } = await rpc("tools/list");
const uri = tools.find((t: any) => t.name === TOOL)._meta.ui.resourceUri;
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

// Conectar antes de cargar el HTML: si no, un panel rápido manda ui/initialize antes de que
// haya quien escuche. contentWindow es el mismo objeto antes y después de cargar srcdoc.
await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
// ?csp=estricta aplica la política que arman los hosts (Claude, ChatGPT) con `_meta.ui.csp`
// del recurso, según el mapeo de la especificación de MCP Apps. Sin ella el iframe no tiene CSP.
function cspDelHost(meta: { connectDomains?: string[]; resourceDomains?: string[] } | undefined): string {
  const r = (meta?.resourceDomains ?? []).join(" ");
  const c = (meta?.connectDomains ?? []).join(" ");
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${r}`,
    `style-src 'self' 'unsafe-inline' ${r}`,
    `connect-src 'self' ${c}`,
    `img-src 'self' data: ${r}`,
    `font-src 'self' ${r}`,
    `media-src 'self' data: ${r}`,
    ...(params.get("worker") === "no" ? [] : ["worker-src blob:"]),
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join("; ");
}
let html: string = recurso.contents[0].text;
if (params.get("csp") === "estricta") {
  const politica = cspDelHost(recurso.contents[0]._meta?.ui?.csp);
  html = html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${politica}">`);
  log(`CSP estricta: ${politica}`);
}
iframe.srcdoc = html;

document.getElementById("tema")!.addEventListener("click", (ev) => {
  tema = tema === "light" ? "dark" : "light";
  document.body.classList.toggle("oscuro", tema === "dark");
  (ev.target as HTMLButtonElement).textContent = tema === "light" ? "Tema oscuro" : "Tema claro";
  bridge.setHostContext({ theme: tema, displayMode: "inline" });
});
