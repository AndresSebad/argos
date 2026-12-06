// Tarjeta "durante" con incidentes en vivo. Dos preguntas:
// - ciudad (`ver_ciudad`): ¿cómo está la ciudad ahora? Gran Santiago, comunas en alerta y los 3
//   incidentes abiertos más graves (llamadas reales más incidentes SIMULADOS, src/simulado.ts).
// - lugar (`mostrar_incidentes` con `lugar`): ¿qué pasa cerca de X? Radio del lugar (500 m o el
//   del barrio), lo más grave cerca y las cifras de Carabineros de la comuna. Solo llamadas reales.
// Se actualiza sola cada pocos segundos llamando a la misma tool. Un clic en una línea le
// pregunta al agente (sendMessage); no hay listas ni cajones sobre el mapa.
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, FUENTE_MAPA, capaEdificios, configBase } from "./lib/estilo";
import {
  $,
  aplicarFuentes,
  capital,
  crearApp,
  esHecho,
  esLlamada,
  type Gravedad,
  hace,
  ESTADOS,
  GRAVEDADES,
  horaCorta,
  type Incidente,
  leyendaGravedad,
  linea,
  preguntar,
  seguirTamano,
  Marcadores,
  NOMBRE_GRAVEDAD,
  textoDeError,
  token,
} from "./lib/tarjeta";
import "mapbox-gl/dist/mapbox-gl.css";
import geo from "./geo/comunas.json";

const limites = geo as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: number; nombre: string }>;

interface Foco {
  nombre: string;
  lng: number;
  lat: number;
  comuna: string | null;
  radio_m: number;
  cercanos: number;
}
interface Alerta {
  comuna: string;
  abiertos: number;
  por_gravedad: Record<Gravedad, number>;
}
interface CifrasReales {
  fuente: { nombre: string };
  periodo: { texto: string; semana?: number; anno?: number };
  comuna: string | null;
  casos: number | null;
  variacion_pct: number | null;
}
interface Resultado {
  modo?: "ciudad" | "lugar";
  generado_en: string;
  ventana_minutos: number;
  por_gravedad: Record<Gravedad, number>;
  mas_graves?: Incidente[];
  alertas?: Alerta[];
  foco?: Foco;
  cifras_reales?: CifrasReales;
  incidentes: Incidente[];
  llamadas?: Incidente[];
  /** Prensa y redes con punto propio (solo mostrar_incidentes). */
  hechos_en_mapa?: Incidente[];
  fuente: { nombre: string; nota: string };
}

const CADA_MS = 10_000;
const diaCorto = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short" });
const app: App = crearApp("argos-incidentes");

let mapa: mapboxgl.Map | undefined;
let marcadores: Marcadores | undefined;
let estiloListo = false;
let minutos = 60;
let soloLlamadas = false;
let foco: Foco | undefined;
let cifras: CifrasReales | undefined;
let alertas: Alerta[] = [];
let temporizador: ReturnType<typeof setInterval> | undefined;

const sinTildes = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// ---------- mapa ----------

/** Sin título: los errores van en una línea propia bajo el mapa. */
function avisar(texto: string) {
  const a = $("aviso");
  a.textContent = texto;
  a.hidden = false;
}

/**
 * Encuadra el círculo del lugar con el mapa inclinado: lo más cerca posible sin cortarlo.
 * Inclinado, la mitad cercana se ve más grande que la lejana, así que no sirve una
 * fórmula: se proyectan los puntos del círculo a la pantalla y se corrige zoom y centro hasta que
 * calza (arriba deja espacio para la hora). Usa el tamaño real del panel, así que también cabe en móvil.
 */
function encuadrarFoco(m: mapboxgl.Map, f: Foco) {
  const anillo = circulo(f).geometry.coordinates[0] as [number, number][];
  const el = m.getContainer();
  // Sin tamaño todavía (pestaña oculta, iframe sin medir): no hay nada que encuadrar.
  if (el.clientWidth < 100 || el.clientHeight < 100) return;
  // Abajo, el pie flota sobre el mapa: el círculo va encima de él.
  const pie = document.getElementById("pie");
  const tapado = pie && !pie.hidden ? pie.offsetHeight + 12 : 0;
  const caja = { x0: 12, y0: 24, x1: el.clientWidth - 12, y1: el.clientHeight - 12 - tapado };
  const medir = () => {
    const pts = anillo.map((p) => m.project(p));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  };
  for (let i = 0; i < 8; i++) {
    // Primero el zoom según cuánto sobra o falta; después centrar, que con el mapa inclinado
    // cambia el tamaño aparente (por eso se repite).
    let b = medir();
    const escala = Math.min((caja.x1 - caja.x0) / (b.x1 - b.x0), (caja.y1 - caja.y0) / (b.y1 - b.y0));
    m.setZoom(Math.min(16.5, m.getZoom() + Math.log2(escala)));
    b = medir();
    m.panBy([(b.x0 + b.x1) / 2 - (caja.x0 + caja.x1) / 2, (b.y0 + b.y1) / 2 - (caja.y0 + caja.y1) / 2], { duration: 0 });
    if (Math.abs(escala - 1) < 0.01) break;
  }
}

function crearMapa() {
  if (!token.startsWith("pk.")) {
    avisar("Falta el token de Mapbox (MAPBOX_TOKEN en el servidor).");
    return;
  }
  mapboxgl.accessToken = token;
  mapa = new mapboxgl.Map({
    container: "mapa",
    localFontFamily: FUENTE_MAPA,
    style: ESTILO_MAPBOX,
    config: configBase(foco ? { show3dBuildings: false } : { show3dObjects: false }),
    center: (foco ? [foco.lng, foco.lat] : [-70.645, -33.46]) as [number, number],
    // Cerca de un lugar: el círculo entero, de lado, para ver los edificios en 3D.
    zoom: foco ? 15 : 10.6,
    pitch: foco ? 55 : 0,
    bearing: foco ? -18 : 0,
    attributionControl: false,
    // En el lugar el pie tapa la parte de abajo: el logo de Mapbox va arriba a la derecha.
    logoPosition: foco ? "top-right" : "bottom-left",
    cooperativeGestures: true, // dentro del chat, la rueda no debe secuestrar el scroll
  });
  seguirTamano(mapa);
  if (foco) {
    // De nuevo al cargar: el contenedor puede cambiar de tamaño entre la creación y la carga.
    encuadrarFoco(mapa, foco);
    // Y otra vez si el panel cambia de tamaño o termina de cargar, mientras la persona no haya
    // movido el mapa: el contenedor puede no tener su tamaño final al crearlo.
    let tocado = false;
    const reencuadrar = () => !tocado && mapa && foco && encuadrarFoco(mapa, foco);
    mapa.on("movestart", (ev) => {
      if ((ev as { originalEvent?: unknown }).originalEvent) tocado = true;
    });
    mapa.once("load", reencuadrar);
    mapa.on("resize", reencuadrar);
  }
  if (import.meta.env.DEV) (window as unknown as { mapa?: mapboxgl.Map }).mapa = mapa; // para depurar en la vitrina
  // Botón "volver al norte": la flecha sigue al norte mientras el mapa gira; al tocarlo, gira el
  // mapa al norte sin cambiar la inclinación.
  const flecha = document.querySelector<SVGElement>("#norte svg");
  const orientar = () => flecha && (flecha.style.transform = `rotate(${-45 - (mapa?.getBearing() ?? 0)}deg)`);
  orientar();
  mapa.on("rotate", orientar);
  $("norte").onclick = () => mapa?.easeTo({ bearing: 0, duration: 600 });
  marcadores = new Marcadores(mapa);
  // Sin botón de atribución en el lugar (decisión de diseño). Mapbox y OpenStreetMap la exigen:
  // volver a ponerla antes de mostrar el mapa en público.
  if (!foco) mapa.addControl(new mapboxgl.AttributionControl({ compact: true }));
  mapa.on("error", (ev) => console.error("mapbox:", ev.error?.message ?? ev));
  mapa.on("style.load", () => {
    estiloListo = true;
    dibujarFoco();
    dibujarAlertas();
  });
}

/** Polígono de un círculo de `radio` metros (el "cerca" del lugar). */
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
  if (!mapa || !foco || !estiloListo) return;
  capaEdificios(mapa);
  if (!mapa.getSource("foco")) {
    mapa.addSource("foco", { type: "geojson", data: circulo(foco) });
    mapa.addLayer({ id: "foco-area", type: "fill", slot: "middle", source: "foco", paint: { "fill-emissive-strength": 1, "fill-color": "#4c90f0", "fill-opacity": 0.08 } });
    mapa.addLayer({
      id: "foco-borde",
      type: "line",
      slot: "middle",
      source: "foco",
      paint: { "line-emissive-strength": 1, "line-color": "#4c90f0", "line-width": 1.5, "line-dasharray": [2, 2] },
    });
  }
  if (!pin) {
    const el = document.createElement("div");
    el.className = "pin-lugar";
    el.setAttribute("aria-label", foco.nombre);
    pin = new mapboxgl.Marker({ element: el }).setLngLat([foco.lng, foco.lat]).addTo(mapa);
  }
}

/** Comunas en alerta: borde rojo y un relleno tenue. */
function dibujarAlertas() {
  if (!mapa || foco || !estiloListo) return;
  const nombres = new Set(alertas.map((a) => sinTildes(a.comuna)));
  const data: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: limites.features.filter((f) => nombres.has(sinTildes(f.properties.nombre))),
  };
  const fuente = mapa.getSource("alertas") as mapboxgl.GeoJSONSource | undefined;
  if (fuente) return fuente.setData(data);
  mapa.addSource("alertas", { type: "geojson", data });
  mapa.addLayer({ id: "alertas-area", type: "fill", slot: "middle", source: "alertas", paint: { "fill-emissive-strength": 1, "fill-color": "#e76a6e", "fill-opacity": 0.1 } });
  mapa.addLayer({ id: "alertas-borde", type: "line", slot: "middle", source: "alertas", paint: { "line-emissive-strength": 1, "line-color": "#e76a6e", "line-width": 1.5, "line-opacity": 0.8 } });
}

// ---------- textos ----------

const variacion = (v: number | null) => (v == null ? "" : ` (${v > 0 ? "+" : ""}${v.toLocaleString("es-CL")} % vs. año anterior)`);

function lineasCiudad(r: Resultado) {
  const ol = $("lineas");
  ol.replaceChildren();
  if (alertas.length) {
    const texto = alertas.map((a) => `${a.comuna} ${a.abiertos}`).join(" · ");
    ol.append(
      linea(
        app,
        { principal: `Alerta: ${texto}`, resto: "abiertos", clase: "alerta" },
        `¿Qué está pasando en ${alertas[0].comuna} ahora?`,
      ),
    );
  }
  const graves = r.mas_graves ?? [];
  if (!graves.length) {
    const li = document.createElement("li");
    li.className = "fuente";
    li.textContent = `Sin incidentes abiertos en los últimos ${r.ventana_minutos} min.`;
    ol.append(li);
  }
  const ahora = Date.parse(r.generado_en);
  for (const i of graves) {
    ol.append(
      linea(
        app,
        {
          punto: i.gravedad,
          principal: esLlamada(i) ? `📞 ${i.tipo}` : i.tipo,
          resto: esLlamada(i) ? `${i.comuna} · llamada real` : i.comuna,
          cuando: hace(i.reportado_en, ahora),
          clase: esLlamada(i) ? "llamada" : undefined,
        },
        `¿Qué más pasa cerca del ${i.tipo.toLowerCase()} en ${i.comuna}? (${i.lng.toFixed(5)},${i.lat.toFixed(5)})`,
      ),
    );
  }
}

/** Pie del lugar (flota sobre el mapa): ícono y título; abre la lista de la zona (el círculo). */
function pieLugar(r: Resultado) {
  const f = foco!;
  // Sin resumen: cuántos hay y el más grave lo dice el agente en el chat (ver instrucciones del servidor).
  $("pie-titulo").textContent = `Incidentes en ${f.nombre}`;
  listaLugar(r, f);
}

// La lista de la zona empieza cerrada; el chevrón o el resumen la abren y cierran. El estado se
// mantiene en las actualizaciones.
let listaAbierta = false;
function alternarLista() {
  const ol = $("pie-lista");
  if (!ol.children.length) return;
  listaAbierta = !listaAbierta;
  ol.hidden = !listaAbierta;
  $("tarjeta").classList.toggle("lista-abierta", listaAbierta);
  $("pie-abrir").setAttribute("aria-expanded", String(listaAbierta));
  $("pie-abrir").title = listaAbierta ? "Ocultar los incidentes" : "Ver los incidentes de la zona";
}
$("pie-abrir").addEventListener("click", alternarLista);

/** Todos los incidentes dentro del círculo, del más grave al más leve y, a igual gravedad, el más reciente primero. */
function listaLugar(r: Resultado, f: Foco) {
  const ol = $("pie-lista");
  const scroll = ol.scrollTop; // se actualiza cada pocos segundos: no saltar al inicio
  // Llamadas primero, después lo publicado en prensa; dentro de cada una, por gravedad y hora.
  const enZona = [...r.incidentes, ...(r.hechos_en_mapa ?? [])]
    .filter((i) => (i.distancia_m ?? Infinity) <= f.radio_m)
    .sort((a, b) => Number(esLlamada(b)) - Number(esLlamada(a)) || GRAVEDADES.indexOf(a.gravedad) - GRAVEDADES.indexOf(b.gravedad) || Date.parse(b.reportado_en) - Date.parse(a.reportado_en));
  ol.replaceChildren(
    ...enZona.map((i) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = `fila-incidente${i.estado === "cerrado" ? " cerrado" : ""}`;
      const pregunta = esHecho(i)
        ? `¿Qué se sabe de "${i.titulo ?? i.tipo}" (${i.comuna})?`
        : `¿Qué más se sabe del ${i.tipo.toLowerCase()} a ${Math.round(i.distancia_m ?? 0)} m de ${f.nombre}? (${i.lng.toFixed(5)},${i.lat.toFixed(5)})`;
      b.title = `Preguntar: ${pregunta}`;
      b.addEventListener("click", () => void preguntar(app, pregunta));
      const punto = document.createElement("span");
      punto.className = `punto ${i.gravedad}`;
      const tipo = document.createElement("span");
      tipo.className = "tipo";
      tipo.textContent = esLlamada(i) ? `📞 ${i.tipo}` : esHecho(i) ? `📰 ${i.tipo}` : i.tipo;
      const detalle = document.createElement("span");
      detalle.className = "detalle";
      detalle.textContent = `a ${Math.round(i.distancia_m ?? 0)} m · ${esHecho(i) ? "en prensa, sin verificar" : ESTADOS[i.estado]}`;
      const cuando = document.createElement("time");
      cuando.className = "cuando";
      cuando.dateTime = i.reportado_en;
      // Lo de prensa puede ser de días atrás: fecha y no solo hora.
      cuando.textContent = (esHecho(i) ? diaCorto : horaCorta).format(new Date(i.reportado_en));
      b.append(punto, tipo, detalle, cuando);
      li.append(b);
      return li;
    }),
  );
  ol.hidden = !listaAbierta || enZona.length === 0;
  $("tarjeta").classList.toggle("lista-vacia", enZona.length === 0);
  ol.scrollTop = scroll;
}

function render(r: Resultado) {
  // El primer resultado trae el nombre del lugar; las actualizaciones piden por coordenadas.
  if (r.foco) foco = { ...r.foco, nombre: foco?.nombre ?? r.foco.nombre };
  if (r.cifras_reales) cifras = r.cifras_reales;
  alertas = r.alertas ?? [];
  $("hora").textContent = horaCorta.format(new Date(r.generado_en));
  // Lugar: sin leyenda ni líneas; la hora arriba a la izquierda y el pie con título y resumen.
  $("tarjeta").classList.toggle("modo-lugar", foco != null);
  $("pie").hidden = foco == null;
  $("leyenda").hidden = foco != null;
  $("lineas").hidden = foco != null;
  if (foco) {
    $("mapa").setAttribute("aria-label", `Incidentes cerca de ${foco.nombre}`);
  } else {
    $("mapa").setAttribute("aria-label", "Incidentes abiertos en la ciudad");
    leyendaGravedad($("leyenda"), r.por_gravedad);
  }
  if (foco) pieLugar(r); // antes de crear el mapa: el encuadre mide el pie
  if (!mapa) crearMapa();
  marcadores?.sincronizar([...r.incidentes, ...(r.hechos_en_mapa ?? [])]);
  if (!foco) {
    dibujarAlertas();
    lineasCiudad(r);
  }
}

// ---------- en vivo ----------

async function actualizar() {
  if (document.hidden) return; // no gastar llamadas si la tarjeta no se ve
  try {
    const r = foco
      ? await app.callServerTool({ name: "mostrar_incidentes", arguments: { minutos, lugar: `${foco.lng},${foco.lat}`, solo_llamadas: soloLlamadas } })
      : await app.callServerTool({ name: "ver_ciudad", arguments: { minutos, solo_llamadas: soloLlamadas } });
    if (!r.isError && r.structuredContent) render(r.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("incidentes:", error);
  }
}

app.addEventListener("toolinput", (params) => {
  const a = params.arguments as { minutos?: number; solo_llamadas?: boolean } | undefined;
  if (typeof a?.minutos === "number") minutos = a.minutos;
  soloLlamadas = a?.solo_llamadas === true;
});
app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    avisar(textoDeError(resultado));
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("incidentes:", error);
    avisar("No se pudo dibujar el mapa.");
  }
  temporizador ??= setInterval(() => void actualizar(), CADA_MS);
});
app.addEventListener("hostcontextchanged", aplicarFuentes);

// Antes de conectar: decide si Mapbox puede usar workers en este host (ver lib/mapbox.ts).
await prepararMapbox();
await app.connect();
aplicarFuentes(app.getHostContext());
