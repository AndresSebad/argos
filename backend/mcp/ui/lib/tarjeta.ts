// Piezas comunes de las tarjetas (paneles MCP App): conexión con el host, preguntas al agente,
// marcadores de incidentes y textos. Cada tarjeta responde una pregunta; un clic dentro de ella
// no abre cajones: le pregunta al agente (app.sendMessage), que responde con otra tarjeta.
import { App, applyHostFonts, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import mapboxgl from "./mapbox";
import { icono, type Icono } from "./iconos";

export type Gravedad = "critica" | "alta" | "media" | "baja";
export const GRAVEDADES: Gravedad[] = ["critica", "alta", "media", "baja"];
export const NOMBRE_GRAVEDAD: Record<Gravedad, string> = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  baja: "Baja",
};

export interface Incidente {
  id: string;
  tipo: string;
  gravedad: Gravedad;
  comuna: string;
  lng: number;
  lat: number;
  reportado_en: string;
  reportado_por: string;
  estado: "nuevo" | "en_atencion" | "cerrado";
  distancia_m?: number;
  /** "prensa": lo publicado en prensa y redes (hechos de ingest); "sosafe": reporte de un vecino en la app. Ambos sin verificar. */
  origen?: "prensa" | "sosafe";
  titulo?: string | null;
  lugar?: string | null;
  /** SoSafe: fotos que subió quien reporta (report-files.sosafeapp.com), hasta 3. */
  fotos?: string[];
  /** Llamada resuelta: llegó la patrulla que se le asignó (mundo vivo). */
  resuelto?: { unidad: string; central: string; en: string };
}

/** Denuncia real recibida por teléfono (no simulada): se marca distinto en el mapa y en las listas. */
export const esLlamada = (i: Pick<Incidente, "reportado_por">) => i.reportado_por === "Llamada a la central";

/** Publicado en prensa o redes (sin verificar): anillo hueco en el mapa, ícono de prensa en las listas. */
export const esHecho = (i: Pick<Incidente, "origen">) => i.origen === "prensa";

/** Reporte ciudadano de SoSafe (sin verificar): marcador cuadrado, ícono de app en las listas. */
export const esSosafe = (i: Pick<Incidente, "origen">) => i.origen === "sosafe";

/** Lo que una patrulla puede ir a atender: las llamadas y los reportes de SoSafe. */
export const esAtendible = (i: Pick<Incidente, "reportado_por" | "origen">) => esLlamada(i) || esSosafe(i);

const fechaCorta = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const ESTADOS = { nuevo: "Nuevo", en_atencion: "En atención", cerrado: "Cerrado" } as const;

/** El estado como se lee en el popup: una llamada resuelta por su patrulla dice "Resuelto". */
const textoEstado = (i: Incidente) => (i.resuelto ? "Resuelto" : ESTADOS[i.estado]);
/** Línea de lugar, hora y estado de una llamada (se rehace si cambia el estado). */
const lineaEstado = (i: Incidente) => `${i.comuna} · ${horaCorta.format(new Date(i.reportado_en))} · ${textoEstado(i)}`;

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const capital = (t: string) => t.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (l) => l.toUpperCase());
export const horaCorta = new Intl.DateTimeFormat("es-CL", { hour: "2-digit", minute: "2-digit" });
export const token = document.querySelector<HTMLMetaElement>('meta[name="mapbox-token"]')?.content ?? "";

export function hace(iso: string, ahora: number = Date.now()): string {
  const min = Math.max(0, Math.round((ahora - Date.parse(iso)) / 60_000));
  return min < 1 ? "recién" : `hace ${min} min`;
}

/** Conecta con el host. Solo toma sus fuentes: los colores son siempre los de la sala (oscuro). */
export function crearApp(nombre: string): App {
  return new App({ name: nombre, version: "0.2.0" }, {}, { autoResize: true });
}
export function aplicarFuentes(ctx: McpUiHostContext | undefined) {
  if (ctx?.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  ajustarAlto(ctx);
}

/** Lo que ChatGPT expone además del puente MCP Apps. Solo se lee como respaldo para el alto. */
interface GlobalesOpenAI {
  displayMode?: string;
  maxHeight?: number;
}
const openai = (): GlobalesOpenAI | undefined => (window as unknown as { openai?: GlobalesOpenAI }).openai;

/** Contexto acumulado: hostcontextchanged trae solo lo que cambió (p. ej. las medidas sin el modo). */
let contexto: McpUiHostContext = {};

/**
 * Responsiva: en pantalla completa o en un panel de alto fijo (el lateral de ChatGPT), la tarjeta
 * llena el alto del host y el mapa se estira (clase `llena`, ver tema.css). En línea no: ahí el alto
 * lo pone el contenido, y si se llenara el viewport la tarjeta no volvería a achicarse al salir de
 * pantalla completa (autoResize informaría el alto grande de antes).
 *
 * El alto se toma del host (`--alto-host`), no de `100dvh`: ChatGPT dimensiona el iframe con el alto
 * que informa autoResize también en pantalla completa, así que `100dvh` es el alto en línea de antes
 * y el mapa no crecía. Orden: alto fijo del contenedor, su alto máximo (solo fuera de línea) y, si el
 * host no manda medidas, `window.openai.maxHeight` de ChatGPT.
 */
function ajustarAlto(ctx: McpUiHostContext | undefined) {
  if (ctx) contexto = { ...contexto, ...ctx };
  const dim = contexto.containerDimensions;
  const gpt = openai();
  const modo = contexto.displayMode ?? gpt?.displayMode ?? "inline";
  const altoFijo = dim != null && "height" in dim ? dim.height : undefined;
  const llena = modo !== "inline" || altoFijo != null;
  const maximo = dim != null && "maxHeight" in dim ? dim.maxHeight : undefined;
  const alto = altoFijo ?? (llena ? (maximo ?? gpt?.maxHeight) : undefined);

  const raiz = document.documentElement;
  raiz.classList.toggle("llena", llena);
  if (llena && alto != null && Number.isFinite(alto) && alto > 0) raiz.style.setProperty("--alto-host", `${Math.floor(alto)}px`);
  else raiz.style.removeProperty("--alto-host");
}
// ChatGPT avisa así cuando cambian sus globales (modo, alto máximo).
window.addEventListener("openai:set_globals", () => ajustarAlto(undefined));
window.addEventListener("resize", () => ajustarAlto(undefined));

/**
 * Mapbox (3.25) solo se redimensiona con el resize de la ventana; el contenedor también cambia sin
 * él (la clase `llena` al pasar a pantalla completa o al panel lateral). Esto lo sigue directo.
 */
export function seguirTamano(m: mapboxgl.Map) {
  new ResizeObserver(() => m.resize()).observe(m.getContainer());
}

/** Le pregunta al agente como si lo escribiera la persona. */
export async function preguntar(app: App, texto: string) {
  try {
    await app.sendMessage({ role: "user", content: [{ type: "text", text: texto }] });
  } catch (error) {
    console.error("sendMessage:", error);
  }
}

/** Botón de una línea bajo el mapa que, al tocarlo, le pregunta `pregunta` al agente. */
export function linea(app: App, partes: { punto?: string; principal: string; resto?: string; cuando?: string; clase?: string }, pregunta: string): HTMLLIElement {
  const li = document.createElement("li");
  const b = document.createElement("button");
  b.type = "button";
  b.className = `linea ${partes.clase ?? ""}`;
  b.title = `Preguntar: ${pregunta}`;
  if (partes.punto) {
    const p = document.createElement("span");
    p.className = `punto ${partes.punto}`;
    b.append(p);
  }
  const principal = document.createElement("span");
  principal.className = "principal";
  principal.textContent = partes.principal;
  b.append(principal);
  if (partes.resto) {
    const r = document.createElement("span");
    r.className = "resto";
    r.textContent = partes.resto;
    b.append(r);
  }
  if (partes.cuando) {
    const c = document.createElement("span");
    c.className = "cuando";
    c.textContent = partes.cuando;
    b.append(c);
  }
  b.addEventListener("click", () => void preguntar(app, pregunta));
  li.append(b);
  return li;
}

/**
 * Fila del cuerpo del pie (ver lib/marco.ts): punto o ícono, tipo en blanco, detalle en gris y
 * hora a la derecha. Con `pregunta`, es un botón que se la hace al agente; sin ella, solo texto.
 */
export function fila(
  app: App,
  partes: { punto?: string; icono?: HTMLElement | null; tipo: string; detalle?: string; cuando?: string; clase?: string; fecha?: string },
  pregunta?: string,
): HTMLLIElement {
  const li = document.createElement("li");
  const b = document.createElement(pregunta ? "button" : "div");
  if (b instanceof HTMLButtonElement) {
    b.type = "button";
    b.title = `Preguntar: ${pregunta}`;
    b.addEventListener("click", () => void preguntar(app, pregunta!));
  }
  b.className = `fila ${partes.clase ?? ""}`;
  if (partes.punto) {
    const p = document.createElement("span");
    p.className = `punto ${partes.punto}`;
    b.append(p);
  }
  const tipo = document.createElement("span");
  tipo.className = "tipo";
  if (partes.icono) tipo.append(partes.icono);
  tipo.append(partes.tipo);
  b.append(tipo);
  if (partes.detalle) {
    const d = document.createElement("span");
    d.className = "detalle";
    d.textContent = partes.detalle;
    b.append(d);
  }
  if (partes.cuando) {
    const c = document.createElement("time");
    c.className = "cuando";
    if (partes.fecha) c.dateTime = partes.fecha;
    c.textContent = partes.cuando;
    b.append(c);
  }
  li.append(b);
  return li;
}

export function chip(app: App, texto: string, pregunta: string, clase = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `chip ${clase}`;
  b.textContent = texto;
  b.title = `Preguntar: ${pregunta}`;
  b.addEventListener("click", () => void preguntar(app, pregunta));
  return b;
}

/** Leyenda de gravedad con conteos (lo único que va sobre el mapa). */
export function leyendaGravedad(ul: HTMLElement, conteo: Record<Gravedad, number>) {
  ul.replaceChildren();
  for (const g of GRAVEDADES) {
    const li = document.createElement("li");
    const p = document.createElement("span");
    p.className = `punto ${g}`;
    const n = document.createElement("b");
    n.textContent = String(conteo[g] ?? 0);
    li.append(p, NOMBRE_GRAVEDAD[g], n);
    ul.append(li);
  }
}

/** Ícono que distingue el origen de un incidente en listas (llamada real, prensa) o nada. */
export function iconoDe(i: Pick<Incidente, "reportado_por" | "origen">): HTMLSpanElement | null {
  return esLlamada(i) ? icono("llamada") : esHecho(i) ? icono("prensa") : esSosafe(i) ? icono("app") : null;
}

/**
 * El popup y, en las llamadas y los reportes de SoSafe, un hueco al final para que cada tarjeta
 * agregue lo suyo (la patrulla asignada).
 */
function popupConLugar(i: Incidente): { popup: mapboxgl.Popup; extra: HTMLElement | null } {
  const p = popupBase(i);
  if (esSosafe(i)) {
    const extra = document.createElement("div");
    extra.className = "popup-extra";
    extra.hidden = true;
    contenidoDe.get(p)?.append(extra);
    return { popup: p, extra };
  }
  if (!esLlamada(i)) return { popup: p, extra: null };
  const sosafe = document.createElement("div");
  sosafe.className = "popup-sosafe";
  sosafe.hidden = true;
  const extra = document.createElement("div");
  extra.className = "popup-extra";
  extra.hidden = true;
  contenidoDe.get(p)?.append(sosafe, extra);
  return { popup: p, extra };
}

const contenidoDe = new WeakMap<mapboxgl.Popup, HTMLElement>();

/** "robo con violencia" → "Robo con Violencia": mayúscula inicial salvo en las palabras cortas que unen. */
const MENORES = new Set(["a", "al", "con", "de", "del", "el", "en", "la", "las", "los", "o", "por", "sin", "y"]);
export function tituloTipo(t: string): string {
  return t
    .toLowerCase()
    .split(/(\s+)/)
    .map((p, n) => (n > 0 && MENORES.has(p) ? p : p.replace(/^\p{L}/u, (l) => l.toUpperCase())))
    .join("");
}

/**
 * Título del popup: un cuadrado del color de la gravedad con el ícono del origen en negro (llamada,
 * prensa, SoSafe) y el tipo. El origen se lee solo por el ícono.
 */
function tituloPopup(i: Incidente, texto: string): HTMLElement {
  const t = document.createElement("strong");
  const cuadro = icono(esHecho(i) ? "prensa" : esSosafe(i) ? "app" : "llamada", "popup-tipo");
  t.append(cuadro, texto);
  return t;
}

function popupBase(i: Incidente): mapboxgl.Popup {
  const cont = document.createElement("div");
  const clase = `popup-${i.gravedad} popup-con-tipo`;
  if (esHecho(i) || esSosafe(i)) {
    const l1 = document.createElement("div");
    l1.textContent = [i.lugar, i.comuna, fechaCorta.format(new Date(i.reportado_en))].filter(Boolean).join(" · ");
    // La fuente va en el detalle: cada dato dice de dónde viene.
    const l2 = document.createElement("div");
    l2.textContent = esHecho(i) ? `${tituloTipo(i.tipo)} · prensa y redes, sin verificar` : "SoSafe, reporte de un vecino";
    cont.append(tituloPopup(i, esHecho(i) ? (i.titulo ?? tituloTipo(i.tipo)) : tituloTipo(i.tipo)), l1);
    if (esSosafe(i)) {
      // Lo que escribió el vecino y sus fotos, antes de la fuente.
      if (i.titulo) cont.append(textoVecino(i.titulo));
      if (i.fotos?.length) cont.append(tiraFotos(i.fotos));
    }
    cont.append(l2);
    return conContenido(new mapboxgl.Popup({ offset: 12, closeButton: false, className: clase }), cont);
  }
  const l1 = document.createElement("div");
  l1.className = "popup-estado";
  l1.textContent = lineaEstado(i);
  const l2 = document.createElement("div");
  l2.textContent = `Gravedad ${NOMBRE_GRAVEDAD[i.gravedad].toLowerCase()} · ${i.reportado_por}`;
  cont.append(tituloPopup(i, tituloTipo(i.tipo)), l1, l2);
  return conContenido(new mapboxgl.Popup({ offset: 12, closeButton: false, className: clase }), cont);
}

/** El texto del reporte, citado tal como lo publicó el vecino (ya limpio de datos personales). */
function textoVecino(texto: string): HTMLElement {
  const q = document.createElement("q");
  q.className = "popup-texto";
  q.textContent = texto;
  return q;
}

/**
 * Fotos del reporte en miniatura; tocar una la agranda dentro del popup (y otra vez la achica).
 * Si una no carga, se quita.
 */
function tiraFotos(fotos: readonly string[]): HTMLElement {
  const tira = document.createElement("div");
  tira.className = "popup-fotos";
  fotos.forEach((url, n) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "popup-foto";
    b.setAttribute("aria-label", `Foto ${n + 1} del reporte en SoSafe. Tocar para agrandar`);
    b.setAttribute("aria-pressed", "false");
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => b.remove());
    b.append(img);
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const grande = !b.classList.contains("grande");
      for (const otra of tira.querySelectorAll(".popup-foto.grande")) {
        otra.classList.remove("grande");
        otra.setAttribute("aria-pressed", "false");
      }
      b.classList.toggle("grande", grande);
      b.setAttribute("aria-pressed", String(grande));
    });
    tira.append(b);
  });
  return tira;
}

/** Metros entre dos puntos (haversine). */
function metros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** Qué cuenta como "cerca" de una llamada: a 500 m, desde 6 h antes hasta 1 h después. */
const SOSAFE_CERCA_M = 500;
const SOSAFE_ANTES_MS = 6 * 3_600_000;
const SOSAFE_DESPUES_MS = 3_600_000;
const SOSAFE_MAXIMO = 3;

/** Los reportes de SoSafe cerca de la llamada, del más cercano al más lejano. */
export function sosafeCerca(llamada: Incidente, todos: readonly Incidente[]): { i: Incidente; m: number }[] {
  const t = Date.parse(llamada.reportado_en);
  return todos
    .filter((s) => esSosafe(s))
    .filter((s) => {
      const ts = Date.parse(s.reportado_en);
      return ts >= t - SOSAFE_ANTES_MS && ts <= t + SOSAFE_DESPUES_MS;
    })
    .map((s) => ({ i: s, m: metros(llamada, s) }))
    .filter((x) => x.m <= SOSAFE_CERCA_M)
    .sort((a, b) => a.m - b.m)
    .slice(0, SOSAFE_MAXIMO);
}

/** Sección del popup de una llamada: lo que reportaron los vecinos en SoSafe cerca, con fotos. */
function llenarSosafe(seccion: HTMLElement, cerca: readonly { i: Incidente; m: number }[]) {
  seccion.hidden = !cerca.length;
  if (!cerca.length) {
    seccion.replaceChildren();
    return;
  }
  const titulo = document.createElement("div");
  titulo.className = "popup-sosafe-titulo";
  titulo.append(icono("app"), "Vecinos en SoSafe, cerca");
  const filas = cerca.map(({ i, m }) => {
    const fila = document.createElement("div");
    fila.className = `popup-sosafe-fila popup-${i.gravedad}`;
    const cabeza = document.createElement("div");
    cabeza.className = "popup-sosafe-cabeza";
    const tipo = document.createElement("span");
    tipo.className = "popup-sosafe-tipo";
    tipo.textContent = tituloTipo(i.tipo);
    // Distancia y hora juntas: si no cabe, baja entera a la línea siguiente.
    const donde = document.createElement("span");
    donde.className = "popup-hora";
    donde.textContent = `${m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`} · ${horaCorta.format(new Date(i.reportado_en))}`;
    cabeza.append(tipo, " · ", donde);
    fila.append(cabeza);
    if (i.titulo) fila.append(textoVecino(i.titulo));
    if (i.fotos?.length) fila.append(tiraFotos(i.fotos));
    return fila;
  });
  const fuente = document.createElement("div");
  fuente.className = "popup-sosafe-fuente";
  fuente.textContent = "SoSafe, reportes de vecinos en tiempo real";
  seccion.replaceChildren(titulo, ...filas, fuente);
}

function conContenido(p: mapboxgl.Popup, cont: HTMLElement): mapboxgl.Popup {
  contenidoDe.set(p, cont);
  return p.setDOMContent(cont);
}

const claseMarcador = (i: Incidente) =>
  `marcador ${i.gravedad}${i.estado === "nuevo" ? " nuevo" : ""}${i.estado === "cerrado" ? " cerrado" : ""}${esLlamada(i) ? " llamada" : ""}${esHecho(i) ? " hecho" : ""}${esSosafe(i) ? " sosafe" : ""}`;

/** Marcadores HTML de incidentes: agrega los nuevos, actualiza los que siguen y quita los que salieron. */
// Mapbox pone sus propias clases en el elemento del marcador: nuestras clases van en un hijo.
export interface OpcionesMarcadores {
  /**
   * Al tocar un incidente (abre su popup). `extra` es el hueco al final del popup de una llamada
   * (null en prensa y SoSafe) para lo que la tarjeta quiera agregar.
   */
  alTocar?: (i: Incidente, extra: HTMLElement | null, popup: mapboxgl.Popup) => void;
}

export class Marcadores {
  private porId = new Map<string, { marker: mapboxgl.Marker; el: HTMLElement; i: Incidente; extra: HTMLElement | null }>();
  private primera = true;
  constructor(
    private mapa: mapboxgl.Map,
    private opciones: OpcionesMarcadores = {},
  ) {}

  sincronizar(lista: Incidente[]) {
    const vigentes = new Set(lista.map((i) => i.id));
    for (const [id, m] of this.porId) {
      if (!vigentes.has(id)) {
        m.marker.remove();
        this.porId.delete(id);
      }
    }
    // Del más antiguo al más nuevo, para que los recientes queden encima.
    for (const i of [...lista].reverse()) {
      const existente = this.porId.get(i.id);
      if (existente) {
        existente.el.className = claseMarcador(i);
        if (existente.i.estado !== i.estado || !!existente.i.resuelto !== !!i.resuelto) {
          const popup = existente.marker.getPopup();
          const linea = popup ? contenidoDe.get(popup)?.querySelector(".popup-estado") : null;
          if (linea) linea.textContent = lineaEstado(i);
        }
        existente.i = i;
        continue;
      }
      const caja = document.createElement("div");
      const el = document.createElement("div");
      el.className = claseMarcador(i) + (this.primera ? "" : " llegando");
      if (esLlamada(i)) el.append(icono("llamada"));
      el.setAttribute("aria-label", `${esLlamada(i) ? "Llamada: " : esHecho(i) ? "En prensa: " : esSosafe(i) ? "SoSafe: " : ""}${i.tipo}, ${i.comuna}`);
      caja.append(el);
      // Las llamadas reales encima de los simulados.
      if (esLlamada(i)) caja.style.zIndex = "2";
      const { popup: p, extra } = popupConLugar(i);
      const marker = new mapboxgl.Marker({ element: caja }).setLngLat([i.lng, i.lat]).setPopup(p).addTo(this.mapa);
      const registro = { marker, el, i, extra };
      this.porId.set(i.id, registro);
      caja.addEventListener("click", () => {
        // La llamada muestra lo que reportaron los vecinos cerca, con lo que haya en el mapa ahora.
        if (esLlamada(registro.i)) {
          const seccion = contenidoDe.get(p)?.querySelector<HTMLElement>(".popup-sosafe");
          if (seccion) llenarSosafe(seccion, sosafeCerca(registro.i, [...this.porId.values()].map((r) => r.i)));
        }
        this.opciones.alTocar?.(registro.i, registro.extra, p);
      });
    }
    this.primera = false;
  }
}

/** Muestra un error del host o del servidor en la tarjeta, sin romperla. */
export function textoDeError(resultado: { content?: { type: string; text?: string }[] }): string {
  const t = resultado.content?.find((c) => c.type === "text");
  return t?.text ? String(t.text) : "No hay datos para mostrar.";
}
