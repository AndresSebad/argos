// Tarjeta "durante" del caso en curso (`replay_incidente`, escenario SIMULADO de src/escenario.ts):
// responde "¿cómo va el caso?". Mapa con las comunas del caso, la ruta recorrida (continua) y la
// prevista (punteada), los avistamientos, el auto y las unidades coloreadas por fuerza. Debajo,
// una línea con lo último que llegó, otra con el cruce y las unidades, y las horas del caso: un
// clic le pide al agente esa hora (vuelve a llamar replay_incidente) o una propuesta de respuesta.
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, FUENTE_MAPA, configBase } from "./lib/estilo";
import { $, aplicarFuentes, capital, chip, crearApp, linea, textoDeError, token, seguirTamano } from "./lib/tarjeta";
import { dibujarSalidas, prepararInterruptorSalidas } from "./lib/interruptor-salidas";
import "mapbox-gl/dist/mapbox-gl.css";
import geo from "./geo/comunas.json";

const limites = geo as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: number; nombre: string }>;

type Fuerza = "sc-las-condes" | "sc-vitacura" | "carabineros";
interface Unidad {
  id: string;
  fuerza: Fuerza;
  fuerza_nombre: string;
  tipo: string;
  estado: "disponible" | "ocupada";
  jurisdiccion: string;
  lng: number;
  lat: number;
}
interface Evento {
  hora: string;
  tipo: "llamada" | "red_social" | "posicion";
  fuente: string;
  texto: string;
  lugar?: string;
}
interface Escenario {
  id: string;
  nombre: string;
  hora: string;
  siguiente: string | null;
  horas: string[];
  eventos: Evento[];
  posicion: { lugar: string; comuna: string; lng: number; lat: number; hora: string } | null;
  ruta: { corredor: string; recorrida: [number, number][]; prevista: [number, number][]; puntos: { lugar: string; lng: number; lat: number }[] };
  cruce: { lugar: string; comuna: string; hora_estimada?: string } | null;
  comunas: number[];
  unidades: Unidad[];
}
interface Resultado {
  escenario: Escenario;
  fuente: { nombre: string; nota: string };
}

// Colores de las centrales en la sala común (--nu, --pr, --ca).
const COLOR_FUERZA: Record<Fuerza, string> = {
  "sc-las-condes": "#3fc7bc",
  "sc-vitacura": "#a08cf6",
  carabineros: "#32a467",
};
const COMUNA_DE: Record<Fuerza, string> = { "sc-las-condes": "Las Condes", "sc-vitacura": "Vitacura", carabineros: "Carabineros" };
const TIPO_EVENTO: Record<Evento["tipo"], string> = { llamada: "Llamada", red_social: "Aviso vecinal", posicion: "Cámara" };
const ROJO = "#e76a6e";

const app: App = crearApp("argos-caso");
let mapa: mapboxgl.Map | undefined;
let estiloListo = false;
let caso: Escenario | undefined;
let auto: mapboxgl.Marker | undefined;
const avistamientos = new Map<string, mapboxgl.Marker>();
let unidadesDibujadas = false;

// ---------- mapa ----------

function limitesRuta(e: Escenario): mapboxgl.LngLatBoundsLike {
  const pts = [...e.ruta.recorrida, ...e.ruta.prevista, ...e.unidades.map((u) => [u.lng, u.lat])];
  const lngs = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}

const linea2 = (coords: [number, number][]): GeoJSON.Feature<GeoJSON.LineString> => ({
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: coords },
});

function crearMapa(e: Escenario) {
  if (!token.startsWith("pk.")) {
    $("titulo").textContent = "Falta el token de Mapbox (MAPBOX_TOKEN en el servidor).";
    return;
  }
  mapboxgl.accessToken = token;
  mapa = new mapboxgl.Map({
    container: "mapa",
    localFontFamily: FUENTE_MAPA,
    style: ESTILO_MAPBOX,
    config: configBase(),
    bounds: limitesRuta(e),
    fitBoundsOptions: { padding: { top: 30, bottom: 50, left: 30, right: 30 } },
    pitch: 45,
    bearing: -18,
    attributionControl: false,
    cooperativeGestures: true,
  });
  seguirTamano(mapa);
  mapa.addControl(new mapboxgl.AttributionControl({ compact: true }));
  mapa.on("error", (ev) => console.error("mapbox:", ev.error?.message ?? ev));
  mapa.on("style.load", () => {
    estiloListo = true;
    dibujarCapas();
  });
}

function dibujarCapas() {
  if (!mapa || !caso || !estiloListo) return;
  if (!mapa.getSource("comunas-caso")) {
    const ids = new Set(caso.comunas);
    mapa.addSource("comunas-caso", {
      type: "geojson",
      data: { type: "FeatureCollection", features: limites.features.filter((f) => ids.has(f.properties.id)) },
    });
    mapa.addLayer({
      id: "comunas-caso-area",
      type: "fill",
      slot: "middle",
      source: "comunas-caso",
      paint: {
        "fill-emissive-strength": 1,
        "fill-color": ["match", ["get", "id"], 13114, COLOR_FUERZA["sc-las-condes"], COLOR_FUERZA["sc-vitacura"]],
        "fill-opacity": 0.08,
      },
    });
    mapa.addLayer({
      id: "comunas-caso-borde",
      type: "line",
      slot: "middle",
      source: "comunas-caso",
      paint: {
        "line-emissive-strength": 1,
        "line-color": ["match", ["get", "id"], 13114, COLOR_FUERZA["sc-las-condes"], COLOR_FUERZA["sc-vitacura"]],
        "line-width": 1.5,
        "line-opacity": 0.6,
      },
    });
    mapa.addSource("ruta-prevista", { type: "geojson", data: linea2(caso.ruta.prevista) });
    mapa.addLayer({
      id: "ruta-prevista",
      type: "line",
      source: "ruta-prevista",
      layout: { "line-cap": "round" },
      paint: { "line-emissive-strength": 1, "line-color": ROJO, "line-width": 2.5, "line-dasharray": [1.5, 1.5], "line-opacity": 0.8 },
    });
    mapa.addSource("ruta-recorrida", { type: "geojson", data: linea2(caso.ruta.recorrida) });
    mapa.addLayer({
      id: "ruta-recorrida",
      type: "line",
      source: "ruta-recorrida",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-emissive-strength": 1, "line-color": ROJO, "line-width": 4 },
    });
    // Salidas candidatas (#17): apagadas hasta que el operador use el interruptor.
    dibujarSalidas(mapa);
  } else {
    (mapa.getSource("ruta-prevista") as mapboxgl.GeoJSONSource).setData(linea2(caso.ruta.prevista));
    (mapa.getSource("ruta-recorrida") as mapboxgl.GeoJSONSource).setData(linea2(caso.ruta.recorrida));
  }
}

function popupTexto(titulo: string, detalle: string): mapboxgl.Popup {
  const cont = document.createElement("div");
  const t = document.createElement("strong");
  t.textContent = titulo;
  const d = document.createElement("div");
  d.textContent = detalle;
  cont.append(t, d);
  return new mapboxgl.Popup({ offset: 12, closeButton: false, maxWidth: "240px" }).setDOMContent(cont);
}

/** Unidades, avistamientos y auto: marcadores HTML, no dependen del estilo. */
function dibujarMarcadores(e: Escenario) {
  if (!mapa) return;
  if (!unidadesDibujadas) {
    for (const u of e.unidades) {
      const el = document.createElement("div");
      el.className = `unidad ${u.estado}`;
      el.style.setProperty("--fuerza", COLOR_FUERZA[u.fuerza]);
      el.textContent = u.id;
      const alcance = u.jurisdiccion === "region" ? "sin límite comunal" : `solo ${capital(u.jurisdiccion)}`;
      new mapboxgl.Marker({ element: el })
        .setLngLat([u.lng, u.lat])
        .setPopup(popupTexto(`${u.id} · ${u.fuerza_nombre} ${u.fuerza === "carabineros" ? "" : COMUNA_DE[u.fuerza]}`, `${capital(u.tipo)} · ${u.estado === "disponible" ? "disponible" : "ocupada"} · ${alcance}`))
        .addTo(mapa);
    }
    unidadesDibujadas = true;
  }
  // Un avistamiento por evento con lugar; el último resaltado.
  const puntos = e.ruta.puntos;
  for (const ev of e.eventos) {
    const p = puntos.find((x) => x.lugar === ev.lugar);
    if (!p) continue;
    let m = avistamientos.get(ev.hora);
    if (!m) {
      const el = document.createElement("div");
      el.className = "avistamiento";
      el.textContent = ev.hora;
      m = new mapboxgl.Marker({ element: el, anchor: "bottom", offset: [0, -10] })
        .setLngLat([p.lng, p.lat])
        .setPopup(popupTexto(`${ev.hora} · ${TIPO_EVENTO[ev.tipo]}`, `“${ev.texto}”`))
        .addTo(mapa);
      avistamientos.set(ev.hora, m);
    }
    m.getElement().classList.toggle("ultimo", ev.hora === e.hora);
  }
  for (const [h, m] of avistamientos) if (!e.eventos.some((ev) => ev.hora === h)) (m.remove(), avistamientos.delete(h));
  if (e.posicion) {
    if (!auto) {
      const el = document.createElement("div");
      el.className = "auto";
      el.setAttribute("aria-label", "Vehículo en huida");
      auto = new mapboxgl.Marker({ element: el }).setLngLat([e.posicion.lng, e.posicion.lat]).addTo(mapa);
    } else auto.setLngLat([e.posicion.lng, e.posicion.lat]);
  }
}

// ---------- textos ----------

function lineas(e: Escenario) {
  const ol = $("lineas");
  ol.replaceChildren();
  const ultimo = e.eventos[e.eventos.length - 1];
  if (ultimo) {
    ol.append(
      linea(
        app,
        { punto: "critica", principal: `${TIPO_EVENTO[ultimo.tipo]}: ${ultimo.lugar ?? "sin lugar"}`, resto: `“${ultimo.texto}”`, cuando: ultimo.hora },
        "Propón una respuesta para el caso con lo último que llegó.",
      ),
    );
  }
  const disponibles = (f: Fuerza) => e.unidades.filter((u) => u.fuerza === f && u.estado === "disponible").length;
  const unidades = `disponibles: ${disponibles("sc-las-condes")} Las Condes · ${disponibles("sc-vitacura")} Vitacura · ${disponibles("carabineros")} Carabineros`;
  ol.append(
    linea(
      app,
      e.cruce
        ? { principal: `Cruce a ${capital(e.cruce.comuna)} ~${e.cruce.hora_estimada ?? "?"}`, resto: `· ${unidades}` }
        : { principal: "Sin cruce de comuna previsto", resto: `· ${unidades}` },
      "¿Qué unidades de cada fuerza llegan primero a la ruta prevista?",
    ),
  );
  const chips = $("chips");
  chips.replaceChildren();
  for (const h of e.horas) {
    if (h === e.hora) {
      const b = document.createElement("span");
      b.className = "chip actual";
      b.textContent = h;
      chips.append(b);
    } else chips.append(chip(app, h, `Muestra el caso a las ${h}.`));
  }
  chips.append(chip(app, "Proponer respuesta", "Propón una respuesta para el caso con lo último que llegó.", "accion"));
}

function render(r: Resultado) {
  caso = r.escenario;
  $("titulo").textContent = `¿Cómo va el caso? ${caso.nombre}`;
  $("hora").textContent = caso.hora;
  if (!mapa) crearMapa(caso);
  dibujarCapas();
  dibujarMarcadores(caso);
  lineas(caso);
}

app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    $("titulo").textContent = textoDeError(resultado);
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("caso:", error);
    $("titulo").textContent = "No se pudo dibujar el mapa.";
  }
});
app.addEventListener("hostcontextchanged", aplicarFuentes);

prepararInterruptorSalidas();
await prepararMapbox();
await app.connect();
aplicarFuentes(app.getHostContext());
