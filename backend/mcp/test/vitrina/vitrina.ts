// Vitrina de paneles: muestra cada panel MCP App dentro de una maqueta de Claude y de ChatGPT,
// en escritorio y móvil, para iterar el diseño sin desplegar. El panel es el real (ui/*.html
// desde el código fuente, con recarga en caliente) y habla con un AppBridge por ventana, igual
// que en los hosts. El chat alrededor es una maqueta aproximada: sirve para ver anchos, alto
// visible y cómo convive el panel con el texto, no para copiar píxel a píxel.
import { AppBridge, PostMessageTransport, type McpUiDisplayMode, type McpUiHostContext } from "@modelcontextprotocol/ext-apps/app-bridge";
import { ESCENARIOS, type Escenario, rpc, URL_LOCAL, URL_PRODUCCION } from "./escenarios";

type Host = "claude" | "chatgpt";
type Disp = "escritorio" | "movil";
type Resultado = { isError?: boolean; content?: unknown[]; structuredContent?: Record<string, unknown> };

const fixtures = import.meta.glob<{ resultado: Resultado }>("./fixtures/*.json", { eager: true, import: "default" });

const HOSTS: Record<Host, { nombre: string; servidor: string }> = {
  claude: { nombre: "Claude", servidor: "Ley STOP por comuna" },
  chatgpt: { nombre: "ChatGPT", servidor: "Ley STOP por comuna" },
};
// Medidas de referencia: la columna del chat mide ~768 px en ambos hosts de escritorio; en
// móvil la pantalla típica es de 390 px. Cada ventana se puede achicar arrastrando la esquina.
const DISPOSITIVOS: Record<Disp, { nombre: string; ancho: number; alto: number; platform: "desktop" | "mobile" }> = {
  escritorio: { nombre: "Escritorio", ancho: 880, alto: 780, platform: "desktop" },
  movil: { nombre: "Móvil", ancho: 390, alto: 844, platform: "mobile" },
};

// ---------- estado (en la URL, para sobrevivir a la recarga en caliente) ----------

const q = new URLSearchParams(location.search);
const lista = <T extends string>(v: string | null, def: T[], validos: readonly string[]) =>
  (v == null ? def : (v.split(",").filter((x) => validos.includes(x)) as T[]));
const estado = {
  escenario: ESCENARIOS.some((e) => e.id === q.get("escenario")) ? q.get("escenario")! : ESCENARIOS[0].id,
  hosts: lista<Host>(q.get("hosts"), ["claude", "chatgpt"], ["claude", "chatgpt"]),
  disps: lista<Disp>(q.get("disps"), ["escritorio", "movil"], ["escritorio", "movil"]),
  tema: (q.get("tema") === "light" ? "light" : "dark") as "light" | "dark",
  fuente: (["grabado", "local", "produccion"].includes(q.get("fuente") ?? "") ? q.get("fuente") : "grabado") as "grabado" | "local" | "produccion",
  recortar: q.get("recortar") !== "no",
};
function guardar() {
  const p = new URLSearchParams({
    escenario: estado.escenario,
    hosts: estado.hosts.join(","),
    disps: estado.disps.join(","),
    tema: estado.tema,
    fuente: estado.fuente,
    recortar: estado.recortar ? "si" : "no",
  });
  history.replaceState(null, "", `?${p}`);
}

// ---------- datos ----------

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** Corre todas las fechas ISO `ms` milisegundos: un resultado grabado vuelve a ser "de ahora". */
function correr<T>(v: T, ms: number): T {
  if (typeof v === "string") return (ISO.test(v) ? new Date(Date.parse(v) + ms).toISOString() : v) as T;
  if (Array.isArray(v)) return v.map((x) => correr(x, ms)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, correr(x, ms)])) as T;
  return v;
}

function grabado(nombreTool: string, e: Escenario): Resultado {
  const esc = nombreTool === e.tool ? e : ESCENARIOS.find((x) => x.tool === nombreTool);
  const r = esc && fixtures[`./fixtures/${esc.id}.json`]?.resultado;
  if (!esc || !r) {
    return { isError: true, content: [{ type: "text", text: `No hay grabación de ${nombreTool}. Corre \`bun run vitrina:grabar\`.` }] };
  }
  const base = Date.parse(String(r.structuredContent?.generado_en ?? ""));
  return esc.vivo && Number.isFinite(base) ? correr(r, Date.now() - base) : structuredClone(r);
}

async function llamar(e: Escenario, nombre: string, argumentos: Record<string, unknown>): Promise<Resultado> {
  if (estado.fuente === "grabado") return grabado(nombre, e);
  const url = estado.fuente === "local" ? URL_LOCAL : URL_PRODUCCION;
  try {
    return await rpc(url, "tools/call", { name: nombre, arguments: argumentos });
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: `No se pudo llamar ${nombre} en ${url}: ${error}` }] };
  }
}

// ---------- registro ----------

const registro = document.getElementById("registro")!;
const registroN = document.getElementById("registro-n")!;
function log(quien: string, texto: string) {
  const li = document.createElement("li");
  li.innerHTML = `<time>${new Date().toLocaleTimeString("es-CL")}</time> <b>${esc(quien)}</b> ${esc(texto)}`;
  registro.prepend(li);
  while (registro.children.length > 200) registro.lastElementChild!.remove();
  registroN.textContent = String(registro.children.length);
}

// ---------- maqueta ----------

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const markdown = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

const ICONOS = {
  expandir: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  cerrar: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  enviar: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  menu: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5h11M2.5 11h11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  nuevo: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
};

function cromo(host: Host, disp: Disp, e: Escenario): string {
  const titulo = esc(e.pedido.replace(/^¿|\?$/g, ""));
  if (disp === "escritorio") {
    return `<div class="cromo-escritorio"><span class="semaforo"><i></i><i></i><i></i></span><span class="cromo-titulo">${titulo}</span></div>`;
  }
  const marca = host === "claude" ? titulo : "ChatGPT";
  return `<div class="cromo-movil"><div class="estado"><span>9:41</span><span class="estado-iconos">●●● ▮</span></div>
    <div class="cabecera-app">${ICONOS.menu}<span class="cromo-titulo">${marca}</span>${ICONOS.nuevo}</div></div>`;
}

function cabeceraApp(host: Host, e: Escenario): string {
  if (host === "claude") {
    return `<div class="app-cabecera">
      <span class="insignia">L</span><span class="app-nombre">${esc(HOSTS.claude.servidor)} · ${esc(e.tool)}</span>
      <span class="sin-verificar">Unverified</span><span class="esp"></span>
      <button type="button" class="expandir" title="Pantalla completa">${ICONOS.expandir}</button></div>`;
  }
  return `<div class="trabajo">Worked for 10s ›</div>
    <div class="app-cabecera"><span class="rejilla">⌘</span><span class="app-nombre">Hide ${esc(e.titulo)}</span>
      <button type="button" class="expandir" title="Pantalla completa">${ICONOS.expandir}</button><span class="flecha">⌄</span></div>`;
}

function redactor(host: Host): string {
  const texto = host === "claude" ? "Reply…" : "Ask anything";
  return `<div class="redactor"><div class="caja-redactor"><span>${texto}</span><span class="enviar">${ICONOS.enviar}</span></div></div>`;
}

interface Marco {
  bridge: AppBridge;
  observador: ResizeObserver;
}
let marcos: Marco[] = [];

function crearMarco(e: Escenario, host: Host, disp: Disp): { el: HTMLElement; montar: () => Promise<Marco> } {
  const d = DISPOSITIVOS[disp];
  const quien = `${HOSTS[host].nombre} ${d.nombre.toLowerCase()}`;
  const el = document.createElement("section");
  el.className = `marco host-${host} disp-${disp} tema-${estado.tema}${estado.recortar ? " recortado" : ""}`;
  el.innerHTML = `
    <div class="etiqueta"><b>${HOSTS[host].nombre}</b> · ${d.nombre}<span class="medida"></span></div>
    <div class="ventana" style="width:${d.ancho}px;${estado.recortar ? `height:${d.alto}px` : ""}">
      ${cromo(host, disp, e)}
      <div class="hilo"><div class="columna">
        <div class="msg usuario">${esc(e.pedido)}</div>
        <div class="app">
          ${cabeceraApp(host, e)}
          <div class="app-cuerpo">
            <div class="completa-barra"><span>${esc(e.titulo)}</span><button type="button" class="cerrar" title="Salir de pantalla completa">${ICONOS.cerrar}</button></div>
            <iframe title="${esc(e.titulo)}" sandbox="allow-scripts allow-same-origin allow-popups"></iframe>
          </div>
        </div>
        <div class="msg agente">${markdown(e.respuesta)}</div>
        <div class="seguimiento"></div>
      </div></div>
      ${redactor(host)}
    </div>`;

  const ventana = el.querySelector<HTMLElement>(".ventana")!;
  const cuerpo = el.querySelector<HTMLElement>(".app-cuerpo")!;
  const iframe = el.querySelector("iframe")!;
  const medida = el.querySelector<HTMLElement>(".medida")!;
  const seguimiento = el.querySelector<HTMLElement>(".seguimiento")!;
  let modo: McpUiDisplayMode = "inline";
  let altoPedido = 0;

  const contexto = (): McpUiHostContext => {
    const completa = modo === "fullscreen";
    const anchoPanel = Math.round(cuerpo.clientWidth);
    const altoPanel = Math.round(iframe.clientHeight);
    return {
      theme: estado.tema,
      displayMode: modo,
      availableDisplayModes: ["inline", "fullscreen"],
      containerDimensions: completa ? { width: anchoPanel, height: altoPanel } : { maxWidth: anchoPanel },
      locale: "es-CL",
      timeZone: "America/Santiago",
      userAgent: `${host} (vitrina)`,
      platform: d.platform,
      deviceCapabilities: { touch: disp === "movil", hover: disp === "escritorio" },
      safeAreaInsets: disp === "movil" && completa ? { top: 47, right: 0, bottom: 34, left: 0 } : { top: 0, right: 0, bottom: 0, left: 0 },
    };
  };

  const bridge = new AppBridge(
    null,
    { name: `${HOSTS[host].nombre} (vitrina)`, version: "0.0.0" },
    { serverTools: {}, openLinks: {} },
    { hostContext: contexto() },
  );

  const ajustarAlto = () => {
    if (modo === "inline" && altoPedido) iframe.style.height = `${Math.ceil(altoPedido)}px`;
  };
  const ponerModo = (nuevo: McpUiDisplayMode) => {
    modo = nuevo === "fullscreen" ? "fullscreen" : "inline";
    el.classList.toggle("en-completa", modo === "fullscreen");
    cuerpo.classList.toggle("completa", modo === "fullscreen");
    iframe.style.height = modo === "fullscreen" ? "" : `${Math.ceil(altoPedido || 200)}px`;
    requestAnimationFrame(() => bridge.setHostContext(contexto()));
    log(quien, `modo ${modo}`);
  };
  el.querySelector(".expandir")!.addEventListener("click", () => ponerModo("fullscreen"));
  el.querySelector(".cerrar")!.addEventListener("click", () => ponerModo("inline"));

  bridge.oncalltool = async (p) => {
    log(quien, `panel → tools/call ${p.name} ${JSON.stringify(p.arguments ?? {})}`);
    return (await llamar(e, p.name, p.arguments ?? {})) as never;
  };
  bridge.onmessage = async (p) => {
    const texto = p.content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join(" ");
    log(quien, `panel → mensaje al agente: ${texto}`);
    seguimiento.insertAdjacentHTML(
      "beforeend",
      `<div class="msg usuario">${esc(texto)}</div><div class="msg agente nota">(Aquí ${HOSTS[host].nombre} respondería con otra tarjeta.)</div>`,
    );
    return {};
  };
  bridge.onupdatemodelcontext = async (p) => {
    log(quien, `panel → contexto para el modelo: ${JSON.stringify(p.content ?? p.structuredContent)}`);
    return {};
  };
  bridge.onopenlink = async (p) => {
    log(quien, `panel → abrir ${p.url}`);
    window.open(p.url, "_blank", "noopener");
    return {};
  };
  bridge.onrequestdisplaymode = async (p) => {
    ponerModo(p.mode);
    return { mode: modo };
  };
  bridge.onloggingmessage = (p) => log(quien, `log ${p.level}: ${JSON.stringify(p.data)}`);
  bridge.onsizechange = (p) => {
    if (p.height) altoPedido = p.height;
    ajustarAlto();
  };
  bridge.oninitialized = async () => {
    const resultado = await llamar(e, e.tool, e.argumentos);
    log(quien, `panel listo → ${e.tool}${resultado.isError ? " (error)" : ""}`);
    await bridge.sendToolInput({ arguments: e.argumentos });
    await bridge.sendToolResult(resultado as never);
  };

  // Ancho real del panel y aviso al panel cuando cambia (al arrastrar la esquina de la ventana).
  const observador = new ResizeObserver(() => {
    medida.textContent = ` · ventana ${Math.round(ventana.offsetWidth)} px · panel ${Math.round(cuerpo.clientWidth)} × ${Math.round(iframe.clientHeight)} px`;
    bridge.setHostContext(contexto());
  });

  const montar = async (): Promise<Marco> => {
    // Conectar antes de cargar el panel: si no, su ui/initialize llega antes de que haya quien
    // escuche. contentWindow es el mismo objeto antes y después de navegar, y al recargar en
    // caliente el panel vuelve a inicializar contra este mismo puente.
    await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
    iframe.style.height = "200px";
    iframe.src = `/ui/${e.panel}.html`;
    observador.observe(ventana);
    observador.observe(iframe);
    return { bridge, observador };
  };
  return { el, montar };
}

// ---------- página ----------

const escenarioEl = document.getElementById("escenario")!;

async function dibujar() {
  guardar();
  for (const m of marcos) {
    m.observador.disconnect();
    void m.bridge.close();
  }
  marcos = [];
  escenarioEl.replaceChildren();
  const e = ESCENARIOS.find((x) => x.id === estado.escenario)!;
  const montajes: (() => Promise<Marco>)[] = [];
  for (const disp of (["escritorio", "movil"] as Disp[]).filter((x) => estado.disps.includes(x))) {
    const fila = document.createElement("div");
    fila.className = `fila fila-${disp}`;
    for (const host of (["claude", "chatgpt"] as Host[]).filter((x) => estado.hosts.includes(x))) {
      const { el, montar } = crearMarco(e, host, disp);
      fila.append(el);
      montajes.push(montar);
    }
    escenarioEl.append(fila);
  }
  if (!montajes.length) escenarioEl.innerHTML = `<p class="vacio">Elige al menos un host y un dispositivo.</p>`;
  marcos = await Promise.all(montajes.map((m) => m()));
}

// Controles
const grupoEscenarios = document.getElementById("escenarios")!;
for (const e of ESCENARIOS) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = e.nombre;
  b.title = `${e.pedido} → ${e.tool}`;
  b.setAttribute("aria-pressed", String(e.id === estado.escenario));
  b.addEventListener("click", () => {
    estado.escenario = e.id;
    for (const x of grupoEscenarios.querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b));
    void dibujar();
  });
  grupoEscenarios.append(b);
}
const marcar = (nombre: string, valores: readonly string[]) => {
  for (const i of document.querySelectorAll<HTMLInputElement>(`input[name="${nombre}"]`)) i.checked = valores.includes(i.value);
};
marcar("host", estado.hosts);
marcar("disp", estado.disps);
marcar("tema", [estado.tema]);
const fuente = document.getElementById("fuente") as HTMLSelectElement;
const recortar = document.getElementById("recortar") as HTMLInputElement;
fuente.value = estado.fuente;
recortar.checked = estado.recortar;

document.querySelector(".controles")!.addEventListener("change", (ev) => {
  const t = ev.target as HTMLInputElement;
  const marcados = (n: string) => [...document.querySelectorAll<HTMLInputElement>(`input[name="${n}"]:checked`)].map((i) => i.value);
  if (t.name === "host") estado.hosts = marcados("host") as Host[];
  else if (t.name === "disp") estado.disps = marcados("disp") as Disp[];
  else if (t.name === "tema") estado.tema = t.value as "light" | "dark";
  else if (t === (fuente as unknown)) estado.fuente = fuente.value as typeof estado.fuente;
  else if (t === recortar) estado.recortar = recortar.checked;
  void dibujar();
});

void dibujar();
