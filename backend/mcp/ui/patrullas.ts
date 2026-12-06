// Tarjeta "patrullas" (`patrullas`, mundo vivo SIMULADO de src/patrullas.ts): responde "¿dónde
// están las patrullas?". Mapa con las comunas de D23 y un marcador por unidad, coloreado por
// central y rotado por estado (en ronda vs. en misión). Se actualiza sola llamando a la misma
// tool cada pocos segundos. Un clic en una línea le pregunta al agente.
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, configBase } from "./lib/estilo";
import { $, aplicarFuentes, capital, crearApp, linea, textoDeError, token, seguirTamano } from "./lib/tarjeta";
import { dibujarSalidas, prepararInterruptorSalidas } from "./lib/interruptor-salidas";
import "mapbox-gl/dist/mapbox-gl.css";
import geo from "./geo/comunas.json";

const limites = geo as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: number; nombre: string }>;

interface Patrulla {
  id: string;
  central: string;
  central_nombre: string;
  comuna: string | null;
  lat: number;
  lon: number;
  estado: string;
  estado_texto: string;
  actualizada_en: string;
  simulado: boolean;
}
interface Resultado {
  actualizado_en: string;
  total: number;
  unidades: Patrulla[];
  con_mision: number;
  en_ronda: number;
  simulado: { simulado: boolean; simulados: number; total: number; texto: string };
  fuente: { nombre: string };
}

// Colores de las centrales en la sala común.
const COLOR_CENTRAL: Record<string, string> = {
  "municipal-13114": "#3fc7bc", // Las Condes
  "municipal-13132": "#a08cf6", // Vitacura
  "municipal-13115": "#4c90f0", // Lo Barnechea
  "municipal-13123": "#ec9a3c", // Providencia
  carabineros: "#32a467",
};
const NOMBRE_CENTRAL: Record<string, string> = {
  "municipal-13114": "Las Condes",
  "municipal-13132": "Vitacura",
  "municipal-13115": "Lo Barnechea",
  "municipal-13123": "Providencia",
  carabineros: "Carabineros",
};
const COMUNAS_D23 = new Set([13114, 13132, 13115, 13123]);

const CADA_MS = 2_500;
const app: App = crearApp("argos-patrullas");

let mapa: mapboxgl.Map | undefined;
let estiloListo = false;
let resultado: Resultado | undefined;
let centralFiltro: string | undefined;
const marcadores = new Map<string, mapboxgl.Marker>();
let temporizador: ReturnType<typeof setInterval> | undefined;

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
    config: configBase({ show3dObjects: false }),
    center: [-70.585, -33.395] as [number, number],
    zoom: 11.5,
    pitch: 0,
    bearing: 0,
    attributionControl: false,
    cooperativeGestures: true, // dentro del chat, la rueda no debe secuestrar el scroll
  });
  seguirTamano(mapa);
  mapa.addControl(new mapboxgl.AttributionControl({ compact: true }));
  mapa.on("error", (ev) => console.error("mapbox:", ev.error?.message ?? ev));
  mapa.on("style.load", () => {
    estiloListo = true;
    dibujarComunas();
    // Salidas candidatas (#17): apagadas hasta que el operador use el interruptor.
    if (mapa) dibujarSalidas(mapa);
    dibujarMarcadores();
  });
}

/** Las comunas de D23, con borde tenue. */
function dibujarComunas() {
  if (!mapa || !estiloListo) return;
  if (mapa.getSource("d23")) return;
  mapa.addSource("d23", {
    type: "geojson",
    data: { type: "FeatureCollection", features: limites.features.filter((f) => COMUNAS_D23.has(f.properties.id)) },
  });
  mapa.addLayer({
    id: "d23-borde",
    type: "line",
    slot: "middle",
    source: "d23",
    paint: { "line-emissive-strength": 1, "line-color": "#3a414b", "line-width": 1.5, "line-opacity": 0.7 },
  });
}

function popupPatrulla(p: Patrulla): mapboxgl.Popup {
  const cont = document.createElement("div");
  const t = document.createElement("strong");
  t.textContent = `${p.id} · ${NOMBRE_CENTRAL[p.central] ?? p.central_nombre}`;
  const d = document.createElement("div");
  d.textContent = `${capital(p.estado_texto)} · ${p.comuna ? `comuna ${p.comuna}` : "sin límite comunal"}`;
  cont.append(t, d);
  return new mapboxgl.Popup({ offset: 12, closeButton: false, maxWidth: "240px" }).setDOMContent(cont);
}

function dibujarMarcadores() {
  if (!mapa || !estiloListo || !resultado) return;
  const vigentes = new Set(resultado.unidades.map((u) => u.id));
  for (const [id, m] of marcadores) {
    if (!vigentes.has(id)) {
      m.remove();
      marcadores.delete(id);
    }
  }
  for (const u of resultado.unidades) {
    const existente = marcadores.get(u.id);
    if (existente) {
      existente.setLngLat([u.lon, u.lat]);
      const el = existente.getElement();
      el.classList.toggle("mision", u.estado === "en_ruta" || u.estado === "ocupada");
      el.classList.toggle("ronda", u.estado === "disponible");
      continue;
    }
    const el = document.createElement("div");
    el.className = "patrulla";
    el.style.setProperty("--central", COLOR_CENTRAL[u.central] ?? "#738091");
    el.textContent = u.id;
    const marker = new mapboxgl.Marker({ element: el }).setLngLat([u.lon, u.lat]).setPopup(popupPatrulla(u)).addTo(mapa);
    marcadores.set(u.id, marker);
  }
}

// ---------- textos ----------

function lineas(r: Resultado) {
  const ol = $("lineas");
  ol.replaceChildren();
  const mision = r.unidades.filter((u) => u.estado === "en_ruta" || u.estado === "ocupada");
  if (mision.length) {
    ol.append(
      linea(
        app,
        { principal: `${mision.length} con misión`, resto: mision.map((u) => `${u.id} (${u.estado_texto})`).join(" · ") },
        "¿Qué está haciendo cada patrulla con misión?",
      ),
    );
  }
  ol.append(
    linea(
      app,
      { principal: `${r.en_ronda} en ronda`, resto: `${r.total} unidades · ${r.simulado.total} simuladas` },
      "¿Dónde están las patrullas ahora?",
    ),
  );
  const fuente = document.createElement("li");
  fuente.className = "fuente";
  fuente.textContent = `${r.fuente.nombre} · ${r.simulado.texto}`;
  ol.append(fuente);
}

function render(r: Resultado) {
  resultado = r;
  $("hora").textContent = new Date(r.actualizado_en).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  $("titulo").textContent = centralFiltro ? `¿Dónde están las patrullas de ${capital(centralFiltro)}?` : "¿Dónde están las patrullas?";
  if (!mapa) crearMapa();
  dibujarMarcadores();
  lineas(r);
}

async function actualizar() {
  if (document.hidden) return; // no gastar llamadas si la tarjeta no se ve
  try {
    const r = await app.callServerTool({ name: "patrullas", arguments: centralFiltro ? { central: centralFiltro } : {} });
    if (!r.isError && r.structuredContent) render(r.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("patrullas:", error);
  }
}

app.addEventListener("toolinput", (params) => {
  const args = params.arguments as { central?: string } | undefined;
  centralFiltro = args?.central;
});
app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    $("titulo").textContent = textoDeError(resultado);
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("patrullas:", error);
    $("titulo").textContent = "No se pudo dibujar el mapa.";
  }
  temporizador ??= setInterval(() => void actualizar(), CADA_MS);
});
app.addEventListener("hostcontextchanged", aplicarFuentes);

prepararInterruptorSalidas();
await prepararMapbox();
await app.connect();
aplicarFuentes(app.getHostContext());
