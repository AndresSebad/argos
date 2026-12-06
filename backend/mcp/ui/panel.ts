// Panel MCP App: recibe el resultado de `mostrar_panel` y dibuja la serie semanal por
// comuna (este año sólido, año anterior punteado) y el desglose por delito.
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";

interface Punto {
  semana_id: number;
  semana: string;
  fecha_desde: string;
  casos: number | null;
  casos_anno_anterior: number | null;
  variacion_pct: number | null;
}
interface SerieComuna {
  comuna_id: number;
  comuna: string;
  region: string;
  serie: Punto[];
}
interface Delito {
  delito: string;
  casos: number;
  casos_anno_anterior: number | null;
  variacion_pct: number | null;
}
interface Panel {
  delito: string;
  comunas: SerieComuna[];
  desglose?: { comuna: string; semana: string; delitos: Delito[] };
  fuente: { nombre: string; url: string };
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const NS = "http://www.w3.org/2000/svg";
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fmt = new Intl.NumberFormat("es-CL");

const estado: { panel?: Panel; ultimas: number; tabla: boolean } = { ultimas: 12, tabla: false };

const app = new App({ name: "leystop-panel", version: "0.1.0" }, {}, { autoResize: true });

// ---------- utilidades ----------

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  padre?: Element,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  padre?.appendChild(el);
  return el;
}

function fechaCorta(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MESES[m - 1]}`;
}

function variacionTexto(v: number | null): string {
  if (v == null) return "–";
  return `${v > 0 ? "+" : ""}${v.toLocaleString("es-CL")} %`;
}

function color(i: number): string {
  return `var(--series-${i + 1})`;
}

/** Escala "linda": máximo redondeado y 4 marcas. */
function escalaY(max: number): number[] {
  if (max <= 0) return [0, 1];
  const paso0 = max / 4;
  const mag = 10 ** Math.floor(Math.log10(paso0));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= paso0) ?? paso0;
  const marcas = [];
  for (let v = 0; v <= max + paso * 0.001; v += paso) marcas.push(v);
  if (marcas.at(-1)! < max) marcas.push(marcas.at(-1)! + paso);
  return marcas;
}

// ---------- tooltip ----------

const tooltip = $<HTMLDivElement>("tooltip");
function mostrarTooltip(html: string, x: number, y: number) {
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  const raiz = tooltip.parentElement!.getBoundingClientRect();
  const ancho = tooltip.offsetWidth;
  const izquierda = x + 14 + ancho > raiz.width ? x - 14 - ancho : x + 14;
  tooltip.style.left = `${Math.max(4, izquierda)}px`;
  tooltip.style.top = `${y}px`;
}
function ocultarTooltip() {
  tooltip.hidden = true;
}

function escapar(t: string): string {
  return t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

// ---------- serie semanal (líneas) ----------

function dibujarLeyenda(comunas: SerieComuna[]) {
  const ul = $<HTMLUListElement>("leyenda");
  ul.replaceChildren();
  comunas.forEach((c, i) => {
    const li = document.createElement("li");
    const muestra = svg("svg", { width: 18, height: 8, "aria-hidden": "true" });
    svg("line", { x1: 0, y1: 4, x2: 18, y2: 4, stroke: color(i), "stroke-width": 2 }, muestra);
    li.append(muestra, c.comuna);
    ul.append(li);
  });
  // Clave del año anterior: misma comuna, línea punteada.
  const li = document.createElement("li");
  li.className = "secundario";
  const muestra = svg("svg", { width: 18, height: 8, "aria-hidden": "true" });
  svg("line", {
    x1: 0, y1: 4, x2: 18, y2: 4, stroke: "var(--text-secondary)", "stroke-width": 2, "stroke-dasharray": "3 3",
  }, muestra);
  li.append(muestra, "Misma semana, año anterior");
  ul.append(li);
}

function dibujarSerie(panel: Panel) {
  const cont = $<HTMLDivElement>("grafico");
  cont.replaceChildren();
  dibujarLeyenda(panel.comunas);

  const semanas = [...new Map(
    panel.comunas.flatMap((c) => c.serie.map((p) => [p.semana_id, p] as const)),
  ).values()].sort((a, b) => a.semana_id - b.semana_id);
  if (!semanas.length) {
    cont.innerHTML = `<p class="vacio">No hay semanas con datos para estas comunas.</p>`;
    return;
  }

  const W = 640, H = 240, m = { l: 44, r: 104, t: 10, b: 26 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const valores = panel.comunas.flatMap((c) => c.serie.flatMap((p) => [p.casos ?? 0, p.casos_anno_anterior ?? 0]));
  const marcas = escalaY(Math.max(...valores, 1));
  const yMax = marcas.at(-1)!;
  const x = (i: number) => m.l + (semanas.length === 1 ? iw / 2 : (i / (semanas.length - 1)) * iw);
  const y = (v: number) => m.t + ih - (v / yMax) * ih;
  const indice = new Map(semanas.map((s, i) => [s.semana_id, i]));

  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "presentation" }, cont);
  const grilla = svg("g", { class: "grilla" }, root);
  const eje = svg("g", { class: "eje" }, root);
  for (const v of marcas) {
    svg("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }, grilla);
    const t = svg("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" }, eje);
    t.textContent = fmt.format(v);
  }
  const cada = Math.max(1, Math.ceil(semanas.length / 6));
  semanas.forEach((s, i) => {
    if (i % cada !== 0 && i !== semanas.length - 1) return;
    const t = svg("text", { x: x(i), y: H - 8, "text-anchor": "middle" }, eje);
    t.textContent = fechaCorta(s.fecha_desde);
  });

  const camino = (puntos: Punto[], campo: "casos" | "casos_anno_anterior") =>
    puntos
      .filter((p) => p[campo] != null)
      .map((p, k) => `${k ? "L" : "M"}${x(indice.get(p.semana_id)!)},${y(p[campo]!)}`)
      .join("");

  const finales: { y: number; texto: string }[] = [];
  panel.comunas.forEach((c, i) => {
    svg("path", {
      d: camino(c.serie, "casos_anno_anterior"), fill: "none", stroke: color(i),
      "stroke-width": 2, "stroke-dasharray": "3 3", opacity: 0.7,
    }, root);
    svg("path", { d: camino(c.serie, "casos"), fill: "none", stroke: color(i), "stroke-width": 2 }, root);
    if (semanas.length === 1 || c.serie.length === 1) {
      for (const p of c.serie) {
        if (p.casos != null) svg("circle", { class: "punto", cx: x(indice.get(p.semana_id)!), cy: y(p.casos), r: 4, fill: color(i) }, root);
      }
    }
    const ultimo = c.serie.at(-1);
    if (ultimo?.casos != null && panel.comunas.length <= 4) {
      finales.push({ y: y(ultimo.casos), texto: `${c.comuna} ${fmt.format(ultimo.casos)}` });
    }
  });
  // Etiquetas directas al final de cada línea, separadas para que no choquen.
  finales.sort((a, b) => a.y - b.y);
  for (let k = 1; k < finales.length; k++) {
    if (finales[k].y - finales[k - 1].y < 13) finales[k].y = finales[k - 1].y + 13;
  }
  for (const f of finales) {
    const t = svg("text", { class: "etiqueta-fin", x: W - m.r + 6, y: f.y + 4 }, root);
    t.textContent = f.texto.length > 18 ? `${f.texto.slice(0, 17)}…` : f.texto;
  }

  // Capa de hover: cursor vertical + tooltip con todas las comunas en esa semana.
  const cursor = svg("line", { class: "cursor", y1: m.t, y2: m.t + ih, visibility: "hidden" }, root);
  const zona = svg("rect", { x: m.l - 8, y: 0, width: iw + 16, height: H, fill: "transparent" }, root);
  zona.addEventListener("pointermove", (ev) => {
    const caja = root.getBoundingClientRect();
    const px = ((ev.clientX - caja.left) / caja.width) * W;
    const i = semanas.length === 1 ? 0 : Math.round(((px - m.l) / iw) * (semanas.length - 1));
    const s = semanas[Math.min(Math.max(i, 0), semanas.length - 1)];
    const cx = x(indice.get(s.semana_id)!);
    cursor.setAttribute("x1", String(cx));
    cursor.setAttribute("x2", String(cx));
    cursor.setAttribute("visibility", "visible");
    const filas = panel.comunas.map((c, k) => {
      const p = c.serie.find((q) => q.semana_id === s.semana_id);
      return `<div class="fila"><span><span class="muestra" style="background:${color(k)}"></span>${escapar(c.comuna)}</span>
        <span>${p?.casos != null ? fmt.format(p.casos) : "–"} <span class="secundario">(${p?.casos_anno_anterior != null ? fmt.format(p.casos_anno_anterior) : "–"})</span></span></div>`;
    });
    const raiz = tooltip.parentElement!.getBoundingClientRect();
    mostrarTooltip(
      `<strong>Semana del ${fechaCorta(s.fecha_desde)}</strong><div class="secundario">casos (año anterior)</div>${filas.join("")}`,
      (cx / W) * caja.width + caja.left - raiz.left,
      ev.clientY - raiz.top + 10,
    );
  });
  zona.addEventListener("pointerleave", () => {
    cursor.setAttribute("visibility", "hidden");
    ocultarTooltip();
  });

  cont.setAttribute(
    "aria-label",
    `Casos por semana de ${panel.comunas.map((c) => c.comuna).join(", ")}: ${panel.delito.toLowerCase()}`,
  );
  dibujarTabla(panel, semanas);
}

function dibujarTabla(panel: Panel, semanas: Punto[]) {
  const filas = semanas.map((s) => {
    const celdas = panel.comunas.map((c) => {
      const p = c.serie.find((q) => q.semana_id === s.semana_id);
      return `<td>${p?.casos != null ? fmt.format(p.casos) : "–"}</td><td>${p?.casos_anno_anterior != null ? fmt.format(p.casos_anno_anterior) : "–"}</td>`;
    });
    return `<tr><td>${fechaCorta(s.fecha_desde)}</td>${celdas.join("")}</tr>`;
  });
  const cabeza = panel.comunas.map((c) => `<th colspan="2">${escapar(c.comuna)}</th>`).join("");
  const sub = panel.comunas.map(() => `<th>Casos</th><th>Año ant.</th>`).join("");
  $<HTMLDivElement>("tabla-serie").innerHTML =
    `<table><thead><tr><th>Semana</th>${cabeza}</tr><tr><th></th>${sub}</tr></thead><tbody>${filas.join("")}</tbody></table>`;
}

// ---------- desglose por delito (barras) ----------

function dibujarDesglose(panel: Panel) {
  const cont = $<HTMLDivElement>("barras");
  cont.replaceChildren();
  const d = panel.desglose;
  if (!d?.delitos.length) {
    $("subtitulo-desglose").textContent = "";
    cont.innerHTML = `<p class="vacio">Sin desglose para esta semana.</p>`;
    return;
  }
  $("subtitulo-desglose").textContent =
    `${d.comuna}, ${d.semana}. La raya marca la misma semana del año anterior. Toca un delito para ver su serie.`;
  const max = Math.max(...d.delitos.map((f) => Math.max(f.casos, f.casos_anno_anterior ?? 0)), 1);
  // Las categorías en 0 este año y el anterior van juntas en una línea, no como barras vacías.
  const sinCasos = d.delitos.filter((f) => !f.casos && !f.casos_anno_anterior);
  for (const f of d.delitos.filter((f) => f.casos || f.casos_anno_anterior)) {
    const fila = document.createElement("div");
    fila.className = "barra";
    fila.tabIndex = 0;
    fila.setAttribute("role", "button");
    if (f.delito === panel.delito) fila.setAttribute("aria-current", "true");
    fila.innerHTML = `
      <span class="nombre" title="${escapar(f.delito)}">${escapar(f.delito.toLowerCase())}</span>
      <span class="pista">
        <span class="relleno" style="width:${(f.casos / max) * 100}%"></span>
        ${f.casos_anno_anterior != null ? `<span class="marca" style="left:calc(${(f.casos_anno_anterior / max) * 100}% - 1px)"></span>` : ""}
      </span>
      <span class="valor">${fmt.format(f.casos)}</span>`;
    const elegir = () => cambiarDelito(f.delito);
    fila.addEventListener("click", elegir);
    fila.addEventListener("keydown", (ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), elegir()));
    fila.addEventListener("pointermove", (ev) => {
      const raiz = tooltip.parentElement!.getBoundingClientRect();
      mostrarTooltip(
        `<strong>${escapar(f.delito)}</strong>
         <div class="fila"><span>Esta semana</span><span>${fmt.format(f.casos)}</span></div>
         <div class="fila"><span>Año anterior</span><span>${f.casos_anno_anterior != null ? fmt.format(f.casos_anno_anterior) : "–"}</span></div>
         <div class="fila"><span>Variación</span><span>${variacionTexto(f.variacion_pct)}</span></div>`,
        ev.clientX - raiz.left,
        ev.clientY - raiz.top + 12,
      );
    });
    fila.addEventListener("pointerleave", ocultarTooltip);
    cont.append(fila);
  }
  if (sinCasos.length) {
    const nota = document.createElement("p");
    nota.className = "secundario";
    nota.title = sinCasos.map((f) => f.delito.toLowerCase()).join(", ");
    nota.textContent = `${sinCasos.length} categorías sin casos ni esta semana ni la del año anterior.`;
    cont.append(nota);
  }

  const select = $<HTMLSelectElement>("delito");
  if (select.options.length <= 1) {
    for (const nombre of d.delitos.map((f) => f.delito).sort()) {
      select.add(new Option(nombre.toLowerCase(), nombre));
    }
  }
  select.value = panel.delito === "TOTAL" ? "" : panel.delito;
  select.disabled = false;
}

// ---------- estado y host ----------

function render(panel: Panel) {
  estado.panel = { ...panel, desglose: panel.desglose ?? estado.panel?.desglose };
  const p = estado.panel;
  const nombres = p.comunas.map((c) => c.comuna);
  $("titulo").textContent = nombres.join(" · ");
  $("subtitulo").textContent = `${p.delito === "TOTAL" ? "Total de casos" : p.delito.toLowerCase()} · últimas ${p.comunas[0]?.serie.length ?? 0} semanas`;
  $("fuente").textContent = `Fuente: ${p.fuente.nombre}`;
  ($<HTMLButtonElement>("explicar")).disabled = false;
  dibujarSerie(p);
  dibujarDesglose(p);
}

async function cambiarDelito(delito: string) {
  const p = estado.panel;
  if (!p) return;
  const resultado = await app.callServerTool({
    name: "serie_semanal",
    arguments: {
      comunas: p.comunas.map((c) => String(c.comuna_id)),
      ultimas: estado.ultimas,
      ...(delito ? { delito } : {}),
    },
  });
  if (resultado.isError || !resultado.structuredContent) {
    $("subtitulo").textContent = "No se pudo cargar esa serie.";
    return;
  }
  render(resultado.structuredContent as unknown as Panel);
  // Que el modelo sepa qué está mirando la persona si después pregunta "¿y esto?".
  await app.updateModelContext({
    content: [{
      type: "text",
      text: `La persona está viendo en el panel: ${delito || "total de casos"} en ${p.comunas.map((c) => c.comuna).join(", ")}, últimas ${estado.ultimas} semanas.`,
    }],
  });
}

function aplicarContexto(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

$<HTMLSelectElement>("delito").addEventListener("change", (ev) => {
  void cambiarDelito((ev.target as HTMLSelectElement).value);
});
$<HTMLButtonElement>("ver-tabla").addEventListener("click", (ev) => {
  estado.tabla = !estado.tabla;
  (ev.currentTarget as HTMLButtonElement).setAttribute("aria-pressed", String(estado.tabla));
  (ev.currentTarget as HTMLButtonElement).textContent = estado.tabla ? "Ver gráfico" : "Ver tabla";
  $("grafico").hidden = estado.tabla;
  $("tabla-serie").hidden = !estado.tabla;
});
$<HTMLButtonElement>("explicar").addEventListener("click", () => {
  const p = estado.panel;
  if (!p) return;
  void app.sendMessage({
    role: "user",
    content: [{
      type: "text",
      text: `Explica qué muestra el panel de Ley STOP para ${p.comunas.map((c) => c.comuna).join(", ")} (${p.delito === "TOTAL" ? "total de casos" : p.delito.toLowerCase()}): tendencia de las últimas semanas y comparación con el año anterior.`,
    }],
  });
});

app.addEventListener("toolinput", (params) => {
  const ultimas = (params.arguments as { ultimas?: number } | undefined)?.ultimas;
  if (typeof ultimas === "number") estado.ultimas = ultimas;
});
app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    const texto = resultado.content?.find((c) => c.type === "text");
    $("subtitulo").textContent = texto && "text" in texto ? String(texto.text) : "No hay datos para mostrar.";
    return;
  }
  render(resultado.structuredContent as unknown as Panel);
});
app.addEventListener("hostcontextchanged", (ctx) => aplicarContexto(ctx));

await app.connect();
aplicarContexto(app.getHostContext());
