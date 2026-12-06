// Panel MCP App: recibe el resultado de `mostrar_mapa` y pinta cada comuna como semáforo
// según la variación de casos frente al año anterior.
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
// Fijado en 3.25.0: desde ~3.28 el mapa se queda en el primer cuadro dentro de un iframe
// srcdoc (así lo monta el host) y nunca termina de cargar.
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, configBase, presetDeLuz } from "./lib/estilo";
import "mapbox-gl/dist/mapbox-gl.css";
import geo from "./geo/comunas.json";

// Límites comunales (BCN, División Político-Administrativa); `id` = código CUT = comuna_id de D1. Ver scripts/geo.ts.
const limites = geo as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: number; nombre: string }>;

type Estado = "rojo" | "amarillo" | "verde" | "sin_datos";

interface Comuna {
  comuna_id: number;
  comuna: string;
  casos: number;
  casos_anno_anterior: number | null;
  variacion_pct: number | null;
  estado: Estado;
}
interface Resultado {
  delito: string;
  periodo: { texto: string };
  criterio: string;
  umbral_pct: number;
  resumen: Record<Estado, number>;
  comunas: Comuna[];
  fuente: { nombre: string };
}

const ESTADOS: { estado: Estado; nombre: string }[] = [
  { estado: "rojo", nombre: "Subió" },
  { estado: "amarillo", nombre: "Estable" },
  { estado: "verde", nombre: "Bajó" },
  { estado: "sin_datos", nombre: "Sin datos" },
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = new Intl.NumberFormat("es-CL");

const token = document.querySelector<HTMLMetaElement>('meta[name="mapbox-token"]')?.content ?? "";
const app = new App({ name: "leystop-mapa", version: "0.1.0" }, {}, { autoResize: true });

let mapa: mapboxgl.Map | undefined;
let tema: "light" | "dark" = "light";
const porId = new Map<number, Comuna>();

function color(estado: Estado | "borde" | "fondo"): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${estado}`).trim();
}

function variacionTexto(v: number | null): string {
  if (v == null) return "–";
  return `${v > 0 ? "+" : ""}${v.toLocaleString("es-CL")} %`;
}

function capital(texto: string): string {
  return texto.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (l) => l.toUpperCase());
}

// ---------- mapa ----------

/** Sin mapa base: solo un fondo liso. Sirve sin token, sin red o si Mapbox rechaza el token. */
let sinMapaBase = !token.startsWith("pk.");

function estiloBase(): string | mapboxgl.StyleSpecification {
  if (sinMapaBase) {
    return {
      version: 8,
      sources: {},
      layers: [{ id: "fondo", type: "background", paint: { "background-color": color("fondo") } }],
    };
  }
  return ESTILO_MAPBOX;
}

function crearMapa() {
  if (!sinMapaBase) mapboxgl.accessToken = token;
  mapa = new mapboxgl.Map({
    container: "mapa",
    style: estiloBase(),
    // Monocromo, plano y sin 3D: el color es solo del semáforo.
    ...(sinMapaBase ? {} : { config: configBase(tema, { show3dObjects: false }) }),
    // Abre encuadrado en Gran Santiago: las comunas rurales son enormes y taparían la ciudad.
    bounds: GRAN_SANTIAGO,
    fitBoundsOptions: { padding: 16 },
    attributionControl: true,
    cooperativeGestures: true, // dentro del chat, la rueda no debe secuestrar el scroll
  });
  mapa.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
  // Al cambiar de estilo (tema) se borran las capas propias: se vuelven a agregar.
  mapa.on("style.load", agregarCapas);
  mapa.on("error", (ev) => {
    const status = (ev.error as { status?: number } | undefined)?.status;
    console.error("mapbox:", status ?? "", ev.error?.message ?? ev);
    // Token inválido o restringido: el semáforo se sigue viendo, sin calles de fondo.
    if (!sinMapaBase && (status === 401 || status === 403)) {
      sinMapaBase = true;
      mapa?.setStyle(estiloBase());
    }
  });
  mapa.on("mousemove", "comunas-relleno", (ev) => {
    const id = Number(ev.features?.[0]?.properties?.id);
    mapa!.getCanvas().style.cursor = "pointer";
    mostrarDetalle(id);
  });
  mapa.on("mouseleave", "comunas-relleno", () => {
    mapa!.getCanvas().style.cursor = "";
    $("detalle").hidden = true;
  });
}

// [oeste, sur, este, norte] de la zona urbana (Maipú–Las Condes, Quilicura–Puente Alto).
const GRAN_SANTIAGO: mapboxgl.LngLatBoundsLike = [-70.82, -33.62, -70.5, -33.34];

function agregarCapas() {
  if (!mapa) return;
  if (mapa.getSource("comunas")) return;
  mapa.addSource("comunas", { type: "geojson", data: limites });
  // Bajo las etiquetas del mapa base, para que los nombres de calles queden encima: en Standard
  // con el slot "middle"; en el fondo liso (sin mapa base) no hay etiquetas.
  const debajo = sinMapaBase ? {} : { slot: "middle" };
  mapa.addLayer(
    {
      id: "comunas-relleno",
      type: "fill",
      ...debajo,
      source: "comunas",
      paint: {
        "fill-emissive-strength": 1,
        "fill-color": [
          "match",
          ["coalesce", ["feature-state", "estado"], "sin_datos"],
          "rojo", color("rojo"),
          "amarillo", color("amarillo"),
          "verde", color("verde"),
          color("sin_datos"),
        ],
        "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.85, 0.6],
      },
    },
  );
  mapa.addLayer(
    {
      id: "comunas-borde",
      type: "line",
      ...debajo,
      source: "comunas",
      paint: { "line-emissive-strength": 1, "line-color": color("borde"), "line-width": 1 },
    },
  );
  pintar();
}

function pintar() {
  if (!mapa?.getSource("comunas")) return;
  for (const f of limites.features) {
    const estado = porId.get(Number(f.id))?.estado ?? "sin_datos";
    mapa.setFeatureState({ source: "comunas", id: f.id! }, { estado });
  }
}

let hoverId: number | undefined;
function mostrarDetalle(id: number) {
  if (!mapa) return;
  if (hoverId != null) mapa.setFeatureState({ source: "comunas", id: hoverId }, { hover: false });
  hoverId = id;
  mapa.setFeatureState({ source: "comunas", id }, { hover: true });

  const c = porId.get(id);
  const nombre = c?.comuna ?? limites.features.find((f) => f.id === id)?.properties.nombre ?? "";
  const detalle = $("detalle");
  detalle.replaceChildren();
  const titulo = document.createElement("strong");
  titulo.textContent = capital(String(nombre));
  detalle.append(titulo);
  const linea = document.createElement("span");
  linea.textContent = c
    ? `${fmt.format(c.casos)} casos · año anterior ${c.casos_anno_anterior == null ? "–" : fmt.format(c.casos_anno_anterior)} · ${variacionTexto(c.variacion_pct)}`
    : "Sin datos";
  detalle.append(linea);
  detalle.hidden = false;
}

// ---------- textos ----------

function dibujarLeyenda(r: Resultado) {
  const ul = $("leyenda");
  ul.replaceChildren();
  for (const { estado, nombre } of ESTADOS) {
    const li = document.createElement("li");
    const punto = document.createElement("span");
    punto.className = `punto ${estado}`;
    li.append(punto, `${nombre} `);
    const n = document.createElement("span");
    n.className = "secundario";
    n.textContent = String(r.resumen[estado]);
    li.append(n);
    ul.append(li);
  }
}

function render(r: Resultado) {
  porId.clear();
  for (const c of r.comunas) porId.set(c.comuna_id, c);
  const delito = r.delito === "TOTAL" ? "Total de casos" : capital(r.delito);
  $("titulo").textContent = "Semáforo de comunas · Región Metropolitana";
  $("subtitulo").textContent = `${delito} · ${r.periodo.texto} vs. año anterior · umbral ±${r.umbral_pct} %`;
  $("criterio").textContent = r.criterio;
  $("fuente").textContent = `Fuente: ${r.fuente.nombre}, ${r.periodo.texto}.`;
  dibujarLeyenda(r);
  if (!mapa) crearMapa();
  else pintar();
}

function aplicarContexto(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.theme && ctx.theme !== tema) {
    tema = ctx.theme;
    // Standard cambia de día a noche sin recargar el estilo; las capas propias se mantienen.
    if (!sinMapaBase) mapa?.setConfigProperty("basemap", "lightPreset", presetDeLuz(tema));
  }
}

app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    const texto = resultado.content?.find((c) => c.type === "text");
    $("subtitulo").textContent = texto && "text" in texto ? String(texto.text) : "No hay datos para mostrar.";
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Resultado);
  } catch (error) {
    console.error("mapa:", error);
    $("subtitulo").textContent = "No se pudo dibujar el mapa.";
  }
});
app.addEventListener("hostcontextchanged", (ctx) => aplicarContexto(ctx));

// Antes de conectar: decide si Mapbox puede usar workers en este host (ver lib/mapbox.ts).
await prepararMapbox();
await app.connect();
aplicarContexto(app.getHostContext());
