// Panel MCP App "durante": mapa 3D (Mapbox Standard) con incidentes en vivo. Recibe el resultado
// de `mostrar_incidentes` y vuelve a llamar la misma tool cada pocos segundos para traer lo nuevo.
// Si trae `foco` (un lugar que pidió la persona), centra ahí, marca un radio y lista primero lo
// cercano. Hoy los incidentes son SIMULADOS (ver src/simulado.ts).
// También lo usa `replay_incidente` (modo replay, src/replay.ts): dibuja además las comunas del
// caso, la ruta recorrida y la prevista, las unidades de cada fuerza y un botón para avanzar.
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
// Fijado en 3.25.0: ver la nota en mapa.ts.
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import "mapbox-gl/dist/mapbox-gl.css";
import geo from "./geo/comunas.json";

const limites = geo as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: number; nombre: string }>;

type Gravedad = "alta" | "media" | "baja";
interface Incidente {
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
}
interface Foco {
  nombre: string;
  lng: number;
  lat: number;
  comuna: string | null;
  radio_m: number;
  cercanos: number;
}
interface Unidad {
  id: string;
  fuerza: "sc-las-condes" | "sc-vitacura" | "carabineros";
  fuerza_nombre: string;
  tipo: string;
  estado: "disponible" | "ocupada";
  jurisdiccion: string;
  lng: number;
  lat: number;
}
interface Escenario {
  id: string;
  nombre: string;
  hora: string;
  siguiente: string | null;
  horas: string[];
  eventos: { hora: string; tipo: string; fuente: string; texto: string; lugar?: string }[];
  posicion: { lugar: string; comuna: string; lng: number; lat: number; hora: string } | null;
  ruta: { corredor: string; recorrida: [number, number][]; prevista: [number, number][] };
  cruce: { lugar: string; comuna: string; hora_estimada?: string } | null;
  comunas: number[];
  unidades: Unidad[];
}
interface Resultado {
  modo?: "replay";
  escenario?: Escenario;
  foco?: Foco;
  generado_en: string;
  ventana_minutos: number;
  total: number;
  por_gravedad: Record<Gravedad, number>;
  incidentes: Incidente[];
  fuente: { nombre: string; nota: string };
}

const CADA_MS = 10_000;
const ESTADOS = { nuevo: "Nuevo", en_atencion: "En atención", cerrado: "Cerrado" } as const;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const capital = (t: string) => t.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (l) => l.toUpperCase());
const hora = new Intl.DateTimeFormat("es-CL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const token = document.querySelector<HTMLMetaElement>('meta[name="mapbox-token"]')?.content ?? "";
const app = new App({ name: "leystop-incidentes", version: "0.1.0" }, {}, { autoResize: true });

let mapa: mapboxgl.Map | undefined;
let tema: "light" | "dark" = "light";
let minutos = 60;
let temporizador: ReturnType<typeof setInterval> | undefined;
const marcadores = new Map<string, { marker: mapboxgl.Marker; el: HTMLElement }>();
let incidentes = new Map<string, Incidente>();
let primeraCarga = true;
let foco: Foco | undefined;
let replay: Escenario | undefined;
let autoMarker: mapboxgl.Marker | undefined;
let unidadesDibujadas = false;
/** Standard carga sus imports aparte: isStyleLoaded() puede seguir en false tras style.load. */
let estiloListo = false;

// ---------- mapa ----------

/** Standard trae edificios 3D; de noche en tema oscuro, como una central de monitoreo. */
function presetDeLuz(): "day" | "night" {
  return tema === "dark" ? "night" : "day";
}

function crearMapa() {
  if (!token.startsWith("pk.")) {
    $("subtitulo").textContent = "Falta el token de Mapbox (MAPBOX_TOKEN en el servidor).";
    return;
  }
  mapboxgl.accessToken = token;
  mapa = new mapboxgl.Map({
    container: "mapa",
    style: "mapbox://styles/mapbox/standard",
    config: {
      basemap: {
        lightPreset: presetDeLuz(),
        showPointOfInterestLabels: false,
        showTransitLabels: false,
      },
    },
    // Con un lugar, escala de barrio para ver los edificios; si no, Gran Santiago.
    // Replay: encuadra toda la huida (el feed ocupa la izquierda). Con un lugar, escala de barrio.
    ...(replay
      ? { bounds: limitesRuta(replay), fitBoundsOptions: { padding: { top: 60, bottom: 60, left: 290, right: 60 } } }
      : { center: (foco ? [foco.lng, foco.lat] : [-70.64, -33.45]) as [number, number], zoom: foco ? 15.2 : 11.7 }),
    pitch: replay ? 55 : foco ? 62 : 60,
    bearing: -18,
    antialias: true,
    cooperativeGestures: true, // dentro del chat, la rueda no debe secuestrar el scroll
  });
  mapa.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), "top-right");
  mapa.on("error", (ev) => console.error("mapbox:", ev.error?.message ?? ev));
  mapa.on("style.load", () => {
    estiloListo = true;
    dibujarFoco();
    dibujarReplay();
  });
}

// ---------- replay ----------

const COLOR_FUERZA: Record<Unidad["fuerza"], string> = {
  "sc-las-condes": "#0f8b8d",
  "sc-vitacura": "#7c5cff",
  carabineros: "#2e7d32",
};

function limitesRuta(e: Escenario): mapboxgl.LngLatBoundsLike {
  const pts = [...e.ruta.recorrida, ...e.ruta.prevista];
  const lngs = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}

function linea(coords: [number, number][]): GeoJSON.Feature<GeoJSON.LineString> {
  return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } };
}

/** Comunas del caso, ruta y unidades. Se llama al cargar el estilo y en cada paso del replay. */
function dibujarReplay() {
  if (!mapa || !replay) return;
  dibujarMarcadoresReplay();
  if (!estiloListo) return; // las capas se agregan en style.load
  if (!mapa.getSource("comunas-caso")) {
    const ids = new Set(replay.comunas);
    mapa.addSource("comunas-caso", {
      type: "geojson",
      data: { type: "FeatureCollection", features: limites.features.filter((f) => ids.has(f.properties.id)) },
    });
    mapa.addLayer({
      id: "comunas-caso-area",
      type: "fill",
      source: "comunas-caso",
      paint: {
        "fill-color": ["match", ["get", "id"], 13114, COLOR_FUERZA["sc-las-condes"], COLOR_FUERZA["sc-vitacura"]],
        "fill-opacity": 0.07,
      },
    });
    mapa.addLayer({
      id: "comunas-caso-borde",
      type: "line",
      source: "comunas-caso",
      paint: { "line-color": "#1f2937", "line-width": 2.5, "line-opacity": 0.7 },
    });
    mapa.addSource("ruta-prevista", { type: "geojson", data: linea(replay.ruta.prevista) });
    mapa.addLayer({
      id: "ruta-prevista",
      type: "line",
      source: "ruta-prevista",
      layout: { "line-cap": "round" },
      paint: { "line-color": "#e5484d", "line-width": 3, "line-dasharray": [1.5, 1.5], "line-opacity": 0.8 },
    });
    mapa.addSource("ruta-recorrida", { type: "geojson", data: linea(replay.ruta.recorrida) });
    mapa.addLayer({
      id: "ruta-recorrida",
      type: "line",
      source: "ruta-recorrida",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#e5484d", "line-width": 5 },
    });
  } else {
    (mapa.getSource("ruta-prevista") as mapboxgl.GeoJSONSource).setData(linea(replay.ruta.prevista));
    (mapa.getSource("ruta-recorrida") as mapboxgl.GeoJSONSource).setData(linea(replay.ruta.recorrida));
  }
}

/** Unidades y vehículo: marcadores HTML, no dependen del estilo. */
function dibujarMarcadoresReplay() {
  if (!mapa || !replay) return;
  if (!unidadesDibujadas) {
    for (const u of replay.unidades) {
      const el = document.createElement("div");
      el.className = `unidad ${u.estado}`;
      el.style.setProperty("--fuerza", COLOR_FUERZA[u.fuerza]);
      el.textContent = u.id;
      const info = document.createElement("div");
      const t = document.createElement("strong");
      t.textContent = `${u.id} · ${u.fuerza_nombre}`;
      const d = document.createElement("div");
      d.textContent = `${capital(u.tipo)} · ${u.estado === "disponible" ? "Disponible" : "Ocupada"} · ${
        u.jurisdiccion === "region" ? "sin límite comunal" : `solo ${capital(u.jurisdiccion)}`
      }`;
      info.append(t, d);
      new mapboxgl.Marker({ element: el })
        .setLngLat([u.lng, u.lat])
        .setPopup(new mapboxgl.Popup({ offset: 14, closeButton: false }).setDOMContent(info))
        .addTo(mapa);
    }
    unidadesDibujadas = true;
  }
  if (replay.posicion) {
    if (!autoMarker) {
      const el = document.createElement("div");
      el.className = "auto";
      el.setAttribute("aria-label", "Vehículo en huida");
      autoMarker = new mapboxgl.Marker({ element: el }).setLngLat([replay.posicion.lng, replay.posicion.lat]).addTo(mapa);
    } else {
      autoMarker.setLngLat([replay.posicion.lng, replay.posicion.lat]);
    }
  }
}

function dibujarControlesReplay(e: Escenario) {
  const boton = $<HTMLButtonElement>("avanzar");
  boton.hidden = false;
  boton.textContent = e.siguiente ? `Siguiente evento · ${e.siguiente} ›` : "Reiniciar ↺";
  $("leyenda-replay").hidden = false;
}

async function avanzar() {
  if (!replay) return;
  const boton = $<HTMLButtonElement>("avanzar");
  boton.disabled = true;
  try {
    const r = await app.callServerTool({
      name: "replay_incidente",
      arguments: { hasta: replay.siguiente ?? replay.horas[0] },
    });
    if (!r.isError && r.structuredContent) render(r.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("replay:", error);
  } finally {
    boton.disabled = false;
  }
}

function dibujarFeedReplay(e: Escenario) {
  const ol = $("feed");
  ol.replaceChildren();
  $("titulo-feed").textContent = "Lo que llegó a la central";
  for (const ev of [...e.eventos].reverse()) {
    const li = document.createElement("li");
    if (ev.hora === e.hora) li.className = "nuevo-en-feed";
    const b = document.createElement("button");
    b.type = "button";
    const punto = document.createElement("span");
    punto.className = `punto ${ev.tipo === "llamada" ? "alta" : "media"}`;
    const tipo = document.createElement("span");
    tipo.className = "tipo";
    tipo.textContent = ev.fuente.replace(/\s*\(.*\)$/, "");
    const cuando = document.createElement("span");
    cuando.className = "secundario";
    cuando.textContent = ev.hora;
    const texto = document.createElement("span");
    texto.className = "donde texto-evento";
    texto.textContent = `“${ev.texto}”`;
    b.append(punto, tipo, cuando, texto);
    const inc = [...incidentes.values()].find((i) => i.reportado_por === ev.fuente);
    if (inc) b.addEventListener("click", () => irA(inc));
    li.append(b);
    ol.append(li);
  }
}

/** Polígono de un círculo de `radio` metros (para el radio "cerca" del lugar). */
function circulo(f: Foco): GeoJSON.Feature<GeoJSON.Polygon> {
  const pasos = 64;
  const dLat = f.radio_m / 110_574;
  const dLng = f.radio_m / (111_320 * Math.cos((f.lat * Math.PI) / 180));
  const anillo = Array.from({ length: pasos + 1 }, (_, i) => {
    const a = (i / pasos) * 2 * Math.PI;
    return [f.lng + dLng * Math.cos(a), f.lat + dLat * Math.sin(a)];
  });
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [anillo] } };
}

let pin: mapboxgl.Marker | undefined;
function dibujarFoco() {
  if (!mapa || !foco) return;
  if (!mapa.getSource("foco")) {
    mapa.addSource("foco", { type: "geojson", data: circulo(foco) });
    mapa.addLayer({ id: "foco-area", type: "fill", source: "foco", paint: { "fill-color": "#5b8def", "fill-opacity": 0.08 } });
    mapa.addLayer({
      id: "foco-borde",
      type: "line",
      source: "foco",
      paint: { "line-color": "#5b8def", "line-width": 2, "line-dasharray": [2, 2] },
    });
  }
  if (!pin) {
    const etiqueta = document.createElement("div");
    etiqueta.textContent = foco.nombre;
    pin = new mapboxgl.Marker({ color: "#1f2937", scale: 0.9 })
      .setLngLat([foco.lng, foco.lat])
      .setPopup(new mapboxgl.Popup({ offset: 28, closeButton: false, closeOnClick: false }).setDOMContent(etiqueta))
      .addTo(mapa);
    pin.togglePopup();
  }
}

function popup(i: Incidente): mapboxgl.Popup {
  const cont = document.createElement("div");
  const titulo = document.createElement("strong");
  titulo.textContent = i.tipo;
  const linea1 = document.createElement("div");
  linea1.textContent = `${i.comuna} · ${hora.format(new Date(i.reportado_en))}`;
  const linea2 = document.createElement("div");
  linea2.textContent = `Gravedad ${i.gravedad} · ${ESTADOS[i.estado]}`;
  const linea3 = document.createElement("div");
  linea3.textContent = `Reportado por: ${i.reportado_por}`;
  cont.append(titulo, linea1, linea2, linea3);
  return new mapboxgl.Popup({ offset: 14, closeButton: false }).setDOMContent(cont);
}

function claseMarcador(i: Incidente): string {
  return `marcador ${i.gravedad} ${i.estado === "nuevo" ? "nuevo" : ""} ${i.estado === "cerrado" ? "cerrado" : ""}`;
}

/** Agrega los incidentes nuevos, actualiza el estado de los que siguen y quita los que salieron. */
function sincronizarMarcadores(lista: Incidente[]) {
  if (!mapa) return;
  const vigentes = new Set(lista.map((i) => i.id));
  for (const [id, m] of marcadores) {
    if (!vigentes.has(id)) {
      m.marker.remove();
      marcadores.delete(id);
    }
  }
  // Del más antiguo al más nuevo, para que los recientes queden encima.
  for (const i of [...lista].reverse()) {
    const existente = marcadores.get(i.id);
    if (existente) {
      existente.el.className = claseMarcador(i);
      continue;
    }
    const el = document.createElement("div");
    el.className = claseMarcador(i) + (primeraCarga ? "" : " llegando");
    el.setAttribute("aria-label", `${i.tipo}, ${i.comuna}`);
    const marker = new mapboxgl.Marker({ element: el }).setLngLat([i.lng, i.lat]).setPopup(popup(i)).addTo(mapa);
    marcadores.set(i.id, { marker, el });
  }
}

function irA(i: Incidente) {
  if (!mapa) return;
  mapa.flyTo({ center: [i.lng, i.lat], zoom: 15.5, pitch: 62, duration: 1600, essential: true });
  const m = marcadores.get(i.id)?.marker;
  if (m && !m.getPopup()?.isOpen()) m.togglePopup();
}

// ---------- textos ----------

function dibujarFeed(lista: Incidente[], nuevos: Set<string>) {
  const ol = $("feed");
  ol.replaceChildren();
  // Con un lugar, primero lo que está dentro del radio (ya viene del más reciente al más antiguo).
  const cerca = foco ? lista.filter((i) => (i.distancia_m ?? Infinity) <= foco!.radio_m) : lista;
  $("titulo-feed").textContent = foco ? `A menos de ${foco.radio_m} m` : "Últimos reportes";
  if (!cerca.length) {
    const li = document.createElement("li");
    li.className = "vacio secundario";
    li.textContent = "Sin reportes en la última hora.";
    ol.append(li);
  }
  for (const i of cerca.slice(0, 5)) {
    const li = document.createElement("li");
    if (nuevos.has(i.id)) li.className = "nuevo-en-feed";
    const b = document.createElement("button");
    b.type = "button";
    const punto = document.createElement("span");
    punto.className = `punto ${i.gravedad}`;
    const tipo = document.createElement("span");
    tipo.className = "tipo";
    tipo.textContent = i.tipo;
    const cuando = document.createElement("span");
    cuando.className = "secundario";
    cuando.textContent = hora.format(new Date(i.reportado_en)).slice(0, 5);
    const donde = document.createElement("span");
    donde.className = "donde";
    donde.textContent =
      foco && i.distancia_m != null ? `a ${i.distancia_m} m · ${ESTADOS[i.estado]}` : `${i.comuna} · ${ESTADOS[i.estado]}`;
    b.append(punto, tipo, cuando, donde);
    b.addEventListener("click", () => irA(i));
    li.append(b);
    ol.append(li);
  }
}

function render(r: Resultado) {
  if (r.escenario) replay = r.escenario;
  const nuevos = new Set(primeraCarga ? [] : r.incidentes.filter((i) => !incidentes.has(i.id)).map((i) => i.id));
  incidentes = new Map(r.incidentes.map((i) => [i.id, i]));
  // El primer resultado trae el nombre del lugar; las actualizaciones piden por coordenadas.
  if (r.foco) foco = { ...r.foco, nombre: foco?.nombre ?? r.foco.nombre };
  const actualizado = `actualizado ${hora.format(new Date(r.generado_en))}`;
  if (replay) {
    $("titulo-texto").textContent = `Replay · ${replay.nombre}`;
    const cruce = replay.cruce
      ? ` · cruce a ${capital(replay.cruce.comuna)} previsto ~${replay.cruce.hora_estimada}`
      : "";
    $("subtitulo").textContent = `${replay.hora} · ${replay.eventos.length} de ${replay.horas.length} eventos${cruce}`;
  } else if (foco) {
    $("titulo-texto").textContent = `Cerca de ${foco.nombre}${foco.comuna ? ` · ${capital(foco.comuna)}` : ""}`;
    $("subtitulo").textContent =
      `${r.foco?.cercanos ?? 0} reportes a menos de ${foco.radio_m} m en los últimos ${r.ventana_minutos} min · ${actualizado}`;
  } else {
    $("subtitulo").textContent = `${r.total} reportes en los últimos ${r.ventana_minutos} min · ${actualizado}`;
  }
  for (const g of ["alta", "media", "baja"] as const) $(`n-${g}`).textContent = String(r.por_gravedad[g]);
  $("fuente").textContent = `Fuente: ${r.fuente.nombre}. ${r.fuente.nota}`;
  if (!mapa) crearMapa();
  sincronizarMarcadores(r.incidentes);
  if (replay) {
    dibujarReplay();
    dibujarFeedReplay(replay);
    dibujarControlesReplay(replay);
  } else {
    dibujarFeed(r.incidentes, nuevos);
  }
  primeraCarga = false;
}

// ---------- en vivo ----------

async function actualizar() {
  if (document.hidden) return; // no gastar llamadas si el panel no se ve
  try {
    const r = await app.callServerTool({
      name: "mostrar_incidentes",
      arguments: { minutos, ...(foco ? { lugar: `${foco.lng},${foco.lat}` } : {}) },
    });
    if (!r.isError && r.structuredContent) render(r.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("incidentes:", error);
  }
}

function aplicarContexto(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.theme && ctx.theme !== tema) {
    tema = ctx.theme;
    mapa?.setConfigProperty("basemap", "lightPreset", presetDeLuz());
  }
}

app.addEventListener("toolinput", (params) => {
  const m = (params.arguments as { minutos?: number } | undefined)?.minutos;
  if (typeof m === "number") minutos = m;
});
app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    const texto = resultado.content?.find((c) => c.type === "text");
    $("subtitulo").textContent = texto && "text" in texto ? String(texto.text) : "No hay datos para mostrar.";
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("incidentes:", error);
    $("subtitulo").textContent = "No se pudo dibujar el mapa.";
  }
  // El replay avanza con el botón; solo el modo en vivo se actualiza solo.
  if (!replay) temporizador ??= setInterval(() => void actualizar(), CADA_MS);
});
$("avanzar").addEventListener("click", () => void avanzar());
app.addEventListener("hostcontextchanged", (ctx) => aplicarContexto(ctx));

// Antes de conectar: decide si Mapbox puede usar workers en este host (ver lib/mapbox.ts).
await prepararMapbox();
await app.connect();
aplicarContexto(app.getHostContext());
