// Tarjeta "durante" con incidentes en vivo. Dos preguntas:
// - ciudad (`ver_ciudad`): ¿cómo está la ciudad ahora? Gran Santiago, comunas en alerta y los 3
//   incidentes abiertos más graves. Solo llamadas reales a la central.
// - lugar (`mostrar_incidentes` con `lugar`): ¿qué pasa cerca de X? Radio del lugar (500 m o el
//   del barrio), lo más grave cerca y las cifras de Carabineros de la comuna. Solo llamadas reales.
// Se actualiza sola cada pocos segundos llamando a la misma tool. Las dos usan el marco común
// (lib/marco.ts): hora arriba, pie con el título y la lista; un clic en una fila le pregunta al
// agente (sendMessage).
// Encima, las patrullas del mundo vivo (simuladas, incidentes-patrullas.ts): se asignan a mano desde
// el popup de cada llamada o solas con el botón del robot, junto al de volver al norte; al tocar un
// incidente se dibuja la ruta de su patrulla.
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl, { prepararMapbox } from "./lib/mapbox";
import { ESTILO_MAPBOX, FUENTE_MAPA, capaEdificios, configBase } from "./lib/estilo";
import {
  $,
  aplicarFuentes,
  crearApp,
  esHecho,
  esSosafe,
  esLlamada,
  fila,
  type Gravedad,
  hace,
  ESTADOS,
  GRAVEDADES,
  horaCorta,
  iconoDe,
  type Incidente,
  seguirTamano,
  Marcadores,
  textoDeError,
  token,
} from "./lib/tarjeta";
import { armarMarco, encajarPopups, conectarNorte, OPCIONES_MAPA } from "./lib/marco";
import { ICONOS } from "./lib/iconos";
import { PatrullasEnMapa } from "./incidentes-patrullas";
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
  /** Reportes de vecinos en SoSafe (ver_ciudad y mostrar_incidentes). */
  sosafe_en_mapa?: Incidente[];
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

const marco = armarMarco({ icono: "escudo", enVivo: true, abrir: "Ver los incidentes", cerrar: "Ocultar los incidentes" });
const lista = document.createElement("ol");
lista.className = "pie-lista";
lista.setAttribute("aria-label", "Incidentes");
marco.cuerpo.append(lista);

// Asignación automática de patrullas: junto al botón de volver al norte.
const botonAuto = document.createElement("button");
botonAuto.type = "button";
botonAuto.id = "asignar";
botonAuto.className = "asignar";
botonAuto.innerHTML = ICONOS.robot;
marco.pie.querySelector("#norte")!.after(botonAuto);
const patrullas = new PatrullasEnMapa(app, {
  boton: botonAuto,
  margenes: () => ({ top: marco.arriba.offsetTop + marco.arriba.offsetHeight + 24, bottom: marco.pie.offsetHeight + 30 }),
});
let ultimo: Resultado | undefined;
/** Todo lo que va al mapa como incidente: llamadas, prensa y SoSafe. */
const enMapa = (r: Resultado) => [...patrullas.marcar(r.incidentes), ...(r.hechos_en_mapa ?? []), ...patrullas.marcar(r.sosafe_en_mapa ?? [])];
/** Automático: las llamadas y los reportes de SoSafe de la ventana de la tarjeta (no los de hace un día). */
const revisarAuto = () =>
  ultimo && void patrullas.revisarAuto([...ultimo.incidentes, ...(ultimo.sosafe_en_mapa ?? [])], Date.parse(ultimo.generado_en) - minutos * 60_000);
/** En la lista de la ciudad: los reportes de SoSafe de las últimas horas, los graves primero. */
const HORAS_SOSAFE_LISTA = 3;
const SOSAFE_EN_LISTA = 5;
patrullas.alCambiarAuto = revisarAuto;
// Cuando llega una patrulla, su llamada queda resuelta: el marcador y el popup lo dicen.
patrullas.alResolver = () => ultimo && marcadores?.sincronizar(enMapa(ultimo));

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
  const tapado = marco.pie.offsetHeight + 12;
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
    ...OPCIONES_MAPA,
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
    marco.alCambiar(reencuadrar);
  }
  if (import.meta.env.DEV) (window as unknown as { mapa?: mapboxgl.Map }).mapa = mapa; // para depurar en la vitrina
  conectarNorte(mapa);
  encajarPopups(mapa);
  marcadores = new Marcadores(mapa, { alTocar: (i, extra, popup) => patrullas.tocar(i, extra, popup) });
  mapa.on("error", (ev) => console.error("mapbox:", ev.error?.message ?? ev));
  mapa.on("style.load", () => {
    estiloListo = true;
    dibujarLimites();
    dibujarFoco();
    dibujarAlertas();
    if (mapa) patrullas.conectar(mapa);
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

/** Límites de todas las comunas: borde blanco fino, para ver dónde termina cada una. Va antes que
 * las alertas y el foco, que quedan encima. */
function dibujarLimites() {
  if (!mapa || !estiloListo || mapa.getSource("limites")) return;
  mapa.addSource("limites", { type: "geojson", data: limites });
  mapa.addLayer({
    id: "limites-borde",
    type: "line",
    slot: "middle",
    source: "limites",
    paint: { "line-emissive-strength": 1, "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.55 },
  });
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

/** Ciudad: las comunas en alerta y los incidentes abiertos más graves. */
function listaCiudad(r: Resultado) {
  const filas: HTMLLIElement[] = [];
  if (alertas.length) {
    filas.push(
      fila(
        app,
        { tipo: "Alerta", detalle: `${alertas.map((a) => `${a.comuna} ${a.abiertos}`).join(" · ")} abiertos`, clase: "alerta" },
        `¿Qué está pasando en ${alertas[0].comuna} ahora?`,
      ),
    );
  }
  const ahora = Date.parse(r.generado_en);
  for (const i of r.mas_graves ?? []) {
    filas.push(
      fila(
        app,
        {
          punto: i.gravedad,
          icono: iconoDe(i),
          tipo: i.tipo,
          detalle: esLlamada(i) ? `${i.comuna} · llamada real` : i.comuna,
          cuando: hace(i.reportado_en, ahora),
          fecha: i.reportado_en,
        },
        `¿Qué más pasa cerca del ${i.tipo.toLowerCase()} en ${i.comuna}? (${i.lng.toFixed(5)},${i.lat.toFixed(5)})`,
      ),
    );
  }
  // SoSafe: lo que reportan los vecinos ahora (señal temprana; se le puede mandar una patrulla).
  const desde = ahora - HORAS_SOSAFE_LISTA * 3_600_000;
  const vecinos = patrullas
    .marcar(r.sosafe_en_mapa ?? [])
    .filter((i) => i.estado !== "cerrado" && Date.parse(i.reportado_en) >= desde)
    .sort((a, b) => GRAVEDADES.indexOf(a.gravedad) - GRAVEDADES.indexOf(b.gravedad) || Date.parse(b.reportado_en) - Date.parse(a.reportado_en))
    .slice(0, SOSAFE_EN_LISTA);
  for (const i of vecinos) {
    filas.push(
      fila(
        app,
        { punto: i.gravedad, icono: iconoDe(i), tipo: i.tipo, detalle: `${i.comuna} · SoSafe`, cuando: hace(i.reportado_en, ahora), fecha: i.reportado_en },
        `¿Qué dice el reporte de SoSafe ${i.id} (${i.tipo}, ${i.comuna})? ¿Mando una patrulla?`,
      ),
    );
  }
  lista.replaceChildren(...filas);
  marco.marcarVacio(filas.length === 0);
  // Sin leyenda ni línea de fuente en el mapa: la gravedad se lee en el color y la fuente en el ícono.
  marco.nota.textContent = filas.length ? "" : `Sin incidentes abiertos en los últimos ${r.ventana_minutos} min.`;
}

/** Lugar: todos los incidentes dentro del círculo, del más grave al más leve y, a igual gravedad, el más reciente primero. */
function listaLugar(r: Resultado, f: Foco) {
  const scroll = marco.cuerpo.scrollTop; // se actualiza cada pocos segundos: no saltar al inicio
  // Llamadas primero, después lo publicado en prensa; dentro de cada una, por gravedad y hora.
  const enZona = [...r.incidentes, ...(r.hechos_en_mapa ?? []), ...(r.sosafe_en_mapa ?? [])]
    .filter((i) => (i.distancia_m ?? Infinity) <= f.radio_m)
    .sort((a, b) => Number(esLlamada(b)) - Number(esLlamada(a)) || GRAVEDADES.indexOf(a.gravedad) - GRAVEDADES.indexOf(b.gravedad) || Date.parse(b.reportado_en) - Date.parse(a.reportado_en));
  lista.replaceChildren(
    ...enZona.map((i) =>
      fila(
        app,
        {
          punto: i.gravedad,
          icono: iconoDe(i),
          tipo: i.tipo,
          detalle: `a ${Math.round(i.distancia_m ?? 0)} m · ${esHecho(i) ? "en prensa, sin verificar" : esSosafe(i) ? "SoSafe" : ESTADOS[i.estado]}`,
          // Lo de prensa puede ser de días atrás: fecha y no solo hora.
          cuando: (esHecho(i) || esSosafe(i) ? diaCorto : horaCorta).format(new Date(i.reportado_en)),
          fecha: i.reportado_en,
          clase: i.estado === "cerrado" ? "cerrado" : undefined,
        },
        esHecho(i)
          ? `¿Qué se sabe de "${i.titulo ?? i.tipo}" (${i.comuna})?`
          : esSosafe(i)
          ? `¿Qué dice el reporte de SoSafe ${i.id} (${i.tipo}, ${i.comuna})?`
          : `¿Qué más se sabe del ${i.tipo.toLowerCase()} a ${Math.round(i.distancia_m ?? 0)} m de ${f.nombre}? (${i.lng.toFixed(5)},${i.lat.toFixed(5)})`,
      ),
    ),
  );
  marco.marcarVacio(enZona.length === 0);
  marco.cuerpo.scrollTop = scroll;
}

function render(r: Resultado) {
  // El primer resultado trae el nombre del lugar; las actualizaciones piden por coordenadas.
  if (r.foco) foco = { ...r.foco, nombre: foco?.nombre ?? r.foco.nombre };
  if (r.cifras_reales) cifras = r.cifras_reales;
  alertas = r.alertas ?? [];
  marco.hora.textContent = horaCorta.format(new Date(r.generado_en));
  if (foco) {
    $("mapa").setAttribute("aria-label", `Incidentes cerca de ${foco.nombre}`);
    marco.titulo.textContent = `Incidentes en ${foco.nombre}`;
    listaLugar(r, foco); // antes de crear el mapa: el encuadre mide el pie
  } else {
    $("mapa").setAttribute("aria-label", "Incidentes abiertos en la ciudad");
    marco.titulo.textContent = alertas.length ? `Incidentes abiertos · ${alertas.length === 1 ? "1 comuna" : `${alertas.length} comunas`} en alerta` : "Incidentes abiertos en la ciudad";
    listaCiudad(r);
  }
  if (!mapa) crearMapa();
  marcadores?.sincronizar(enMapa(r));
  if (!foco) dibujarAlertas();
  ultimo = r;
  revisarAuto();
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
  patrullas.empezar();
});
app.addEventListener("hostcontextchanged", aplicarFuentes);

// Antes de conectar: decide si Mapbox puede usar workers en este host (ver lib/mapbox.ts).
await prepararMapbox();
await app.connect();
aplicarFuentes(app.getHostContext());
