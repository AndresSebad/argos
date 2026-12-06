// Tarjeta "durante" con incidentes en vivo (hoy SIMULADOS, ver src/simulado.ts). Dos preguntas:
// - ciudad (`ver_ciudad`): ¿cómo está la ciudad ahora? Gran Santiago, comunas en alerta y los 3
//   incidentes abiertos más graves.
// - lugar (`mostrar_incidentes` con `lugar`): ¿qué pasa cerca de X? Radio de 500 m, lo más grave
//   cerca y las cifras reales de Ley STOP de la comuna.
// Se actualiza sola cada pocos segundos llamando a la misma tool. Un clic en una línea le
// pregunta al agente (sendMessage); no hay listas ni cajones sobre el mapa.
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, configBase } from "./lib/estilo";
import {
  $,
  aplicarFuentes,
  capital,
  crearApp,
  type Gravedad,
  hace,
  horaCorta,
  type Incidente,
  leyendaGravedad,
  linea,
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
  fuente: { nombre: string; nota: string };
}

const CADA_MS = 10_000;
const app: App = crearApp("leystop-incidentes");

let mapa: mapboxgl.Map | undefined;
let marcadores: Marcadores | undefined;
let estiloListo = false;
let minutos = 60;
let foco: Foco | undefined;
let cifras: CifrasReales | undefined;
let alertas: Alerta[] = [];
let temporizador: ReturnType<typeof setInterval> | undefined;

const sinTildes = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// ---------- mapa ----------

function crearMapa() {
  if (!token.startsWith("pk.")) {
    $("titulo").textContent = "Falta el token de Mapbox (MAPBOX_TOKEN en el servidor).";
    return;
  }
  mapboxgl.accessToken = token;
  mapa = new mapboxgl.Map({
    container: "mapa",
    style: ESTILO_MAPBOX,
    config: configBase(foco ? {} : { show3dObjects: false }),
    center: (foco ? [foco.lng, foco.lat] : [-70.645, -33.46]) as [number, number],
    zoom: foco ? 15 : 10.6,
    pitch: foco ? 55 : 0,
    bearing: foco ? -18 : 0,
    attributionControl: false,
    cooperativeGestures: true, // dentro del chat, la rueda no debe secuestrar el scroll
  });
  marcadores = new Marcadores(mapa);
  mapa.addControl(new mapboxgl.AttributionControl({ compact: true }));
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
  pin ??= new mapboxgl.Marker({ color: "#f6f7f9", scale: 0.75 }).setLngLat([foco.lng, foco.lat]).addTo(mapa);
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
        { punto: i.gravedad, principal: i.tipo, resto: i.comuna, cuando: hace(i.reportado_en, ahora) },
        `¿Qué más pasa cerca del ${i.tipo.toLowerCase()} en ${i.comuna}? (${i.lng.toFixed(5)},${i.lat.toFixed(5)})`,
      ),
    );
  }
}

function lineasLugar(r: Resultado) {
  const ol = $("lineas");
  ol.replaceChildren();
  const ahora = Date.parse(r.generado_en);
  const grave = r.mas_graves?.[0];
  const n = r.foco?.cercanos ?? 0;
  ol.append(
    linea(
      app,
      grave
        ? { punto: grave.gravedad, principal: `${n} a menos de ${foco!.radio_m} m`, resto: `· más grave: ${grave.tipo.toLowerCase()}`, cuando: hace(grave.reportado_en, ahora) }
        : { principal: `Sin reportes a menos de ${foco!.radio_m} m`, resto: `en los últimos ${r.ventana_minutos} min` },
      `¿Cómo está toda la ciudad ahora?`,
    ),
  );
  if (cifras?.comuna && cifras.casos != null) {
    const comuna = capital(cifras.comuna);
    ol.append(
      linea(
        app,
        { principal: `${comuna}: ${cifras.casos.toLocaleString("es-CL")} casos`, resto: `${variacion(cifras.variacion_pct)} · Ley STOP, ${cifras.periodo.texto}` },
        `¿Qué delitos explican los casos de ${comuna} según Ley STOP?`,
      ),
    );
  }
  const f = document.createElement("li");
  f.className = "fuente";
  f.textContent = "Los incidentes del mapa son simulados; las cifras de Ley STOP son reales y de toda la comuna.";
  ol.append(f);
}

function render(r: Resultado) {
  // El primer resultado trae el nombre del lugar; las actualizaciones piden por coordenadas.
  if (r.foco) foco = { ...r.foco, nombre: foco?.nombre ?? r.foco.nombre };
  if (r.cifras_reales) cifras = r.cifras_reales;
  alertas = r.alertas ?? [];
  $("hora").textContent = horaCorta.format(new Date(r.generado_en));
  if (foco) {
    $("titulo").textContent = `¿Qué pasa cerca de ${foco.nombre}?`;
    const cerca = r.incidentes.filter((i) => (i.distancia_m ?? Infinity) <= foco!.radio_m && i.estado !== "cerrado");
    leyendaGravedad($("leyenda"), contar(cerca));
  } else {
    $("titulo").textContent = "¿Cómo está la ciudad ahora?";
    leyendaGravedad($("leyenda"), r.por_gravedad);
  }
  if (!mapa) crearMapa();
  marcadores?.sincronizar(r.incidentes);
  if (foco) lineasLugar(r);
  else {
    dibujarAlertas();
    lineasCiudad(r);
  }
}

function contar(lista: Incidente[]): Record<Gravedad, number> {
  const n = Object.fromEntries(Object.keys(NOMBRE_GRAVEDAD).map((g) => [g, 0])) as Record<Gravedad, number>;
  for (const i of lista) n[i.gravedad]++;
  return n;
}

// ---------- en vivo ----------

async function actualizar() {
  if (document.hidden) return; // no gastar llamadas si la tarjeta no se ve
  try {
    const r = foco
      ? await app.callServerTool({ name: "mostrar_incidentes", arguments: { minutos, lugar: `${foco.lng},${foco.lat}` } })
      : await app.callServerTool({ name: "ver_ciudad", arguments: { minutos } });
    if (!r.isError && r.structuredContent) render(r.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("incidentes:", error);
  }
}

app.addEventListener("toolinput", (params) => {
  const m = (params.arguments as { minutos?: number } | undefined)?.minutos;
  if (typeof m === "number") minutos = m;
});
app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    $("titulo").textContent = textoDeError(resultado);
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("incidentes:", error);
    $("titulo").textContent = "No se pudo dibujar el mapa.";
  }
  temporizador ??= setInterval(() => void actualizar(), CADA_MS);
});
app.addEventListener("hostcontextchanged", aplicarFuentes);

// Antes de conectar: decide si Mapbox puede usar workers en este host (ver lib/mapbox.ts).
await prepararMapbox();
await app.connect();
aplicarFuentes(app.getHostContext());
