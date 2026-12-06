// Tarjeta "patrullas" (`patrullas`, mundo vivo SIMULADO de src/patrullas.ts): responde "¿dónde
// están las patrullas?". Mapa con las comunas de D23 y un marcador por unidad, coloreado por
// central y rotado por estado (en ronda vs. en misión). Se actualiza sola llamando a la misma
// tool cada pocos segundos. Un clic en una línea le pregunta al agente.
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, FUENTE_MAPA, configBase } from "./lib/estilo";
import { $, aplicarFuentes, capital, crearApp, fila, textoDeError, token, seguirTamano } from "./lib/tarjeta";
import { armarMarco, contenidoPopup, conectarNorte, OPCIONES_MAPA } from "./lib/marco";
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

const marco = armarMarco({ icono: "auto", enVivo: true, abrir: "Ver las unidades", cerrar: "Ocultar las unidades" });
const leyenda = document.createElement("ul");
leyenda.className = "leyenda";
marco.arriba.append(leyenda);
const lista = document.createElement("ol");
lista.className = "pie-lista";
lista.setAttribute("aria-label", "Unidades");
marco.cuerpo.append(lista);

function avisar(texto: string) {
  const a = $("aviso");
  a.textContent = texto;
  a.hidden = false;
}

// ---------- mapa ----------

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
    config: configBase({ show3dObjects: false }),
    center: [-70.585, -33.395] as [number, number],
    zoom: 11.5,
    pitch: 0,
    bearing: 0,
    ...OPCIONES_MAPA,
  });
  seguirTamano(mapa);
  conectarNorte(mapa);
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
  const cont = contenidoPopup(
    `${p.id} · ${NOMBRE_CENTRAL[p.central] ?? p.central_nombre}`,
    `${capital(p.estado_texto)} · ${p.comuna ? `comuna ${p.comuna}` : "sin límite comunal"}`,
    p.simulado ? "Posición simulada" : "Posición reportada",
  );
  return new mapboxgl.Popup({ offset: 14, closeButton: false, maxWidth: "240px" }).setDOMContent(cont);
}

const enMision = (u: Patrulla) => u.estado === "en_ruta" || u.estado === "ocupada";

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
      existente.getElement().firstElementChild?.classList.toggle("mision", enMision(u));
      continue;
    }
    // Mapbox pone sus clases en el elemento del marcador: las nuestras van en un hijo.
    const el = document.createElement("div");
    const etiqueta = document.createElement("div");
    etiqueta.className = `etiqueta patrulla${enMision(u) ? " mision" : ""}`;
    etiqueta.style.setProperty("--fuerza", COLOR_CENTRAL[u.central] ?? "#738091");
    etiqueta.textContent = u.id;
    el.append(etiqueta);
    const marker = new mapboxgl.Marker({ element: el }).setLngLat([u.lon, u.lat]).setPopup(popupPatrulla(u)).addTo(mapa);
    marcadores.set(u.id, marker);
  }
}

/** Primer encuadre: todas las unidades, sin que las tapen la pila de arriba ni el pie. */
function encuadrar(r: Resultado) {
  if (!mapa || !r.unidades.length) return;
  const lngs = r.unidades.map((u) => u.lon);
  const lats = r.unidades.map((u) => u.lat);
  mapa.fitBounds(
    [
      [Math.min(...lngs), Math.min(...lats)],
      [Math.max(...lngs), Math.max(...lats)],
    ],
    {
      padding: { top: marco.arriba.offsetTop + marco.arriba.offsetHeight + 24, bottom: marco.pie.offsetHeight + 30, left: 40, right: 40 },
      maxZoom: 14,
      duration: 0,
    },
  );
}

// ---------- textos ----------

function dibujarLeyenda(r: Resultado) {
  const centrales = [...new Set(r.unidades.map((u) => u.central))];
  leyenda.replaceChildren(
    ...centrales.map((c) => {
      const li = document.createElement("li");
      const cuadro = document.createElement("span");
      cuadro.className = "cuadro";
      cuadro.style.setProperty("--fuerza", COLOR_CENTRAL[c] ?? "#738091");
      const n = document.createElement("b");
      n.textContent = String(r.unidades.filter((u) => u.central === c).length);
      li.append(cuadro, NOMBRE_CENTRAL[c] ?? c, n);
      return li;
    }),
  );
}

/** Pie: primero las unidades con misión, después las en ronda; cada fila pregunta por esa unidad. */
function listaUnidades(r: Resultado) {
  const orden = [...r.unidades].sort((a, b) => Number(enMision(b)) - Number(enMision(a)) || a.id.localeCompare(b.id));
  lista.replaceChildren(
    ...orden.map((u) => {
      const cuadro = document.createElement("span");
      cuadro.className = "cuadro";
      cuadro.style.setProperty("--fuerza", COLOR_CENTRAL[u.central] ?? "#738091");
      return fila(
        app,
        { icono: cuadro, tipo: u.id, detalle: `${NOMBRE_CENTRAL[u.central] ?? u.central_nombre} · ${u.estado_texto}`, clase: enMision(u) ? "alerta" : undefined },
        `¿Qué está haciendo la patrulla ${u.id}?`,
      );
    }),
  );
  marco.marcarVacio(orden.length === 0);
  const mision = r.unidades.filter(enMision).length;
  marco.nota.textContent = `${r.en_ronda} en ronda · ${mision} con misión. ${r.fuente.nombre}. ${r.simulado.texto}`;
}

function render(r: Resultado) {
  resultado = r;
  marco.hora.textContent = new Date(r.actualizado_en).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  marco.titulo.textContent = centralFiltro ? `¿Dónde están las patrullas de ${capital(centralFiltro)}?` : "¿Dónde están las patrullas?";
  dibujarLeyenda(r);
  listaUnidades(r);
  const nuevo = !mapa;
  if (!mapa) crearMapa();
  if (nuevo) {
    encuadrar(r);
    // Otra vez al cargar: el iframe puede no tener su tamaño final al crear el mapa.
    mapa?.once("load", () => resultado && encuadrar(resultado));
  }
  dibujarMarcadores();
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
    avisar(textoDeError(resultado));
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("patrullas:", error);
    avisar("No se pudo dibujar el mapa.");
  }
  temporizador ??= setInterval(() => void actualizar(), CADA_MS);
});
app.addEventListener("hostcontextchanged", aplicarFuentes);

prepararInterruptorSalidas();
await prepararMapbox();
await app.connect();
aplicarFuentes(app.getHostContext());
