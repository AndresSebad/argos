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
  /** Llamada resuelta: llegó la patrulla que se le asignó (mundo vivo). */
  resuelto?: { unidad: string; central: string; en: string };
}

/** Denuncia real recibida por teléfono (no simulada): se marca distinto en el mapa y en las listas. */
export const esLlamada = (i: Pick<Incidente, "reportado_por">) => i.reportado_por === "Llamada a la central";

/** Publicado en prensa o redes (sin verificar): anillo hueco en el mapa, ícono de prensa en las listas. */
export const esHecho = (i: Pick<Incidente, "origen">) => i.origen === "prensa";

/** Reporte ciudadano de SoSafe (sin verificar): marcador cuadrado, ícono de app en las listas. */
export const esSosafe = (i: Pick<Incidente, "origen">) => i.origen === "sosafe";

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

/**
 * Responsiva: en pantalla completa o en un panel de alto fijo (el lateral de ChatGPT), la tarjeta
 * llena el alto del host y el mapa se estira (clase `llena`, ver tema.css). En línea no: ahí el alto
 * lo pone el contenido, y si se llenara el viewport la tarjeta no volvería a achicarse al salir de
 * pantalla completa (autoResize informaría el alto grande de antes). `ctx` puede venir parcial
 * (hostcontextchanged): solo se cambia si trae el modo o las medidas.
 */
function ajustarAlto(ctx: McpUiHostContext | undefined) {
  if (!ctx || (ctx.displayMode === undefined && ctx.containerDimensions === undefined)) return;
  const modo = ctx.displayMode ?? "inline";
  const altoFijo = ctx.containerDimensions != null && "height" in ctx.containerDimensions;
  document.documentElement.classList.toggle("llena", modo !== "inline" || altoFijo);
}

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

/** El popup y, en las llamadas, un hueco al final para que cada tarjeta agregue lo suyo (la patrulla asignada). */
function popupConLugar(i: Incidente): { popup: mapboxgl.Popup; extra: HTMLElement | null } {
  const p = popupBase(i);
  if (!esLlamada(i)) return { popup: p, extra: null };
  const extra = document.createElement("div");
  extra.className = "popup-extra";
  extra.hidden = true;
  contenidoDe.get(p)?.append(extra);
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
    l2.textContent = esHecho(i) ? `${tituloTipo(i.tipo)} · prensa y redes, sin verificar` : "SoSafe, reporte de un vecino sin verificar";
    cont.append(tituloPopup(i, esHecho(i) ? (i.titulo ?? tituloTipo(i.tipo)) : tituloTipo(i.tipo)), l1, l2);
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
      if (this.opciones.alTocar) caja.addEventListener("click", () => this.opciones.alTocar?.(registro.i, registro.extra, p));
    }
    this.primera = false;
  }
}

/** Muestra un error del host o del servidor en la tarjeta, sin romperla. */
export function textoDeError(resultado: { content?: { type: string; text?: string }[] }): string {
  const t = resultado.content?.find((c) => c.type === "text");
  return t?.text ? String(t.text) : "No hay datos para mostrar.";
}
