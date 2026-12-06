// Modo dios (#39): página aparte, servida en GET /dios del MCP. Muestra la verdad del mundo vivo
// (ruta real sorteada, posición del auto, patrullas y estado) para verificar el ensayo. No es un
// panel MCP App: no se registra como recurso ui:// ni lo abre ninguna tool, así que nunca llega
// al chat ni a la pantalla del operador. Sin la clave no muestra nada.
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, configBase } from "./lib/estilo";
import { $, token } from "./lib/tarjeta";
import "mapbox-gl/dist/mapbox-gl.css";
import geo from "./geo/comunas.json";

const limites = geo as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: number; nombre: string }>;

// ---------- datos (GET /dios/estado) ----------

type EstadoCrimen = "activo" | "atrapado" | "escapado" | "sin_huida";

interface CrimenDios {
  crimen_id: string;
  version: number;
  incidente_id: string | null;
  cercana: { propuesta_id: string; unidad: string; eta_s: number } | null;
  final: { resultado: "atrapado" | "escapado"; texto: string; unidad?: string; t: string; en_escena?: string[] } | null;
  cerca: string[];
  huida: {
    ruta_inicial: string;
    ruta_final: string;
    cambio_en_m: number | null;
    linea: [number, number][];
    largo_m: number;
    semilla: number;
  } | null;
  inicio: string | null;
  activo: boolean;
  posicion_ahora: { punto: [number, number]; recorrido_m: number; terminada: boolean } | null;
}
interface Movil {
  id: string;
  central: string;
  comuna: string | null;
  lat: number;
  lon: number;
  fase: string;
  estado: string;
  en_escena: boolean;
}
interface IncidentePublico {
  id: string;
  lat: number | null;
  lon: number | null;
}
interface Respuesta {
  dios: { generado_en: string; simulado: boolean; crimenes: CrimenDios[] };
  mundo: { generado_en: string; fuente: string; moviles: Movil[]; incidentes: IncidentePublico[] } | null;
  aviso?: string;
}

// Colores de las centrales en la sala común (los mismos de la tarjeta de patrullas).
const COLOR_CENTRAL: Record<string, string> = {
  "municipal-13114": "#3fc7bc",
  "municipal-13132": "#a08cf6",
  "municipal-13115": "#4c90f0",
  "municipal-13123": "#ec9a3c",
  carabineros: "#32a467",
};
const COLOR_ESTADO: Record<EstadoCrimen, string> = {
  activo: "#e76a6e",
  atrapado: "#32a467",
  escapado: "#ec9a3c",
  sin_huida: "#738091",
};
const TEXTO_ESTADO: Record<EstadoCrimen, string> = {
  activo: "Activo",
  atrapado: "Atrapado",
  escapado: "Escapado",
  sin_huida: "Sin huida aún",
};
const COMUNAS_D23 = new Set([13114, 13132, 13115, 13123]);
const CADA_MS = 2_500;
const CLAVE_SESION = "modo-dios-clave";

let clave = "";
let temporizador: ReturnType<typeof setInterval> | undefined;
let mapa: mapboxgl.Map | undefined;
let estiloListo = false;
let ultima: Respuesta | undefined;
const marcadores = new Map<string, mapboxgl.Marker>();
const encuadrados = new Set<string>();

function estadoDe(c: CrimenDios): EstadoCrimen {
  if (c.final) return c.final.resultado;
  return c.activo && c.huida ? "activo" : "sin_huida";
}

// ---------- clave ----------

function leerSesion(): string {
  try {
    return sessionStorage.getItem(CLAVE_SESION) ?? "";
  } catch {
    return "";
  }
}
function guardarSesion(valor: string | null) {
  try {
    if (valor) sessionStorage.setItem(CLAVE_SESION, valor);
    else sessionStorage.removeItem(CLAVE_SESION);
  } catch {
    // Sin almacenamiento: se pide la clave en cada recarga.
  }
}

/** ?clave=... sirve para abrirla directo; se borra de la barra para que no quede a la vista. */
function claveDeLaUrl(): string {
  const url = new URL(location.href);
  const valor = url.searchParams.get("clave") ?? "";
  if (url.searchParams.has("clave")) {
    url.searchParams.delete("clave");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
  return valor.trim();
}

function pedirClave(error = "") {
  clave = "";
  guardarSesion(null);
  if (temporizador) clearInterval(temporizador);
  temporizador = undefined;
  ultima = undefined;
  limpiarMapa();
  $("vista").hidden = true;
  $("acceso").hidden = false;
  $("error").textContent = error;
  $<HTMLInputElement>("clave").value = "";
  $<HTMLInputElement>("clave").focus();
}

async function entrar(valor: string) {
  clave = valor;
  $("error").textContent = "";
  const ok = await actualizar();
  if (!ok) return;
  guardarSesion(clave);
  $("acceso").hidden = true;
  $("vista").hidden = false;
  if (!mapa) crearMapa();
  else mapa.resize();
  dibujar();
  temporizador ??= setInterval(() => void actualizar(), CADA_MS);
}

// ---------- red ----------

/** Pide el estado. false si la clave no sirve (vuelve al formulario). */
async function actualizar(): Promise<boolean> {
  if (!clave) return false;
  let res: Response;
  try {
    res = await fetch("/dios/estado", { headers: { "X-Modo-Dios": clave }, cache: "no-store" });
  } catch (error) {
    console.error("modo dios:", error);
    mostrarEstado("Sin conexión con el servidor. Reintentando…", true);
    return ultima !== undefined;
  }
  const cuerpo = (await res.json().catch(() => null)) as (Respuesta & { error?: string }) | null;
  if (res.status === 401) {
    pedirClave(cuerpo?.error ?? "Clave incorrecta.");
    return false;
  }
  if (!res.ok || !cuerpo) {
    const texto = cuerpo?.error ?? `Error ${res.status}.`;
    if (!ultima) {
      // Primera vez: no hay nada que mostrar todavía.
      $("error").textContent = texto;
      clave = "";
      return false;
    }
    mostrarEstado(texto, true);
    return true;
  }
  ultima = cuerpo;
  dibujar();
  return true;
}

// ---------- mapa ----------

function crearMapa() {
  if (!token.startsWith("pk.")) {
    mostrarEstado("Falta el token de Mapbox (MAPBOX_TOKEN en el servidor).", true);
    return;
  }
  mapboxgl.accessToken = token;
  mapa = new mapboxgl.Map({
    container: "mapa",
    style: ESTILO_MAPBOX,
    config: configBase({ show3dObjects: false }),
    center: [-70.585, -33.395] as [number, number],
    zoom: 12,
    attributionControl: false,
  });
  mapa.addControl(new mapboxgl.AttributionControl({ compact: true }));
  mapa.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
  mapa.on("error", (ev) => console.error("mapbox:", ev.error?.message ?? ev));
  mapa.on("style.load", () => {
    estiloListo = true;
    prepararCapas();
    dibujar();
  });
}

const vacia = (): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: [] });

function prepararCapas() {
  if (!mapa || mapa.getSource("rutas")) return;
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
  const colorEstado: mapboxgl.ExpressionSpecification = [
    "match",
    ["get", "estado"],
    "activo", COLOR_ESTADO.activo,
    "atrapado", COLOR_ESTADO.atrapado,
    "escapado", COLOR_ESTADO.escapado,
    COLOR_ESTADO.sin_huida,
  ];
  mapa.addSource("rutas", { type: "geojson", data: vacia() });
  mapa.addLayer({
    id: "rutas",
    type: "line",
    slot: "middle",
    source: "rutas",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-emissive-strength": 1, "line-color": colorEstado, "line-width": 4, "line-opacity": 0.9 },
  });
  mapa.addSource("senales", { type: "geojson", data: vacia() });
  mapa.addLayer({
    id: "senales",
    type: "circle",
    slot: "top",
    source: "senales",
    paint: {
      "circle-emissive-strength": 1,
      "circle-radius": 7,
      "circle-color": "rgba(0,0,0,0)",
      "circle-stroke-color": "#abb3bf",
      "circle-stroke-width": 2,
    },
  });
  mapa.addSource("autos", { type: "geojson", data: vacia() });
  mapa.addLayer({
    id: "autos",
    type: "circle",
    slot: "top",
    source: "autos",
    paint: {
      "circle-emissive-strength": 1,
      "circle-radius": 7,
      "circle-color": COLOR_ESTADO.activo,
      "circle-stroke-color": "#f6f7f9",
      "circle-stroke-width": 2,
    },
  });
}

function fijar(fuente: string, data: GeoJSON.FeatureCollection) {
  (mapa?.getSource(fuente) as mapboxgl.GeoJSONSource | undefined)?.setData(data);
}

function limpiarMapa() {
  for (const m of marcadores.values()) m.remove();
  marcadores.clear();
  encuadrados.clear();
  if (!mapa || !estiloListo) return;
  for (const f of ["rutas", "senales", "autos"]) fijar(f, vacia());
}

function dibujarMapa(r: Respuesta) {
  if (!mapa || !estiloListo) return;
  const crimenes = r.dios.crimenes;
  fijar("rutas", {
    type: "FeatureCollection",
    features: crimenes
      .filter((c) => c.huida && c.huida.linea.length >= 2)
      .map((c) => ({
        type: "Feature",
        properties: { crimen: c.crimen_id, estado: estadoDe(c) },
        geometry: { type: "LineString", coordinates: c.huida!.linea },
      })),
  });
  fijar("autos", {
    type: "FeatureCollection",
    features: crimenes
      .filter((c) => c.posicion_ahora)
      .map((c) => ({ type: "Feature", properties: { crimen: c.crimen_id }, geometry: { type: "Point", coordinates: c.posicion_ahora!.punto } })),
  });
  // Lo que ven las centrales (último punto de las señales), para compararlo con la verdad.
  const incidentes = new Set(crimenes.map((c) => c.incidente_id).filter(Boolean));
  fijar("senales", {
    type: "FeatureCollection",
    features: (r.mundo?.incidentes ?? [])
      .filter((i) => incidentes.has(i.id) && i.lat != null && i.lon != null)
      .map((i) => ({ type: "Feature", properties: { incidente: i.id }, geometry: { type: "Point", coordinates: [i.lon!, i.lat!] } })),
  });

  // Patrullas: marcadores como en la tarjeta de patrullas; en dorado las que ven al auto.
  const ven = new Set(crimenes.flatMap((c) => (c.final ? [] : c.cerca)));
  const moviles = r.mundo?.moviles ?? [];
  const vigentes = new Set(moviles.map((m) => m.id));
  for (const [id, m] of marcadores) {
    if (!vigentes.has(id)) {
      m.remove();
      marcadores.delete(id);
    }
  }
  for (const u of moviles) {
    let marcador = marcadores.get(u.id);
    if (!marcador) {
      const el = document.createElement("div");
      el.className = "patrulla";
      el.style.setProperty("--central", COLOR_CENTRAL[u.central] ?? "#738091");
      el.textContent = u.id;
      el.title = `${u.id} · ${u.central} · ${u.fase}`;
      marcador = new mapboxgl.Marker({ element: el }).setLngLat([u.lon, u.lat]).addTo(mapa);
      marcadores.set(u.id, marcador);
    }
    marcador.setLngLat([u.lon, u.lat]);
    const el = marcador.getElement();
    el.classList.toggle("mision", u.fase === "ida" || u.fase === "atencion" || u.en_escena);
    el.classList.toggle("ve", ven.has(u.id));
  }

  // Encuadrar cada ruta nueva una vez; después el equipo mueve el mapa a gusto.
  const nuevas = crimenes.filter((c) => c.huida && c.huida.linea.length >= 2 && !encuadrados.has(c.crimen_id));
  if (nuevas.length) {
    const caja = new mapboxgl.LngLatBounds();
    for (const c of nuevas) {
      encuadrados.add(c.crimen_id);
      for (const p of c.huida!.linea) caja.extend(p);
    }
    mapa.fitBounds(caja, { padding: 60, maxZoom: 15, duration: 600 });
  }
}

// ---------- textos ----------

function mostrarEstado(texto: string, mal = false) {
  const p = $("estado");
  p.textContent = texto;
  p.classList.toggle("mal", mal);
}

const metros = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const horaDe = (iso: string) => new Date(iso).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function dato(etiqueta: string, valor: string): HTMLElement {
  const d = document.createElement("div");
  d.className = "dato";
  const b = document.createElement("b");
  b.textContent = valor;
  d.append(`${etiqueta}: `, b);
  return d;
}

function listaCrimenes(r: Respuesta) {
  const ol = $("crimenes");
  ol.replaceChildren();
  const crimenes = [...r.dios.crimenes].sort((a, b) => (b.inicio ?? "").localeCompare(a.inicio ?? ""));
  for (const c of crimenes) {
    const estado = estadoDe(c);
    const li = document.createElement("li");
    li.className = "crimen";
    const cab = document.createElement("header");
    const id = document.createElement("strong");
    id.textContent = c.crimen_id;
    const chip = document.createElement("span");
    chip.className = `chip-estado ${estado}`;
    chip.textContent = TEXTO_ESTADO[estado];
    cab.append(id, chip);
    li.append(cab);
    if (c.incidente_id) li.append(dato("Incidente", c.incidente_id));
    if (c.huida) {
      const h = c.huida;
      const ruta = h.ruta_inicial === h.ruta_final ? h.ruta_inicial : `${h.ruta_inicial} → ${h.ruta_final}`;
      li.append(dato("Ruta real", ruta));
      if (h.cambio_en_m != null) li.append(dato("Cambió de ruta a los", metros(h.cambio_en_m)));
      const recorrido = c.posicion_ahora ? `${metros(c.posicion_ahora.recorrido_m)} de ${metros(h.largo_m)}` : metros(h.largo_m);
      li.append(dato(c.posicion_ahora ? "Recorrido" : "Largo", recorrido));
    }
    if (c.inicio) li.append(dato("Inicio", horaDe(c.inicio)));
    if (!c.final && c.cerca.length) li.append(dato("Lo ven", c.cerca.join(", ")));
    if (c.cercana) li.append(dato("Más cercana propuesta", `${c.cercana.unidad} (ETA ${Math.round(c.cercana.eta_s / 60)} min)`));
    if (c.final) {
      li.append(dato("Final", `${c.final.texto} (${horaDe(c.final.t)})`));
      if (c.final.en_escena?.length) li.append(dato("En la escena", c.final.en_escena.join(", ")));
    }
    ol.append(li);
  }
}

function dibujar() {
  const r = ultima;
  if (!r) return;
  $("hora").textContent = horaDe(r.dios.generado_en);
  const activos = r.dios.crimenes.filter((c) => estadoDe(c) === "activo").length;
  const total = r.dios.crimenes.length;
  mostrarEstado(
    r.aviso ?? (total ? `${total} crimen${total === 1 ? "" : "es"} · ${activos} activo${activos === 1 ? "" : "s"}` : "Sin crímenes en el mundo vivo."),
    Boolean(r.aviso),
  );
  listaCrimenes(r);
  const moviles = r.mundo?.moviles.length ?? 0;
  $("patrullas").textContent = r.mundo
    ? `${moviles} patrullas · ${r.mundo.fuente} · todo simulado`
    : "Sin patrullas (no se pudo leer el estado del mundo).";
  dibujarMapa(r);
}

// ---------- arranque ----------

$("acceso").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const valor = $<HTMLInputElement>("clave").value.trim();
  if (valor) void entrar(valor);
});
$("salir").addEventListener("click", () => pedirClave());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && clave) void actualizar();
});

await prepararMapbox();
const inicial = claveDeLaUrl() || leerSesion();
if (inicial) {
  $<HTMLInputElement>("clave").value = inicial;
  void entrar(inicial);
} else {
  $<HTMLInputElement>("clave").focus();
}
