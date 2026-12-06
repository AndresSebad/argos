// Tarjeta "durante" del caso en curso (`estado_caso`, y su alias `replay_incidente`; escenario
// SIMULADO de src/escenario.ts calculado con el motor táctico en src/caso.ts). Responde "¿cómo va
// el caso?" (#24, T11). Todo sale del structuredContent de la tool, sin cálculos propios: con el
// mismo escenario y la misma hora, el panel muestra lo mismo que devuelve estado_caso.
//
// - Al abrir: la ciudad y, en 1,5 s, un vuelo al caso con el mapa inclinado (con
//   prefers-reduced-motion, directo al caso y sin animaciones).
// - Capas: rutas probables (el grosor es la probabilidad, con su etiqueta "R1 45 %"), zona de
//   búsqueda (isócronas), patrullas con el color de su fuerza, rutas de las unidades propuestas,
//   puntos de intercepción con su margen, tramos sin cobertura y los límites comunales.
// - Línea de tiempo en la caja de la hora: cada hora es una señal (D22: avanza evento a evento,
//   sin reloj). Tocarla vuelve a llamar estado_caso con esa hora y las rutas cambian con una
//   animación corta.
// - En el pie: propuestas por central con Confirmar o Cambiar (le escriben al agente: la decisión
//   la ejecuta él con la aprobación del operador, T12 #25), la explicación de cada probabilidad y la
//   bitácora. En pantalla completa y ancha, el pie es un panel lateral.
// El auto real del criminal (#39) nunca llega aquí: solo lo que el sistema sabe (señales,
// posición estimada, rutas probables).
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, FUENTE_MAPA, capaEdificios, configBase } from "./lib/estilo";
import { $, aplicarFuentes, capital, crearApp, fila, preguntar, textoDeError, token, seguirTamano } from "./lib/tarjeta";
import { armarMarco, encajarPopups, contenidoPopup, conectarNorte, menosMovimiento, OPCIONES_MAPA } from "./lib/marco";
import { ICONOS } from "./lib/iconos";
import { dibujarSalidas, prepararInterruptorSalidas } from "./lib/interruptor-salidas";
import "mapbox-gl/dist/mapbox-gl.css";
import geo from "./geo/comunas.json";

const limites = geo as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { id: number; nombre: string }>;

// ---------- datos (structuredContent de estado_caso, ver src/caso.ts) ----------

type LngLat = [number, number];
interface Ruta {
  id: string;
  hacia: string;
  salida: { nombre: string; lat: number; lon: number; comuna: string | null };
  probabilidad: number;
  probabilidad_inicial: number;
  minutos: number;
  metros: number;
  explicacion: string;
  linea: LngLat[];
}
interface Patrulla {
  id: string;
  central: string;
  central_nombre: string;
  tipo: string;
  estado: string;
  jurisdiccion: string;
  lng: number;
  lat: number;
  propuesta: string | null;
  demo: boolean;
}
interface Propuesta {
  id: string;
  unidad: string;
  central: string;
  central_nombre: string;
  rol: string;
  destino: { lat: number; lon: number; nombre: string };
  ruta: LngLat[];
  eta_s: number;
  margen_s: number | null;
  motivo: string;
  estado: string;
  /** Nivel de autonomía (D32): "veto" = la ventana de veto. */
  autonomia?: string;
  /** Segundos de ventana de veto que le quedan. Null si no es una ventana de veto. */
  cuenta_regresiva_s?: number | null;
}
interface Intercepcion {
  id: string;
  ruta: string;
  lat: number;
  lon: number;
  eta_auto: number;
  unidad: string | null;
  eta_unidad: number | null;
  margen: number | null;
}
interface Tramo {
  ruta: string;
  comuna: string;
  central: string;
  tramo: LngLat[];
}
interface Senal {
  id: string;
  tipo: string;
  hora: string;
  lugar: string | null;
  lng?: number;
  lat?: number;
  fuente: string;
}
interface Entrada {
  hora: string;
  tipo: "senal" | "motor" | "plan";
  fuente: string;
  texto: string;
  lugar: string | null;
  senal: string | null;
}
interface Estado {
  hora: string;
  escenario: { id: string; nombre: string; hora: string; horas: string[]; ruta: { recorrida: LngLat[] } };
  incidente: { tipo: string; lugar: string | null; comuna: string | null; hora: string; arma: string; huida: string | null } | null;
  rutas: Ruta[];
  zona: { resumen: string; isocronas: { minutos: number; poligono: LngLat[][] }[]; area_alcanzable: LngLat[][] } | null;
  posicion_estimada: { lat: number; lon: number } | null;
  patrullas: Patrulla[];
  propuestas: Propuesta[];
  intercepciones: Intercepcion[];
  tramos_sin_cobertura: Tramo[];
  centrales_a_sumar: { central: string; motivo: string; nombre: string }[];
  senales: Senal[];
  bitacora: Entrada[];
  /** Fuentes del caso, con el período del plan del turno (#30). */
  fuentes?: { plan?: { texto: string; fuente: string; texto_completo: string } };
}

// Colores de las centrales en la sala común (--nu, --pr, --ca). Los tramos usan "municipal-<CUT>".
const COLOR_CENTRAL: Record<string, string> = {
  "sc-las-condes": "#3fc7bc",
  "municipal-13114": "#3fc7bc",
  "sc-vitacura": "#a08cf6",
  "municipal-13132": "#a08cf6",
  carabineros: "#32a467",
};
const colorDe = (central: string) => COLOR_CENTRAL[central] ?? "#738091";
const ROJO = "#e76a6e";
const AZUL = "#4c90f0";
const ORO = "#f0b726";
const TIPO_SENAL: Record<string, string> = { llamada: "Llamada", red_social: "Aviso vecinal", camara: "Cámara", posicion: "Cámara" };
const ROL: Record<string, string> = { interceptar: "intercepta", seguir: "sigue", cubrir: "cubre", contener: "contiene" };
/** Leyenda fija (#24): qué es simulado y qué real. */
const LEYENDA_FIJA = "";

const pct = (p: number) => `${Math.round(p * 100)} %`;
function duracion(s: number): string {
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return r ? `${m} min ${r} s` : `${m} min`;
}

// ---------- marco ----------

const app: App = crearApp("argos-caso");
const marco = armarMarco({ icono: "rutas", enVivo: true, abrir: "Ver propuestas, rutas y bitácora", cerrar: "Ocultar el detalle" });
const tiempo = document.createElement("div");
tiempo.className = "tiempo";
tiempo.setAttribute("role", "group");
tiempo.setAttribute("aria-label", "Horas del caso");
marco.hora.replaceWith(tiempo);

const leyenda = document.createElement("ul");
leyenda.className = "leyenda";
for (const [clase, texto, color] of [
  ["ruta", "Ruta probable"],
  ["zona", "Zona"],
  ["intercepcion", "Intercepción"],
  ["sin-cobertura", "Sin cobertura"],
  ["fuerza", "SC Las Condes", COLOR_CENTRAL["sc-las-condes"]],
  ["fuerza", "SC Vitacura", COLOR_CENTRAL["sc-vitacura"]],
  ["fuerza", "Carabineros", COLOR_CENTRAL.carabineros],
] as [string, string, string?][]) {
  const li = document.createElement("li");
  const m = document.createElement("span");
  m.className = `muestra ${clase}`;
  if (color) m.style.setProperty("--fuerza", color);
  li.append(m, texto);
  leyenda.append(li);
}
// La leyenda va en el pie, bajo la nota fija: arriba solo la hora, para que el mapa respire.
const textoFijo = document.createElement("p");
textoFijo.className = "nota-texto";
textoFijo.textContent = LEYENDA_FIJA;
// #30: el período de Ley STOP del plan del turno, el mismo que cita el panel del plan.
const textoPlan = document.createElement("p");
textoPlan.className = "nota-texto nota-plan";
// El período lo pone el structuredContent del caso (fuente y período del plan del turno).
textoPlan.textContent = "Plan del turno: Carabineros de Chile (Ley STOP), semanas 47 a 48/2026";
marco.nota.append(textoFijo, textoPlan, leyenda);

/** El plan del turno (#30): lo cita el panel desde el structuredContent; el fallback es el mismo texto. */
function notaPlan(e: Estado) {
  const texto = e.fuentes?.plan?.texto_completo ?? "Plan del turno: Carabineros de Chile (Ley STOP), semanas 47 a 48/2026";
  textoPlan.textContent = texto;
}

function avisar(texto: string) {
  const a = $("aviso");
  a.textContent = texto;
  a.hidden = false;
}

// ---------- estado ----------

let caso: Estado | undefined;
let mapa: mapboxgl.Map | undefined;
let estiloListo = false;
let cargando = false;
/** Probabilidad dibujada de cada ruta (para animar el cambio entre horas). */
const probDibujada = new Map<string, number>();
const marcadores = {
  rutas: new Map<string, mapboxgl.Marker>(),
  patrullas: new Map<string, mapboxgl.Marker>(),
  senales: new Map<string, mapboxgl.Marker>(),
  intercepciones: new Map<string, mapboxgl.Marker>(),
  estimada: undefined as mapboxgl.Marker | undefined,
};

// ---------- geometría ----------

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const linea = (coords: LngLat[], props: Record<string, unknown> = {}): GeoJSON.Feature<GeoJSON.LineString> => ({
  type: "Feature",
  properties: props,
  geometry: { type: "LineString", coordinates: coords },
});
const poligono = (anillos: LngLat[][], props: Record<string, unknown> = {}): GeoJSON.Feature<GeoJSON.Polygon> => ({
  type: "Feature",
  properties: props,
  geometry: { type: "Polygon", coordinates: anillos },
});

/** Lo que el encuadre del caso debe mostrar entero: rutas, zona, intercepciones y destinos. */
function puntosDelCaso(e: Estado): LngLat[] {
  const pts: LngLat[] = [];
  for (const r of e.rutas) pts.push(...r.linea);
  if (e.zona) pts.push(...e.zona.area_alcanzable.flat());
  for (const i of e.intercepciones) pts.push([i.lon, i.lat]);
  for (const p of e.propuestas) pts.push([p.destino.lon, p.destino.lat]);
  for (const s of e.senales) if (s.lng != null && s.lat != null) pts.push([s.lng, s.lat]);
  return pts.length ? pts : e.patrullas.map((p) => [p.lng, p.lat] as LngLat);
}

/** Espacio libre del mapa (sin la pila de arriba ni el pie) donde tiene que caber el caso. */
function cajaLibre(m: mapboxgl.Map) {
  const el = m.getContainer();
  const arriba = marco.arriba.offsetTop + marco.arriba.offsetHeight + 12;
  const lateral = matchMedia("(min-width: 900px)").matches && document.documentElement.classList.contains("llena");
  if (lateral) return { x0: 56, y0: 56, x1: el.clientWidth - marco.pie.offsetWidth - 24, y1: el.clientHeight - 24 };
  // A los lados, aire para las etiquetas de las salidas (van centradas sobre el punto).
  return { x0: 48, y0: arriba, x1: el.clientWidth - 48, y1: el.clientHeight - marco.pie.offsetHeight - 20 };
}

/**
 * Cámara que encuadra el caso con el mapa inclinado. Inclinado, lo cercano se ve más grande que lo
 * lejano: se proyectan los puntos y se corrige zoom y centro hasta que calzan (como el encuadre del
 * lugar en incidentes.ts). Se calcula moviendo la cámara y volviéndola a su sitio en el mismo cuadro.
 */
function camaraDelCaso(m: mapboxgl.Map, e: Estado): mapboxgl.CameraOptions | undefined {
  const el = m.getContainer();
  if (el.clientWidth < 100 || el.clientHeight < 100) return;
  const pts = puntosDelCaso(e);
  const antes = { center: m.getCenter(), zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() };
  const lngs = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  m.jumpTo({
    center: [(Math.min(...lngs) + Math.max(...lngs)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2],
    zoom: 14,
    pitch: 55,
    bearing: -18,
  });
  const caja = cajaLibre(m);
  const medir = () => {
    const p = pts.map((x) => m.project(x));
    const xs = p.map((q) => q.x);
    const ys = p.map((q) => q.y);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  };
  for (let i = 0; i < 8; i++) {
    let b = medir();
    const escala = Math.min((caja.x1 - caja.x0) / Math.max(1, b.x1 - b.x0), (caja.y1 - caja.y0) / Math.max(1, b.y1 - b.y0));
    m.setZoom(Math.min(16.5, m.getZoom() + Math.log2(escala)));
    b = medir();
    m.panBy([(b.x0 + b.x1) / 2 - (caja.x0 + caja.x1) / 2, (b.y0 + b.y1) / 2 - (caja.y0 + caja.y1) / 2], { duration: 0 });
    if (Math.abs(escala - 1) < 0.01) break;
  }
  const destino = { center: m.getCenter(), zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() };
  m.jumpTo(antes);
  return destino;
}

// ---------- mapa ----------

/** Vista inicial: la ciudad, de frente. */
const CIUDAD = { center: [-70.6, -33.43] as LngLat, zoom: 10.8, pitch: 0, bearing: 0 };

function crearMapa(e: Estado) {
  if (!token.startsWith("pk.")) {
    avisar("Falta el token de Mapbox (MAPBOX_TOKEN en el servidor).");
    return;
  }
  mapboxgl.accessToken = token;
  mapa = new mapboxgl.Map({
    container: "mapa",
    localFontFamily: FUENTE_MAPA,
    style: ESTILO_MAPBOX,
    config: configBase({ show3dBuildings: false }),
    ...CIUDAD,
    ...OPCIONES_MAPA,
  });
  const m = mapa;
  seguirTamano(m);
  conectarNorte(m);
  encajarPopups(m);
  m.on("error", (ev) => console.error("mapbox:", ev.error?.message ?? ev));
  m.on("style.load", () => {
    estiloListo = true;
    dibujarCapas(true);
  });
  // Al abrir: la ciudad y, en 1,5 s, el vuelo al caso. Con menos movimiento, directo al caso.
  let tocado = false;
  m.on("movestart", (ev) => {
    if ((ev as { originalEvent?: unknown }).originalEvent) tocado = true;
  });
  const alCaso = (animado: boolean) => {
    if (tocado || !caso) return;
    const cam = camaraDelCaso(m, caso);
    if (!cam) return;
    if (animado) m.flyTo({ ...cam, duration: 2600, curve: 1.3, essential: false });
    else m.jumpTo(cam);
  };
  if (menosMovimiento()) {
    alCaso(false);
    m.once("load", () => alCaso(false));
  } else {
    m.once("load", () => setTimeout(() => alCaso(true), 1500));
  }
  // Si el panel cambia de tamaño (pantalla completa, panel lateral) y nadie movió el mapa, reencuadrar.
  let vuelo = false;
  m.on("moveend", () => (vuelo = true));
  m.on("resize", () => vuelo && alCaso(false));
  marco.alCambiar(() => vuelo && alCaso(false));
}

/** Agrega las capas (una vez por estilo) y les pone los datos de `caso`. */
function dibujarCapas(nuevoEstilo = false) {
  if (!mapa || !caso || !estiloListo) return;
  const m = mapa;
  const e = caso;
  if (nuevoEstilo || !m.getSource("zona")) {
    capaEdificios(m);
    // Límites de las comunas del caso, con el color de su central.
    const comunas = new Set(e.patrullas.map((p) => p.jurisdiccion).filter((j) => j !== "region").map((j) => j.toUpperCase()));
    m.addSource("comunas-caso", {
      type: "geojson",
      data: fc(limites.features.filter((f) => comunas.has(f.properties.nombre.toUpperCase()))),
    });
    const colorComuna: mapboxgl.ExpressionSpecification = ["match", ["get", "id"], 13114, COLOR_CENTRAL["sc-las-condes"], 13132, COLOR_CENTRAL["sc-vitacura"], "#738091"];
    m.addLayer({ id: "comunas-area", type: "fill", slot: "middle", source: "comunas-caso", paint: { "fill-emissive-strength": 1, "fill-color": colorComuna, "fill-opacity": 0.05 } });
    m.addLayer({ id: "comunas-borde", type: "line", slot: "middle", source: "comunas-caso", paint: { "line-emissive-strength": 1, "line-color": colorComuna, "line-width": 1.5, "line-opacity": 0.7 } });

    // Zona de búsqueda: isócronas tenues y el área alcanzable ahora más marcada.
    m.addSource("zona", { type: "geojson", data: fc([]) });
    m.addLayer({
      id: "zona-area",
      type: "fill",
      slot: "middle",
      source: "zona",
      paint: { "fill-emissive-strength": 1, "fill-color": AZUL, "fill-opacity": ["case", ["get", "alcanzable"], 0.14, 0.04] },
    });
    m.addLayer({
      id: "zona-borde",
      type: "line",
      slot: "middle",
      source: "zona",
      paint: { "line-emissive-strength": 1, "line-color": AZUL, "line-width": ["case", ["get", "alcanzable"], 1.5, 1], "line-opacity": ["case", ["get", "alcanzable"], 0.9, 0.45], "line-dasharray": [2, 2] },
    });

    // Rutas de las unidades propuestas: recta al destino, punteada, del color de su fuerza.
    m.addSource("unidades-ruta", { type: "geojson", data: fc([]) });
    m.addLayer({
      id: "unidades-ruta",
      type: "line",
      source: "unidades-ruta",
      layout: { "line-cap": "round" },
      paint: { "line-emissive-strength": 1, "line-color": ["get", "color"], "line-width": 2, "line-dasharray": [1, 1.5], "line-opacity": 0.9 },
    });

    // Rutas probables: el grosor y la opacidad son la probabilidad; la más probable encima.
    m.addSource("rutas", { type: "geojson", data: fc([]) });
    const ancho: mapboxgl.ExpressionSpecification = ["+", 1.5, ["*", 10, ["get", "p"]]];
    m.addLayer({
      id: "rutas-casco",
      type: "line",
      source: "rutas",
      layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["get", "p"] },
      paint: { "line-emissive-strength": 1, "line-color": "#000", "line-width": ["+", ancho, 3], "line-opacity": 0.6 },
    });
    m.addLayer({
      id: "rutas",
      type: "line",
      source: "rutas",
      layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["get", "p"] },
      paint: { "line-emissive-strength": 1, "line-color": ROJO, "line-width": ancho, "line-opacity": ["+", 0.35, ["*", 0.65, ["get", "p"]]] },
    });

    // Tramos sin cobertura: punteado dorado sobre la ruta.
    m.addSource("sin-cobertura", { type: "geojson", data: fc([]) });
    m.addLayer({
      id: "sin-cobertura",
      type: "line",
      source: "sin-cobertura",
      layout: { "line-cap": "round" },
      paint: { "line-emissive-strength": 1, "line-color": ORO, "line-width": 3, "line-dasharray": [0.4, 1.8] },
    });

    // Lo recorrido entre avistamientos (lo que el sistema sabe), fino y blanco.
    m.addSource("recorrida", { type: "geojson", data: fc([]) });
    m.addLayer({
      id: "recorrida",
      type: "line",
      source: "recorrida",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-emissive-strength": 1, "line-color": "#fff", "line-width": 1.5, "line-opacity": 0.8 },
    });
    // Salidas candidatas (#17): apagadas hasta que el operador use el interruptor.
    dibujarSalidas(m);
  }
  const fuente = (id: string) => m.getSource(id) as mapboxgl.GeoJSONSource;
  fuente("zona").setData(
    fc(
      e.zona
        ? [
            ...[...e.zona.isocronas].sort((a, b) => b.minutos - a.minutos).map((i) => poligono(i.poligono, { minutos: i.minutos, alcanzable: false })),
            poligono(e.zona.area_alcanzable, { alcanzable: true }),
          ]
        : [],
    ),
  );
  fuente("unidades-ruta").setData(fc(e.propuestas.filter((p) => p.ruta.length > 1).map((p) => linea(p.ruta, { color: colorDe(p.central) }))));
  fuente("sin-cobertura").setData(fc(e.tramos_sin_cobertura.filter((t) => t.tramo.length > 1).map((t) => linea(t.tramo, { ruta: t.ruta }))));
  fuente("recorrida").setData(fc(e.escenario.ruta.recorrida.length > 1 ? [linea(e.escenario.ruta.recorrida)] : []));
  animarRutas(e.rutas);
}

/** Cambia el grosor de las rutas de la probabilidad anterior a la nueva en ~0,6 s. */
let animacion = 0;
function animarRutas(rutas: Ruta[]) {
  if (!mapa?.getSource("rutas")) return;
  const fuente = mapa.getSource("rutas") as mapboxgl.GeoJSONSource;
  const desde = new Map(rutas.map((r) => [r.id, probDibujada.get(r.id) ?? r.probabilidad]));
  const pintar = (t: number) => {
    fuente.setData(
      fc(
        rutas.map((r) => {
          const p = desde.get(r.id)! + (r.probabilidad - desde.get(r.id)!) * t;
          probDibujada.set(r.id, p);
          return linea(r.linea, { id: r.id, p });
        }),
      ),
    );
  };
  cancelAnimationFrame(animacion);
  const cambia = rutas.some((r) => Math.abs(desde.get(r.id)! - r.probabilidad) > 0.001);
  if (!cambia || menosMovimiento()) return pintar(1);
  const inicio = performance.now();
  const paso = (ahora: number) => {
    const t = Math.min(1, (ahora - inicio) / 600);
    pintar(1 - (1 - t) ** 3);
    if (t < 1) animacion = requestAnimationFrame(paso);
  };
  animacion = requestAnimationFrame(paso);
}

function popup(cont: HTMLElement, offset = 14) {
  return new mapboxgl.Popup({ offset, closeButton: false, maxWidth: "260px" }).setDOMContent(cont);
}

/** Pone, mueve o quita los marcadores HTML de una colección según `ids`. */
function sincronizar<T>(
  coleccion: Map<string, mapboxgl.Marker>,
  items: T[],
  id: (x: T) => string,
  crear: (x: T) => mapboxgl.Marker,
  actualizar: (m: mapboxgl.Marker, x: T) => void,
) {
  const vigentes = new Set(items.map(id));
  for (const [k, m] of coleccion) if (!vigentes.has(k)) (m.remove(), coleccion.delete(k));
  for (const x of items) {
    const m = coleccion.get(id(x));
    if (m) actualizar(m, x);
    else coleccion.set(id(x), crear(x).addTo(mapa!));
  }
}

/** Mueve un marcador con una animación corta (o de golpe, con menos movimiento). */
function mover(m: mapboxgl.Marker, a: LngLat) {
  const de = m.getLngLat();
  if (menosMovimiento() || (Math.abs(de.lng - a[0]) < 1e-7 && Math.abs(de.lat - a[1]) < 1e-7)) return void m.setLngLat(a);
  const inicio = performance.now();
  const paso = (ahora: number) => {
    const t = Math.min(1, (ahora - inicio) / 700);
    const k = 1 - (1 - t) ** 3;
    m.setLngLat([de.lng + (a[0] - de.lng) * k, de.lat + (a[1] - de.lat) * k]);
    if (t < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

/** Elemento de un marcador: Mapbox pone sus clases en el elemento; las nuestras van en un hijo. */
function caja(hijo: HTMLElement): HTMLElement {
  const el = document.createElement("div");
  el.append(hijo);
  return el;
}

function dibujarMarcadores(e: Estado) {
  if (!mapa) return;
  const textoSenal = new Map(e.bitacora.filter((b) => b.tipo === "senal" && b.senal).map((b) => [b.senal!, b.texto]));
  const propuestaDe = new Map(e.propuestas.map((p) => [p.id, p]));

  // Etiqueta de cada ruta en su salida: "R1 45 %".
  sincronizar(
    marcadores.rutas,
    e.rutas,
    (r) => r.id,
    (r) => {
      const el = document.createElement("div");
      el.className = "etiqueta ruta";
      const c = caja(el);
      c.style.zIndex = "3"; // sobre las unidades
      return new mapboxgl.Marker({ element: c, anchor: "bottom", offset: [0, -6] }).setLngLat([r.salida.lon, r.salida.lat]);
    },
    () => {},
  );
  for (const r of e.rutas) {
    const m = marcadores.rutas.get(r.id)!;
    const el = m.getElement().firstElementChild as HTMLElement;
    el.innerHTML = "";
    const p = document.createElement("b");
    p.textContent = pct(r.probabilidad);
    el.append(`${r.id} `, p);
    m.setLngLat([r.salida.lon, r.salida.lat]);
    m.setPopup(popup(contenidoPopup(`${r.id} · ${pct(r.probabilidad)} · hacia ${r.hacia}`, `${r.minutos.toLocaleString("es-CL")} min · ${(r.metros / 1000).toLocaleString("es-CL", { maximumFractionDigits: 1 })} km`, r.explicacion)));
  }

  // Patrullas con el color de su fuerza. Simuladas (lo dice el popup y la leyenda fija).
  sincronizar(
    marcadores.patrullas,
    e.patrullas,
    (p) => p.id,
    (p) => {
      const el = document.createElement("div");
      el.className = "etiqueta unidad";
      el.textContent = p.id;
      el.style.setProperty("--fuerza", colorDe(p.central));
      return new mapboxgl.Marker({ element: caja(el) }).setLngLat([p.lng, p.lat]);
    },
    (m, p) => mover(m, [p.lng, p.lat]),
  );
  for (const p of e.patrullas) {
    const m = marcadores.patrullas.get(p.id)!;
    const el = m.getElement().firstElementChild as HTMLElement;
    el.classList.toggle("ocupada", p.estado !== "disponible");
    el.classList.toggle("propuesta", p.propuesta != null);
    const prop = p.propuesta ? propuestaDe.get(p.propuesta) : undefined;
    const alcance = p.jurisdiccion === "region" ? "sin límite comunal" : `solo ${capital(p.jurisdiccion)}`;
    m.setPopup(
      popup(
        contenidoPopup(
          `${p.id} · ${p.central_nombre}`,
          `${capital(p.tipo)} · ${p.estado === "disponible" ? "disponible" : "ocupada"} · ${alcance}`,
          prop ? `Propuesta pendiente: ${ROL[prop.rol] ?? prop.rol} en ${prop.destino.nombre}` : "Sin propuesta",
          "Posición reportada",
        ),
      ),
    );
  }

  // Avistamientos: una etiqueta con la hora por señal con lugar; la última resaltada.
  const conLugar = e.senales.filter((s) => s.lng != null && s.lat != null);
  const ultima = conLugar[conLugar.length - 1]?.id;
  sincronizar(
    marcadores.senales,
    conLugar,
    (s) => s.id,
    (s) => {
      const el = document.createElement("div");
      el.className = "etiqueta avistamiento";
      el.textContent = s.hora;
      return new mapboxgl.Marker({ element: caja(el), anchor: "top", offset: [0, 8] })
        .setLngLat([s.lng!, s.lat!])
        .setPopup(popup(contenidoPopup(`${s.hora} · ${TIPO_SENAL[s.tipo] ?? capital(s.tipo)}`, textoSenal.get(s.id) ? `«${textoSenal.get(s.id)}»` : (s.lugar ?? ""), s.fuente)));
    },
    () => {},
  );
  for (const [id, m] of marcadores.senales) m.getElement().firstElementChild?.classList.toggle("ultimo", id === ultima);

  // Intercepciones: con unidad, cuadro blanco con la unidad y su margen; sin unidad, candidata.
  sincronizar(
    marcadores.intercepciones,
    e.intercepciones,
    (i) => `${i.id}-${i.unidad ?? ""}`,
    (i) => {
      const cuadro = document.createElement("div");
      cuadro.className = `intercepcion${i.unidad ? "" : " candidata"}`;
      let el: HTMLElement = cuadro;
      if (i.unidad) {
        el = document.createElement("div");
        el.className = "intercepcion-etiqueta";
        const t = document.createElement("div");
        t.className = "etiqueta sin-fuerza";
        t.textContent = i.margen != null ? `${i.unidad} · margen ${duracion(i.margen)}` : i.unidad;
        el.append(cuadro, t);
      }
      const lineas = [`El auto llegaría en ${duracion(i.eta_auto)}`];
      if (i.unidad && i.eta_unidad != null) lineas.push(`${i.unidad} llega en ${duracion(i.eta_unidad)}${i.margen != null ? `: ${duracion(i.margen)} antes` : ""}`);
      else lineas.push("Sin unidad asignada");
      return new mapboxgl.Marker({ element: caja(el), anchor: i.unidad ? "left" : "center", offset: i.unidad ? [-5, 0] : [0, 0] })
        .setLngLat([i.lon, i.lat])
        .setPopup(popup(contenidoPopup(`Intercepción en ${i.ruta}`, ...lineas)));
    },
    () => {},
  );

  // Posición estimada del auto (calculada por el motor, no la real).
  if (e.posicion_estimada) {
    const a: LngLat = [e.posicion_estimada.lon, e.posicion_estimada.lat];
    if (!marcadores.estimada) {
      const el = document.createElement("div");
      el.className = "estimada";
      el.setAttribute("aria-label", "Posición estimada del auto");
      marcadores.estimada = new mapboxgl.Marker({ element: caja(el) }).setLngLat(a).addTo(mapa);
    } else mover(marcadores.estimada, a);
    marcadores.estimada.setPopup(popup(contenidoPopup("Posición estimada del auto", e.zona?.resumen ?? "Calculada con las señales hasta esta hora.")));
  } else if (marcadores.estimada) {
    marcadores.estimada.remove();
    marcadores.estimada = undefined;
  }
}

// ---------- línea de tiempo ----------

function dibujarTiempo(e: Estado) {
  tiempo.replaceChildren();
  e.escenario.horas.forEach((h, i) => {
    if (i) {
      const paso = document.createElement("span");
      paso.className = "paso";
      paso.setAttribute("aria-hidden", "true");
      tiempo.append(paso);
    }
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = h;
    const actual = h === e.hora;
    b.setAttribute("aria-current", String(actual));
    b.title = actual ? `El caso a las ${h}` : `Ver el caso a las ${h}`;
    if (!actual) b.addEventListener("click", () => void irA(h));
    tiempo.append(b);
  });
}

/** Avanza o retrocede a otra hora: vuelve a llamar estado_caso y le cuenta al modelo qué se ve. */
async function irA(hora: string) {
  if (cargando) return;
  cargando = true;
  tiempo.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    const r = await app.callServerTool({ name: "estado_caso", arguments: { hora } });
    if (r.isError || !r.structuredContent) return avisar(textoDeError(r));
    render(r.structuredContent as unknown as Estado);
    await app
      .updateModelContext({ content: [{ type: "text", text: `El operador movió el panel del caso a las ${hora}. Lo que ve es la salida de estado_caso con hora "${hora}".` }] })
      .catch(() => {});
  } catch (error) {
    console.error("caso:", error);
    avisar("No se pudo cargar esa hora.");
  } finally {
    cargando = false;
    tiempo.querySelectorAll("button").forEach((b) => (b.disabled = false));
  }
}

// ---------- pie ----------

function grupo(titulo: string): HTMLElement {
  const h = document.createElement("h3");
  h.className = "pie-grupo";
  h.textContent = titulo;
  return h;
}

function botonAccion(clase: "confirmar" | "cambiar" | "frenar", texto: string, pregunta: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `accion ${clase}`;
  b.innerHTML = ICONOS[clase];
  b.append(texto);
  b.title = `Enviar al agente: ${pregunta}`;
  b.addEventListener("click", () => void preguntar(app, pregunta));
  return b;
}

/** Una opción de cambio (unidad → punto) con su ETA y margen. */
interface OpcionCambio {
  unidad: string;
  punto: string;
  eta_unidad_s: number;
  eta_auto_s: number | null;
  margen_s: number | null;
  eta_fuente: "matriz" | "linea_recta";
  punto_nombre?: string;
}

/**
 * Cambiar: pide las opciones al agente (otra unidad u otro punto, con ETA y margen recalculados)
 * y las muestra inline. Elegir una opción le pregunta al agente que confirme el cambio.
 */
function botonCambiar(p: Propuesta): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "accion cambiar";
  b.innerHTML = ICONOS.cambiar;
  b.append("Cambiar");
  b.title = `Cambiar la propuesta ${p.id}: otras opciones`;
  b.addEventListener("click", () => void mostrarOpciones(p, b));
  return b;
}

async function mostrarOpciones(p: Propuesta, boton: HTMLButtonElement) {
  const original = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Calculando…";
  try {
    const r = await app.callServerTool({
      name: "decidir_propuesta",
      arguments: {
        confirmado_por_operador: true,
        central: p.central,
        propuesta_id: p.id,
        resultado: "cambiar",
      },
    });
    if (r.isError || !r.structuredContent) {
      avisar(textoDeError(r));
      boton.disabled = false;
      boton.textContent = original ?? "Cambiar";
      return;
    }
    const opciones = (r.structuredContent as { alternativas?: { opciones?: OpcionCambio[] } }).alternativas?.opciones ?? [];
    if (!opciones.length) {
      avisar("No hay otras unidades ni puntos para esa propuesta.");
      boton.disabled = false;
      boton.textContent = original ?? "Cambiar";
      return;
    }
    mostrarOpcionesInline(p, opciones, boton);
  } catch (error) {
    console.error("caso:", error);
    avisar("No se pudo cargar las opciones.");
    boton.disabled = false;
    boton.textContent = original ?? "Cambiar";
  }
}

/** Muestra las opciones inline: una por unidad y punto, con su ETA y margen. */
function mostrarOpcionesInline(p: Propuesta, opciones: OpcionCambio[], boton: HTMLButtonElement) {
  const acciones = boton.parentElement;
  if (!acciones) return;
  acciones.replaceChildren();
  const lista = document.createElement("ul");
  lista.className = "opciones-cambio";
  for (const o of opciones) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "opcion";
    b.textContent = `${o.unidad} → ${o.punto_nombre ?? o.punto} · llega en ${duracion(o.eta_unidad_s)}${o.margen_s != null ? ` · margen ${duracion(o.margen_s)}` : ""}`;
    b.title = `Cambiar la propuesta ${p.id}: ${o.unidad} → ${o.punto_nombre ?? o.punto} (ETA ${duracion(o.eta_unidad_s)}${o.margen_s != null ? `, margen ${duracion(o.margen_s)}` : ""})`;
    b.addEventListener("click", () => void preguntar(app, `Quiero cambiar la propuesta ${p.id}: ${o.unidad} → ${o.punto} (cambio_unidad ${o.unidad}, cambio_punto ${o.punto}). Confirmo el cambio.`));
    li.append(b);
    lista.append(li);
  }
  const cancelar = document.createElement("button");
  cancelar.type = "button";
  cancelar.className = "accion";
  cancelar.textContent = "Cancelar";
  cancelar.addEventListener("click", () => {
    acciones.replaceChildren(boton);
    boton.disabled = false;
    boton.textContent = "Cambiar";
  });
  acciones.append(lista, cancelar);
}

/** Una propuesta: unidad, qué hace, cuándo llega, el motivo y Confirmar o Cambiar (o Frenar o Cambiar en la ventana de veto). */
function tarjetaPropuesta(p: Propuesta): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "propuesta";
  const cab = document.createElement("div");
  cab.className = "cabeza";
  const tipo = document.createElement("span");
  tipo.className = "tipo";
  const cuadro = document.createElement("span");
  cuadro.className = "muestra fuerza";
  cuadro.style.setProperty("--fuerza", colorDe(p.central));
  tipo.append(cuadro, `${p.unidad} ${ROL[p.rol] ?? p.rol}`);
  const detalle = document.createElement("span");
  detalle.className = "detalle";
  detalle.textContent = `${p.central_nombre} · ${p.destino.nombre}`;
  const cuando = document.createElement("span");
  cuando.className = "cuando";
  const veto = p.autonomia === "veto" || p.cuenta_regresiva_s != null;
  cuando.textContent = veto && p.cuenta_regresiva_s != null ? `se despacha en ${p.cuenta_regresiva_s} s` : `llega en ${duracion(p.eta_s)}${p.margen_s != null ? ` · margen ${duracion(p.margen_s)}` : ""}`;
  cab.append(tipo, detalle, cuando);
  const motivo = document.createElement("p");
  motivo.className = "motivo";
  motivo.textContent = p.motivo;
  const acciones = document.createElement("div");
  acciones.className = "acciones";
  const que = `${p.unidad} (${p.central_nombre}) ${ROL[p.rol] ?? p.rol} en ${p.destino.nombre}`;
  if (veto) {
    acciones.append(
      botonAccion("frenar", "Frenar", `Freno la propuesta ${p.id} (${que}): no se ejecuta.`),
      botonCambiar(p),
    );
  } else {
    acciones.append(
      botonAccion("confirmar", "Confirmar", `Confirmo la propuesta ${p.id}: ${que}.`),
      botonCambiar(p),
    );
  }
  li.append(cab, motivo, acciones);
  return li;
}

function dibujarPie(e: Estado) {
  marco.titulo.textContent = e.incidente ? `${e.incidente.tipo} · ${e.incidente.lugar ?? capital(e.incidente.comuna ?? "")}` : e.escenario.nombre;
  const scroll = marco.cuerpo.scrollTop;
  const partes: HTMLElement[] = [];

  // Propuestas, agrupadas por central (cada central decide las suyas).
  if (e.propuestas.length) {
    partes.push(grupo(`Propuestas · pendientes de aprobación`));
    const ol = document.createElement("ol");
    ol.className = "pie-lista";
    const porCentral = [...e.propuestas].sort((a, b) => a.central_nombre.localeCompare(b.central_nombre));
    ol.append(...porCentral.map(tarjetaPropuesta));
    partes.push(ol);
  }
  if (e.centrales_a_sumar.length) {
    partes.push(grupo("Centrales que deberían estar"));
    const ol = document.createElement("ol");
    ol.className = "pie-lista";
    for (const c of e.centrales_a_sumar) {
      const cuadro = document.createElement("span");
      cuadro.className = "muestra fuerza";
      cuadro.style.setProperty("--fuerza", colorDe(c.central));
      const li = fila(app, { icono: cuadro, tipo: c.nombre, clase: "doble" }, `¿Por qué hay que sumar a ${c.nombre} al caso?`);
      const exp = document.createElement("span");
      exp.className = "detalle explicacion";
      exp.textContent = c.motivo;
      li.firstElementChild!.append(exp);
      ol.append(li);
    }
    partes.push(ol);
  }

  // Rutas probables con la explicación de cada probabilidad.
  if (e.rutas.length) {
    partes.push(grupo("Rutas probables"));
    const ol = document.createElement("ol");
    ol.className = "pie-lista";
    for (const r of [...e.rutas].sort((a, b) => b.probabilidad - a.probabilidad)) {
      const cambio = Math.round(r.probabilidad * 100) - Math.round(r.probabilidad_inicial * 100);
      const li = fila(
        app,
        {
          tipo: r.id,
          detalle: `hacia ${r.hacia} · ${r.minutos.toLocaleString("es-CL")} min`,
          cuando: cambio ? `${cambio > 0 ? "+" : ""}${cambio} pts desde la llamada` : undefined,
          clase: "doble",
        },
        `¿Por qué la ruta ${r.id} hacia ${r.hacia} tiene ${pct(r.probabilidad)}?`,
      );
      const b = li.firstElementChild!;
      const prob = document.createElement("span");
      prob.className = "prob";
      prob.textContent = pct(r.probabilidad);
      b.querySelector(".tipo")!.append(" ", prob);
      const exp = document.createElement("span");
      exp.className = "detalle explicacion";
      exp.textContent = r.explicacion;
      b.append(exp);
      ol.append(li);
    }
    partes.push(ol);
  }

  // Bitácora: lo último primero.
  if (e.bitacora.length) {
    partes.push(grupo("Bitácora"));
    const ol = document.createElement("ol");
    ol.className = "pie-lista";
    const etiqueta = (b: Entrada) =>
      b.tipo === "senal" ? (TIPO_SENAL[e.senales.find((s) => s.id === b.senal)?.tipo ?? ""] ?? "Señal") : b.tipo === "motor" ? "Motor" : "Plan";
    for (const b of [...e.bitacora].reverse()) {
      const li = fila(app, { tipo: b.hora, detalle: `${etiqueta(b)} · ${b.lugar ?? b.fuente}`, clase: "doble" });
      const exp = document.createElement("span");
      exp.className = "detalle explicacion";
      exp.textContent = b.texto;
      li.firstElementChild!.append(exp);
      ol.append(li);
    }
    partes.push(ol);
  }
  marco.cuerpo.replaceChildren(...partes);
  marco.marcarVacio(partes.length === 0);
  marco.cuerpo.scrollTop = scroll;
}

// ---------- render ----------

function render(e: Estado) {
  caso = e;
  notaPlan(e);
  dibujarTiempo(e);
  dibujarPie(e);
  if (!mapa) crearMapa(e);
  dibujarCapas();
  dibujarMarcadores(e);
}

app.addEventListener("toolresult", (resultado) => {
  if (resultado.isError || !resultado.structuredContent) {
    avisar(textoDeError(resultado));
    return;
  }
  try {
    render(resultado.structuredContent as unknown as Estado);
  } catch (error) {
    console.error("caso:", error);
    avisar("No se pudo dibujar el mapa.");
  }
});
app.addEventListener("hostcontextchanged", aplicarFuentes);

prepararInterruptorSalidas();
await prepararMapbox();
await app.connect();
aplicarFuentes(app.getHostContext());
