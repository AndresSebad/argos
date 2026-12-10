"use client";

// Mapa de Argos. React entrega los datos; aquí se sincronizan las capas GeoJSON (setData) y los
// marcadores HTML (comparados por id). Mapbox se carga en el navegador: necesita `window`.
//
// Movimiento con intención: las patrullas se deslizan entre lecturas (interpolación lineal), la
// misión de cada patrulla despachada se ve como un trazo de su color que fluye al destino, y la
// cámara sigue al caso cuando su caja crece (rutas, patrullas con misión), salvo que el operador
// haya movido el mapa.

import type { ExpressionSpecification, GeoJSONSource, Map as MapaMapbox, Marker, MapMouseEvent, Popup } from "mapbox-gl";
import { useEffect, useRef, useState } from "react";

import {
  asignadasDelCaso,
  type Coleccion,
  cajaCaso,
  calorGeo,
  claseMovil,
  colorCentral,
  detalleCalor,
  duracion,
  ESTADO_UNIDAD_TEXTO,
  favoritaDe,
  giroReciente,
  type IncidenteVista,
  NIVEL_TEXTO,
  nombreCentral,
  porcentaje,
  puntoRotulo,
  recorridoGeo,
  rutasCasoGeo,
  rutasCiudadGeo,
  sosafeGeo,
  sospechosoDe,
  textoFuenteSenal,
  textoGiro,
  textoVelocidad,
  tramosGeo,
  VACIA,
  zonaGeo,
} from "@/argos/adaptadores";
import { type CamaraMapa, camarasDelCaso, intentosDelCaso, type TarjetaCaptura, tarjetaCaptura, tituloIntento } from "@/argos/captura";
import { COLOR, COMUNAS_D23, configBase, ESTILO_MAPBOX, FUENTE_MAPA, registrarFuentesMapa, VISTA_INICIAL } from "@/argos/estilo";
import comunas from "@/argos/geo/comunas.json";
import type { CamaraTablero, CentralId, GiroRuta, IntentoCaso, MovilPublico, ReporteSosafe, VistaCaso } from "@/argos/tipos";
import { nombreUnidad, siglaUnidad } from "@/argos/unidades";

import "./mapa.css";

const TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? "";

/** Bajo este zoom la ficha de patrulla queda solo como cuadro de color (sin sigla). */
const ZOOM_SIN_SIGLA = 11.5;
/** Zoom máximo del encuadre del caso: se ve el barrio y las rutas a la vez. */
const ZOOM_CASO = 14;
/** Margen del encuadre: arriba deja la leyenda; a la derecha, los controles del mapa. */
const MARGEN_ENCUADRE = { top: 90, bottom: 50, left: 50, right: 70 };
/** Dos fichas de patrulla a menos de esto (px) se separan en vertical. */
const SEPARACION_PX = 20;

export interface Foco {
  id: string;
  lng: number;
  lat: number;
  titulo: string;
  detalle: string;
}

interface Props {
  vista: "ciudad" | "caso";
  incidentes: IncidenteVista[];
  moviles: MovilPublico[];
  /** Cámaras fijas: siempre a la vista; en el caso, las que vieron el auto se destacan con la hora. */
  camaras: CamaraTablero[];
  sosafe: ReporteSosafe[];
  verSosafe: boolean;
  /** Códigos de comuna con alertas de vigías activas. */
  alertas: string[];
  caso: VistaCaso | null;
  /** Capa de calor del caso (hechos recientes cerca, #26). */
  verCalor: boolean;
  foco: Foco | null;
  alAbrirCaso: (id: string) => void;
}

type LngLat = [number, number];

/** Metros entre dos puntos (aproximación equirectangular, sobra para < 50 km). */
function metros(a: LngLat, b: LngLat): number {
  const x = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180)) * 111_320;
  const y = (b[1] - a[1]) * 110_540;
  return Math.hypot(x, y);
}

interface Tramo {
  desde: LngLat;
  hacia: LngLat;
  t0: number;
  dur: number;
}

/**
 * Marcadores HTML comparados por id: agrega, mueve o quita. Las clases van en un hijo (Mapbox pisa
 * las del elemento). Con `animar`, el cambio de posición se interpola en `dur` ms (lineal); un salto
 * de más de 1 km se aplica directo.
 */
class Marcadores<T extends { id: string; lng: number; lat: number }> {
  private actuales = new Map<string, { marcador: Marker; hijo: HTMLElement; desplazamiento: number }>();
  private tramos = new Map<string, Tramo>();
  private cuadro = 0;
  /** Se llama en cada cuadro mientras algo se mueve (para los trazos que salen de la patrulla). */
  alMover?: () => void;

  constructor(
    private crear: (lngLat: LngLat, el: HTMLElement) => Marker,
    private pintar: (hijo: HTMLElement, dato: T) => void,
    private alClic?: (dato: T) => void,
    /** El offset con que se crea el marcador: despejar lo corre desde aquí. */
    private base: [number, number] = [0, 0],
  ) {}

  sincronizar(datos: readonly T[], mapa: MapaMapbox, animarMs = 0) {
    const vistos = new Set<string>();
    const ahora = performance.now();
    let mover = false;
    for (const d of datos) {
      vistos.add(d.id);
      const hacia: LngLat = [d.lng, d.lat];
      let m = this.actuales.get(d.id);
      if (!m) {
        const el = document.createElement("div");
        const hijo = document.createElement("div");
        el.appendChild(hijo);
        m = { marcador: this.crear(hacia, el).addTo(mapa), hijo, desplazamiento: 0 };
        this.actuales.set(d.id, m);
        this.tramos.set(d.id, { desde: hacia, hacia, t0: ahora, dur: 0 });
      } else {
        const t = this.tramos.get(d.id);
        if (!t || t.hacia[0] !== hacia[0] || t.hacia[1] !== hacia[1]) {
          const desde = this.posicion(d.id, ahora) ?? hacia;
          const dur = animarMs > 0 && metros(desde, hacia) <= 1000 ? animarMs : 0;
          this.tramos.set(d.id, { desde, hacia, t0: ahora, dur });
          if (dur === 0) m.marcador.setLngLat(hacia);
          else mover = true;
        }
      }
      this.pintar(m.hijo, d);
      if (this.alClic) {
        const clic = this.alClic;
        m.hijo.onclick = (e) => {
          e.stopPropagation();
          clic(d);
        };
      }
    }
    for (const [id, m] of this.actuales) {
      if (!vistos.has(id)) {
        m.marcador.remove();
        this.actuales.delete(id);
        this.tramos.delete(id);
      }
    }
    if (mover) this.animar();
  }

  /** Posición dibujada ahora (la interpolada), o null si no existe. */
  posicion(id: string, ahora = performance.now()): LngLat | null {
    const t = this.tramos.get(id);
    if (!t) return null;
    const f = t.dur > 0 ? Math.min(1, (ahora - t.t0) / t.dur) : 1;
    return [t.desde[0] + (t.hacia[0] - t.desde[0]) * f, t.desde[1] + (t.hacia[1] - t.desde[1]) * f];
  }

  private animar() {
    if (this.cuadro) return;
    const paso = () => {
      const ahora = performance.now();
      let siguen = false;
      for (const [id, t] of this.tramos) {
        if (t.dur === 0) continue;
        const m = this.actuales.get(id);
        const p = this.posicion(id, ahora);
        if (m && p) m.marcador.setLngLat(p);
        if (ahora - t.t0 < t.dur) siguen = true;
        else t.dur = 0;
      }
      this.alMover?.();
      this.cuadro = siguen ? requestAnimationFrame(paso) : 0;
    };
    this.cuadro = requestAnimationFrame(paso);
  }

  /** Las fichas en pantalla, para despejar textos que se tocan (ver `despejar`). */
  fichas(): Ficha[] {
    return [...this.actuales.keys()].sort().map((id) => {
      const m = this.actuales.get(id)!;
      return {
        caja: () => {
          const r = m.hijo.getBoundingClientRect();
          return { izq: r.left, der: r.right, arr: r.top - m.desplazamiento, aba: r.bottom - m.desplazamiento };
        },
        mover: (dy: number) => {
          if (dy === m.desplazamiento) return;
          m.desplazamiento = dy;
          m.marcador.setOffset([this.base[0], this.base[1] + dy]);
        },
      };
    });
  }

  vaciar() {
    for (const m of this.actuales.values()) m.marcador.remove();
    this.actuales.clear();
    this.tramos.clear();
  }

  detener() {
    if (this.cuadro) cancelAnimationFrame(this.cuadro);
    this.cuadro = 0;
  }
}

interface Ficha {
  caja: () => { izq: number; der: number; arr: number; aba: number };
  mover: (dy: number) => void;
}

/**
 * Despeja los textos del mapa: cada ficha que choca con una ya puesta se corre en vertical (abajo,
 * arriba, más abajo…). El orden es fijo (patrullas, intercepciones, rótulos de ruta; dentro de cada
 * grupo, por id), así que la misma ficha se corre siempre y no salta entre lecturas.
 */
function despejar(grupos: readonly { fichas(): Ficha[] }[]) {
  type Caja = ReturnType<Ficha["caja"]>;
  const puestas: Caja[] = [];
  const choca = (c: Caja, dy: number) =>
    puestas.some((q) => c.izq < q.der + 2 && c.der > q.izq - 2 && c.arr + dy < q.aba + 2 && c.aba + dy > q.arr - 2);
  for (const g of grupos) {
    for (const f of g.fichas()) {
      const c = f.caja();
      const alto = Math.max(SEPARACION_PX, c.aba - c.arr + 3);
      let dy = 0;
      for (let k = 1; k <= 8 && choca(c, dy); k++) dy = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * alto;
      puestas.push({ ...c, arr: c.arr + dy, aba: c.aba + dy });
      f.mover(dy);
    }
  }
}

/** Corre los textos que se tocan: primero patrullas, después intercepciones y rótulos de ruta. */
function despejarTextos(c: { unidades: { fichas(): Ficha[] }; puntos: { fichas(): Ficha[] }; rotulos: { fichas(): Ficha[] } } | null) {
  if (c) despejar([c.unidades, c.puntos, c.rotulos]);
}

type Unidad = {
  id: string;
  central: string;
  lng: number;
  lat: number;
  estado: string;
  en_plan: boolean;
  en_escena: boolean;
  mision: boolean;
  /** Despachada a este caso (vista del caso): ficha destacada con su velocidad. */
  en_caso: boolean;
  /** La unidad de contacto: va detrás del auto. */
  siguiendo: boolean;
  velocidad_kmh: number | null;
};
type FichaSospechoso = { id: string; lng: number; lat: number; hora: string; fuente: string | null; kmh: number | null };
type Punto = VistaCaso["puntos"][number] & { lng: number; central: CentralId | null };
type SalidaSinUnidad = { id: string; lng: number; lat: number; detalle: string };
type Rotulo = { id: string; lng: number; lat: number; texto: string; favorita: boolean };
type Cierre = { id: string; lng: number; lat: number; titulo: string; unidad: string | null; tarjeta: TarjetaCaptura | null };
/** Lo que publica D2 en la vista del caso. Puede faltar con un hack-agents anterior. */
type FinalCaso = { resultado: "atrapado" | "escapado"; hora: string; unidad: string | null; central: CentralId | null; lat: number; lon: number };
/** `ruta`: lo que le falta por calles (del servidor); sin ella, el trazo va recto al destino. */
type Mision = { unidad: string; central: CentralId; destino: LngLat; ruta: LngLat[] | null };

const MEDIO = "middle";

/** Pasos del trazo de misión: el hueco avanza y el trazo parece fluir hacia el destino. */
const PASOS_TRAZO: number[][] = [
  [0, 0.5, 1.5],
  [0.25, 0.5, 1.25],
  [0.5, 0.5, 1],
  [0.75, 0.5, 0.75],
  [1, 0.5, 0.5],
  [1.25, 0.5, 0.25],
  [1.5, 0.5, 0],
  [0, 0.25, 0.5, 1.25],
];

/**
 * Rutas predichas (A3): la favorita (la más probable) va destacada, punteada larga y con halo; las
 * demás, rojo tenue punteado. Lo visto (recorrido) es la única línea roja continua. Con el caso
 * cerrado, todas bajan.
 */
const RUTAS_ABIERTO = { alternativas: 0.45, favorita: 1, halo: 0.22 } as const;
const RUTAS_CERRADO = { alternativas: 0.12, favorita: 0.15, halo: 0 } as const;
const ANCHO_FAVORITA = 4.5;
/**
 * Cuánto dura el trazo fantasma de la favorita anterior y el chip que explica el giro. El chip se
 * ve mientras la vista del caso (hora del servidor) esté a menos de CHIP_GIRO_S del giro.
 */
const FANTASMA_MS = 4000;
const CHIP_GIRO_S = 12;
const ES_FAVORITA: ExpressionSpecification = ["==", ["get", "favorita"], true];
const NO_FAVORITA: ExpressionSpecification = ["!=", ["get", "favorita"], true];

/** Fuentes y capas propias. Idempotente: se llama en cada `style.load`. */
function agregarCapas(m: MapaMapbox) {
  const fuente = (id: string, datos: unknown = VACIA) => {
    if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: datos as Coleccion });
  };
  const capa = (def: Parameters<MapaMapbox["addLayer"]>[0]) => {
    if (!m.getLayer(def.id)) m.addLayer({ slot: MEDIO, ...def } as Parameters<MapaMapbox["addLayer"]>[0]);
  };

  fuente("comunas", comunas);
  fuente("calor");
  fuente("zona");
  fuente("tramos");
  fuente("rutas-caso");
  fuente("ruta-fantasma");
  fuente("recorrido");
  fuente("rutas-vivas");
  fuente("sosafe");
  fuente("misiones");
  fuente("destinos");

  // Puntos calientes del caso (#26): calor de un solo tono (oro) bajo todo lo demás. El mapa base
  // sigue monocromo; el color es solo de la capa. De cerca, un punto por coordenada con su detalle.
  capa({
    id: "calor",
    type: "heatmap",
    source: "calor",
    maxzoom: 16,
    paint: {
      "heatmap-weight": ["interpolate", ["linear"], ["get", "n"], 1, 0.6, 5, 1],
      "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 11, 1.6, 15, 2.6],
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 11, 20, 15, 40],
      "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0.75, 16, 0.25],
      "heatmap-color": [
        "interpolate",
        ["linear"],
        ["heatmap-density"],
        0,
        "rgba(240, 183, 38, 0)",
        0.2,
        "rgba(240, 183, 38, 0.3)",
        0.5,
        "rgba(240, 183, 38, 0.5)",
        0.8,
        "rgba(240, 183, 38, 0.7)",
        1,
        "rgba(255, 214, 102, 0.8)",
      ],
    },
  });
  capa({
    id: "calor-punto",
    type: "circle",
    source: "calor",
    minzoom: 13.5,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["get", "n"], 1, 3, 5, 6],
      "circle-color": COLOR.oro,
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 13.5, 0, 14.5, 0.85],
      "circle-stroke-width": 0.5,
      "circle-stroke-color": COLOR.fondo,
      "circle-emissive-strength": 1,
    },
  });
  capa({ id: "zona-area", type: "fill", source: "zona", paint: { "fill-color": COLOR.azul, "fill-opacity": 0.07, "fill-emissive-strength": 1 } });
  capa({
    id: "zona-borde",
    type: "line",
    source: "zona",
    paint: { "line-color": COLOR.azul, "line-width": 1, "line-opacity": 0.6, "line-dasharray": [2, 2], "line-emissive-strength": 1 },
  });
  capa({
    id: "alertas-area",
    type: "fill",
    source: "comunas",
    filter: ["in", ["get", "id"], ["literal", []]],
    paint: { "fill-color": COLOR.rojo, "fill-opacity": 0.1, "fill-emissive-strength": 1 },
  });
  capa({
    id: "comunas-borde",
    type: "line",
    source: "comunas",
    filter: ["in", ["get", "id"], ["literal", COMUNAS_D23]],
    paint: { "line-color": COLOR.borde, "line-width": 1.5, "line-opacity": 0.8, "line-emissive-strength": 1 },
  });
  capa({
    id: "alertas-borde",
    type: "line",
    source: "comunas",
    filter: ["in", ["get", "id"], ["literal", []]],
    paint: { "line-color": COLOR.rojo, "line-width": 1.5, "line-emissive-strength": 1 },
  });
  capa({
    id: "tramos",
    type: "line",
    source: "tramos",
    paint: { "line-color": COLOR.naranjo, "line-width": 6, "line-opacity": 0.35, "line-emissive-strength": 1 },
  });
  // Alternativas: rojo tenue punteado, más fino cuanto menos probable.
  capa({
    id: "rutas-caso",
    type: "line",
    source: "rutas-caso",
    filter: NO_FAVORITA,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": COLOR.rojo,
      "line-width": ["interpolate", ["linear"], ["get", "peso"], 0, 1.2, 1, 2.4],
      "line-opacity": RUTAS_ABIERTO.alternativas,
      "line-opacity-transition": { duration: 800 },
      "line-dasharray": [1.2, 2],
      "line-emissive-strength": 1,
    },
  });
  // La favorita anterior, unos segundos después de un giro: gris claro que se apaga.
  capa({
    id: "ruta-fantasma",
    type: "line",
    source: "ruta-fantasma",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": COLOR.baja,
      "line-width": 3,
      "line-opacity": 0,
      "line-dasharray": [1, 1.6],
      "line-emissive-strength": 1,
    },
  });
  // La favorita: halo difuso debajo y trazo punteado largo encima (no continuo: continuo es lo visto).
  capa({
    id: "ruta-favorita-halo",
    type: "line",
    source: "rutas-caso",
    filter: ES_FAVORITA,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": COLOR.rojo,
      "line-width": 13,
      "line-blur": 7,
      "line-opacity": RUTAS_ABIERTO.halo,
      "line-opacity-transition": { duration: 800 },
      "line-emissive-strength": 1,
    },
  });
  capa({
    id: "ruta-favorita",
    type: "line",
    source: "rutas-caso",
    filter: ES_FAVORITA,
    layout: { "line-cap": "butt", "line-join": "round" },
    paint: {
      "line-color": COLOR.rojo,
      "line-width": ANCHO_FAVORITA,
      "line-opacity": RUTAS_ABIERTO.favorita,
      "line-opacity-transition": { duration: 800 },
      "line-dasharray": [2.4, 1],
      "line-emissive-strength": 1,
    },
  });
  capa({
    id: "recorrido",
    type: "line",
    source: "recorrido",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": COLOR.rojo, "line-width": 4, "line-emissive-strength": 1, "line-color-transition": { duration: 800 } },
  });
  // Misión de cada patrulla despachada: trazo fino del color de su central, de la patrulla al destino.
  capa({
    id: "misiones",
    type: "line",
    source: "misiones",
    layout: { "line-cap": "butt", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": 2,
      "line-opacity": 0.9,
      "line-dasharray": PASOS_TRAZO[0],
      "line-emissive-strength": 1,
    },
  });
  capa({
    id: "destinos",
    type: "circle",
    source: "destinos",
    paint: {
      "circle-radius": 9,
      "circle-color": "rgba(0,0,0,0)",
      "circle-stroke-width": 1.5,
      "circle-stroke-color": ["get", "color"],
      "circle-stroke-opacity": 0.85,
      "circle-emissive-strength": 1,
    },
  });
  capa({
    id: "rutas-vivas",
    type: "line",
    source: "rutas-vivas",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": COLOR.rojo,
      "line-width": 2.5,
      "line-opacity": ["+", 0.4, ["*", 0.6, ["get", "p"]]],
      "line-dasharray": [1.5, 1.5],
      "line-emissive-strength": 1,
    },
  });
  capa({
    id: "sosafe",
    type: "circle",
    source: "sosafe",
    paint: {
      // Anillo hueco: reporte ciudadano sin verificar (los incidentes van rellenos).
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3.5, 15, 6],
      "circle-color": COLOR.fondo,
      "circle-opacity": 0.8,
      "circle-stroke-width": 1.5,
      "circle-stroke-color": ["match", ["get", "gravedad"], "alta", COLOR.alta, "media", COLOR.media, COLOR.baja],
      "circle-emissive-strength": 1,
    },
  });
}


function fijar(m: MapaMapbox, id: string, datos: Coleccion) {
  (m.getSource(id) as GeoJSONSource | undefined)?.setData(datos as Parameters<GeoJSONSource["setData"]>[0]);
}

/** "3:10" (minutos:segundos), para rótulos cortos con cifras tabulares. */
function reloj(segundos: number): string {
  const s = Math.max(0, Math.round(Math.abs(segundos)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Patrullas despachadas y su destino. Cuenta lo ejecutado: propuestas confirmadas o cambiadas (por
 * el operador o por el sistema al vencer la ventana de veto, D32). Si se cambió, manda `cambio_a`
 * (otra unidad u otro punto). Nada pendiente ni frenado: eso diría que la patrulla salió antes de
 * tiempo. Solo las unidades que siguen en camino (asignada o en_ruta) y mientras el caso sigue en curso.
 */
function misionesDe(c: VistaCaso): Mision[] {
  // Con el caso resuelto o cerrado ya no hay misión que mostrar.
  const final = (c as VistaCaso & { final?: FinalCaso | null }).final;
  if (c.resultado != null || final != null || c.incidente.estado === "cerrado") return [];
  const porUnidad = new Map<string, Mision>();
  for (const p of c.propuestas) {
    if (!p.unidad || p.accion === "aviso.enviar") continue;
    if (p.estado !== "confirmada" && p.estado !== "cambiada") continue;
    porUnidad.set(p.unidad, { unidad: p.unidad, central: p.central, destino: [p.destino.lon, p.destino.lat], ruta: null });
  }
  for (const d of c.decisiones) {
    if (!d.cambio_a || d.resultado === "frenada" || d.resultado === "rechazada") continue;
    const original = c.propuestas.find((p) => p.id === d.propuesta_id);
    if (original?.unidad) porUnidad.delete(original.unidad);
    porUnidad.set(d.cambio_a.unidad, { unidad: d.cambio_a.unidad, central: d.central, destino: [d.cambio_a.destino.lon, d.cambio_a.destino.lat], ruta: null });
  }
  const porId = new Map(c.unidades.map((u) => [u.id, u] as const));
  return [...porUnidad.values()].flatMap((m) => {
    const u = porId.get(m.unidad);
    // La que lo sigue va detrás del auto: no tiene un destino fijo que dibujar.
    if ((u?.estado !== "en_ruta" && u?.estado !== "asignada") || u.siguiendo) return [];
    const ruta = u.ruta_mision && u.ruta_mision.length > 1 ? (u.ruta_mision as LngLat[]) : null;
    return [{ ...m, ruta }];
  });
}

/** Dónde cerró el caso. Con `final` (D2), su punto; si no, la unidad que quedó en escena; si no, lo último visto. */
function cierreDe(c: VistaCaso): Cierre | null {
  const final = (c as VistaCaso & { final?: FinalCaso | null }).final ?? null;
  const resultado = final?.resultado ?? c.resultado;
  if (resultado !== "atrapado") return null;
  const unidadId = final?.unidad ?? null;
  const quien = unidadId ? `${nombreUnidad(unidadId)} · ` : "";
  const tarjeta = tarjetaCaptura(c as VistaCaso & { final?: FinalCaso | null });
  if (final && Number.isFinite(final.lat) && Number.isFinite(final.lon)) {
    return { id: "cierre", lng: final.lon, lat: final.lat, titulo: `${quien}Atrapado a las ${final.hora.slice(11, 16)}`, unidad: unidadId, tarjeta };
  }
  const enEscena = c.unidades.find((u) => (unidadId ? u.id === unidadId : u.en_plan && u.estado === "ocupada"));
  if (enEscena) return { id: "cierre", lng: enEscena.lon, lat: enEscena.lat, titulo: `${nombreUnidad(enEscena.id)} · Atrapado`, unidad: enEscena.id, tarjeta };
  const ultimo = c.recorrido[c.recorrido.length - 1];
  return ultimo ? { id: "cierre", lng: ultimo[0], lat: ultimo[1], titulo: `${quien}Atrapado (cerca del último punto visto)`, unidad: unidadId, tarjeta } : null;
}

/** Caja del encuadre: rutas, zona, recorrido (cajaCaso) más puntos de intercepción y patrullas con misión. */
function cajaEncuadre(c: VistaCaso, misiones: readonly Mision[]): [LngLat, LngLat] | null {
  const base = cajaCaso(c);
  const extra: LngLat[] = [
    ...c.puntos.map((p) => [p.lon, p.lat] as LngLat),
    ...misiones.flatMap((m) => {
      const u = c.unidades.find((x) => x.id === m.unidad);
      return u ? [[u.lon, u.lat] as LngLat, m.destino] : [m.destino];
    }),
  ];
  if (c.ultimo_avistamiento) extra.push([c.ultimo_avistamiento.lon, c.ultimo_avistamiento.lat]);
  let [o, s, e, n] = base ? [base[0][0], base[0][1], base[1][0], base[1][1]] : [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of extra) {
    o = Math.min(o, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return Number.isFinite(o) ? [[o, s], [e, n]] : null;
}

/** La caja `b` cabe en `a` (con una tolerancia de unos 50 m). */
function contiene(a: [LngLat, LngLat], b: [LngLat, LngLat]): boolean {
  const t = 0.0005;
  return b[0][0] >= a[0][0] - t && b[0][1] >= a[0][1] - t && b[1][0] <= a[1][0] + t && b[1][1] <= a[1][1] + t;
}

/** Origen del caso para el primer encuadre: lo último visto o la primera señal con punto. */
function origenDe(c: VistaCaso): LngLat | null {
  if (c.ultimo_avistamiento) return [c.ultimo_avistamiento.lon, c.ultimo_avistamiento.lat];
  if (c.recorrido.length) return c.recorrido[c.recorrido.length - 1];
  const s = c.senales.find((x) => x.lat != null && x.lon != null);
  return s ? [s.lon!, s.lat!] : null;
}

export function MapaArgos(props: Props) {
  const contenedor = useRef<HTMLDivElement>(null);
  const mapa = useRef<MapaMapbox | null>(null);
  const mapbox = useRef<typeof import("mapbox-gl").default | null>(null);
  const capas = useRef<{
    incidentes: Marcadores<IncidenteVista & { lng: number; lat: number }>;
    unidades: Marcadores<Unidad>;
    puntos: Marcadores<Punto>;
    salidas: Marcadores<SalidaSinUnidad>;
    rotulos: Marcadores<Rotulo>;
    auto: Marcadores<FichaSospechoso>;
    cierre: Marcadores<Cierre>;
    camaras: Marcadores<CamaraMapa & { lng: number }>;
    intentos: Marcadores<IntentoCaso & { id: string; lng: number; lat: number }>;
  } | null>(null);
  const popup = useRef<Popup | null>(null);
  /** Encuadre del caso: con qué clave y qué caja se encuadró por última vez. */
  const encuadre = useRef<{ id: string; clave: string | null; caja: [LngLat, LngLat] | null } | null>(null);
  /** El operador arrastró o hizo zoom: la cámara deja de seguir al caso hasta cambiar de caso. */
  const usuarioMovio = useRef(false);
  /** Misiones vigentes (para el trazo que sale de la posición interpolada) y el estado previo de cada unidad. */
  const misiones = useRef<Mision[]>([]);
  const destinoPrevio = useRef(new Map<string, Mision>());
  /** Última lectura de patrullas (para que el deslizamiento dure lo que tarda la próxima). */
  const lectura = useRef<{ dato: unknown; t: number; dur: number }>({ dato: null, t: 0, dur: 2000 });
  const alAbrir = useRef(props.alAbrirCaso);
  /** Último giro de la favorita ya mostrado ("incidente:hora") y los timers de su efecto. */
  const giroVisto = useRef<string | null>(null);
  const timersGiro = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [listo, setListo] = useState(false);

  const [fallo, setFallo] = useState<string | null>(null);
  const sinToken = !TOKEN.startsWith("pk.");

  useEffect(() => {
    alAbrir.current = props.alAbrirCaso;
  }, [props.alAbrirCaso]);

  // Los timers del giro (fantasma, chip) no sobreviven al mapa.
  useEffect(() => {
    const timers = timersGiro.current;
    return () => {
      for (const t of timers.splice(0)) clearTimeout(t);
    };
  }, []);

  // Crear el mapa una sola vez.
  useEffect(() => {
    if (sinToken || !contenedor.current) return;
    let cancelado = false;
    let pasoTrazo = 0;
    let reloj80: ReturnType<typeof setInterval> | null = null;
    registrarFuentesMapa();
    import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelado || !contenedor.current) return;
      mapbox.current = mapboxgl;
      mapboxgl.accessToken = TOKEN;
      const m = new mapboxgl.Map({
        container: contenedor.current,
        style: ESTILO_MAPBOX,
        config: configBase({ show3dObjects: false }),
        localFontFamily: FUENTE_MAPA,
        center: VISTA_INICIAL.center,
        zoom: VISTA_INICIAL.zoom,
        attributionControl: false,
        language: "es",
      });
      m.addControl(new mapboxgl.NavigationControl({ showCompass: true, visualizePitch: true }), "bottom-right");
      m.addControl(new mapboxgl.AttributionControl({ compact: true }), "bottom-right");
      const marcador = (opciones: ConstructorParameters<typeof mapboxgl.Marker>[0]) => (lngLat: LngLat, el: HTMLElement) =>
        new mapboxgl.Marker({ element: el, ...opciones }).setLngLat(lngLat);
      const unidades = new Marcadores<Unidad>(marcador({}), (hijo, u) => {
        hijo.className = `patrulla ${claseMovil(u.estado)}${u.en_plan || u.en_caso ? "" : " fuera-plan"}${u.en_escena ? " en-escena" : ""}${u.mision ? " con-destino" : ""}${u.en_caso ? " en-caso" : ""}${u.siguiendo ? " siguiendo" : ""}`;
        hijo.style.setProperty("--central", colorCentral(u.central));
        const kmh = textoVelocidad(u.velocidad_kmh);
        hijo.textContent = u.en_caso && kmh ? `${siglaUnidad(u.id)} · ${kmh}` : siglaUnidad(u.id);
        hijo.title = `${nombreUnidad(u.id)} (${u.id}) · ${nombreCentral(u.central)} · ${ESTADO_UNIDAD_TEXTO[u.estado] ?? u.estado}${kmh ? ` · ${kmh}` : ""}${u.siguiendo ? " · lo sigue" : u.en_caso ? " · asignada a este caso" : ""}`;
      });
      capas.current = {
        incidentes: new Marcadores(
          marcador({}),
          (hijo, i) => {
            hijo.className = `marcador ${i.nivel} vivo${i.estado === "cerrado" ? " cerrado" : ""}${i.estado === "nuevo" ? " nuevo" : ""}`;
            hijo.title = `${i.tipo} · ${i.comuna} · ${NIVEL_TEXTO[i.nivel]} · abre el caso`;
          },
          (i) => alAbrir.current(i.id),
        ),
        unidades,
        puntos: new Marcadores(
          marcador({ anchor: "left", offset: [-5, 0] }),
          (hijo, p) => {
          const antes = p.margen_s == null ? null : p.margen_s >= 0;
          hijo.className = "punto-intercepcion con-unidad";
          if (p.central) hijo.style.setProperty("--central", colorCentral(p.central));
          const sigla = siglaUnidad(p.unidad ?? "");
          hijo.textContent =
            p.margen_s != null ? `${sigla} llega ${reloj(p.margen_s)} ${antes ? "antes" : "después"}` : `${sigla} llega en ${reloj(p.eta_unidad_s ?? 0)}`;
          hijo.title = `Punto de intercepción en ${p.ruta}: ${nombreUnidad(p.unidad ?? "")} llega en ${duracion(p.eta_unidad_s)}, el auto en ${duracion(p.eta_auto_s)}`;
          },
          undefined,
          [-5, 0],
        ),
        salidas: new Marcadores(marcador({}), (hijo, s) => {
          hijo.className = "salida-sin-unidad";
          hijo.title = s.detalle;
        }),
        rotulos: new Marcadores(
          marcador({ anchor: "left", offset: [6, 0] }),
          (hijo, r) => {
            hijo.className = `rotulo-ruta${r.favorita ? " favorita" : ""}`;
            hijo.textContent = r.texto;
            hijo.title = r.favorita ? "La ruta más probable según el motor" : "Ruta alternativa";
          },
          undefined,
          [6, 0],
        ),
        auto: new Marcadores(marcador({}), (hijo, a) => {
          hijo.className = "auto";
          const visto = `visto ${a.hora.slice(11, 19)}${a.fuente ? ` (${textoFuenteSenal(a.fuente)})` : ""}`;
          const kmh = a.kmh != null ? ` · ~${a.kmh} km/h` : "";
          hijo.innerHTML = "";
          const punto = document.createElement("span");
          punto.className = "auto-punto";
          const rotulo = document.createElement("span");
          rotulo.className = "auto-rotulo";
          const b = document.createElement("b");
          b.textContent = "SOSPECHOSO";
          rotulo.append(b, ` ${visto}${kmh}`);
          hijo.append(punto, rotulo);
          hijo.title = `Auto sospechoso: último avistamiento a las ${a.hora.slice(11, 19)}${a.fuente ? ` por ${textoFuenteSenal(a.fuente)}` : ""}. Es lo visto, no su posición de ahora.${a.kmh != null ? ` Velocidad estimada por el motor: ${a.kmh} km/h.` : ""}`;
        }),
        // Tarjeta de captura sobre su punto: anclada abajo, el centro del punto cae en el lugar.
        cierre: new Marcadores(marcador({ anchor: "bottom", offset: [0, 7] }), (hijo, c) => pintarCaptura(hijo, c), undefined, [0, 7]),
        // Cámara anclada abajo (el ícono en el cruce); si vio el auto, su tarjeta sale por encima.
        camaras: new Marcadores(marcador({ anchor: "bottom", offset: [0, 9] }), (hijo, c) => pintarCamara(hijo, c), undefined, [0, 9]),
        // Intento fallido: tarjeta naranja sobre el punto donde la patrulla lo tuvo de frente.
        intentos: new Marcadores(marcador({ anchor: "bottom", offset: [0, 5] }), (hijo, i) => pintarIntento(hijo, i), undefined, [0, 5]),
      };

      // El trazo de misión sale de donde se dibuja la patrulla (interpolada), no de la última lectura.
      let ultimoTrazo = 0;
      unidades.alMover = () => {
        const ahora = performance.now();
        if (ahora - ultimoTrazo < 90) return;
        ultimoTrazo = ahora;
        fijar(m, "misiones", trazosMision(misiones.current, unidades));
      };

      m.on("style.load", () => {
        agregarCapas(m);
        setListo(true);
      });
      m.on("error", (e) => {
        const texto = (e as { error?: { message?: string; status?: number } }).error;
        if (texto?.status === 401 || texto?.status === 403) setFallo("Mapbox rechazó el token: el mapa queda sin fondo.");
        else console.warn("mapbox", texto?.message);
      });
      // Solo lo que hace la persona (con originalEvent) apaga el seguimiento; los easeTo propios no.
      const marcarUsuario = (e: object) => {
        if ((e as { originalEvent?: unknown }).originalEvent) usuarioMovio.current = true;
      };
      m.on("dragstart", marcarUsuario);
      m.on("zoomstart", marcarUsuario);
      m.on("rotatestart", marcarUsuario);
      m.on("pitchstart", marcarUsuario);
      // Fichas sin sigla de lejos, y separadas cuando se tocan.
      const ajustarFichas = () => {
        contenedor.current?.classList.toggle("lejos", m.getZoom() < ZOOM_SIN_SIGLA);
        despejarTextos(capas.current);
      };
      m.on("zoom", () => contenedor.current?.classList.toggle("lejos", m.getZoom() < ZOOM_SIN_SIGLA));
      m.on("moveend", ajustarFichas);
      ajustarFichas();
      // El trazo de misión fluye hacia el destino (un paso cada 80 ms).
      reloj80 = setInterval(() => {
        if (!m.getLayer("misiones") || misiones.current.length === 0) return;
        pasoTrazo = (pasoTrazo + 1) % PASOS_TRAZO.length;
        m.setPaintProperty("misiones", "line-dasharray", PASOS_TRAZO[pasoTrazo]);
      }, 80);

      const verReporte = (e: MapMouseEvent) => {
        const f = m.queryRenderedFeatures(e.point, { layers: ["sosafe"] })[0] as unknown as
          | { geometry: { type: string; coordinates: LngLat }; properties: { tipo: string; texto: string } }
          | undefined;
        if (!f || f.geometry.type !== "Point") return;
        const p = f.properties;
        popup.current?.remove();
        popup.current = new mapboxgl.Popup({ closeButton: false, maxWidth: "260px" })
          .setLngLat(f.geometry.coordinates)
          .setDOMContent(contenidoPopup(p.tipo, `${p.texto || "Sin texto"} · SoSafe, no verificado`))
          .addTo(m);
      };
      m.on("click", "sosafe", verReporte);
      m.on("click", "calor-punto", (e: MapMouseEvent) => {
        const f = m.queryRenderedFeatures(e.point, { layers: ["calor-punto"] })[0] as unknown as
          | { geometry: { type: string; coordinates: LngLat }; properties: { n: number; tipos: string; ultima: string } }
          | undefined;
        if (!f || f.geometry.type !== "Point") return;
        popup.current?.remove();
        popup.current = new mapboxgl.Popup({ closeButton: false, maxWidth: "260px" })
          .setLngLat(f.geometry.coordinates)
          .setDOMContent(contenidoPopup(f.properties.tipos || "Hecho reciente", detalleCalor(f.properties)))
          .addTo(m);
      });
      m.on("mouseenter", "calor-punto", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "calor-punto", () => (m.getCanvas().style.cursor = ""));
      m.on("mouseenter", "sosafe", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "sosafe", () => (m.getCanvas().style.cursor = ""));
      mapa.current = m;
    });
    return () => {
      cancelado = true;
      if (reloj80) clearInterval(reloj80);
      capas.current?.unidades.detener();
      capas.current = null;
      mapa.current?.remove();
      mapa.current = null;
    };
  }, [sinToken]);

  const { vista, incidentes, moviles, camaras, sosafe, verSosafe, alertas, caso, verCalor, foco } = props;

  // Capas de la ciudad.
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    const ciudad = vista === "ciudad";
    fijar(m, "rutas-vivas", ciudad ? rutasCiudadGeo(incidentes) : VACIA);
    fijar(m, "sosafe", ciudad && verSosafe ? sosafeGeo(sosafe) : VACIA);
    const ids = ciudad ? alertas.map(Number) : [];
    m.setFilter("alertas-area", ["in", ["get", "id"], ["literal", ids]]);
    m.setFilter("alertas-borde", ["in", ["get", "id"], ["literal", ids]]);
    capas.current?.incidentes.sincronizar(
      ciudad ? incidentes.filter((i): i is IncidenteVista & { lng: number; lat: number } => i.lng != null && i.lat != null) : [],
      m,
    );
  }, [listo, vista, incidentes, sosafe, verSosafe, alertas]);

  // Patrullas: las del tablero en la ciudad; en el caso, las de la vista (con en_plan). Se deslizan
  // entre lecturas: la interpolación dura lo que tarda la próxima lectura.
  useEffect(() => {
    const m = mapa.current;
    const capasMapa = capas.current;
    if (!listo || !m || !capasMapa) return;
    const enCaso = vista === "caso" && caso;
    const conMision = new Set(enCaso ? misionesDe(caso).map((x) => x.unidad) : []);
    const delCaso = new Set(enCaso ? asignadasDelCaso(caso).map((u) => u.id) : []);
    // La que lo atrapó la nombra la tarjeta de captura, en su mismo punto: no se dibuja encima.
    const capturo = enCaso ? cierreDe(caso)?.unidad ?? null : null;
    const lista: Unidad[] = enCaso
      ? caso.unidades.filter((u) => u.id !== capturo).map((u) => ({
          id: u.id,
          central: u.central,
          lng: u.lon,
          lat: u.lat,
          estado: u.estado,
          en_plan: u.en_plan,
          en_escena: false,
          mision: conMision.has(u.id),
          en_caso: delCaso.has(u.id),
          siguiendo: u.siguiendo === true,
          velocidad_kmh: u.velocidad_kmh ?? null,
        }))
      : moviles.map((u) => ({
          id: u.id,
          central: u.central,
          lng: u.lon,
          lat: u.lat,
          estado: u.estado,
          en_plan: true,
          en_escena: u.en_escena,
          mision: false,
          en_caso: false,
          siguiendo: false,
          velocidad_kmh: null,
        }));
    // Duración del deslizamiento: lo que tardó la última lectura nueva (tablero o caso).
    const dato = enCaso ? caso : moviles;
    const l = lectura.current;
    if (dato !== l.dato) {
      const ahora = performance.now();
      const dur = l.t ? Math.min(6000, Math.max(800, ahora - l.t)) : l.dur;
      lectura.current = { dato, t: ahora, dur };
    }
    capasMapa.unidades.sincronizar(lista, m, lectura.current.dur * 1.05);
    despejarTextos(capas.current);
  }, [listo, vista, moviles, caso]);

  // Cámaras: siempre; en el caso, con la hora en que vieron el auto.
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    const c = vista === "caso" ? caso : null;
    capas.current?.camaras.sincronizar(
      camarasDelCaso(camaras, c).map((x) => ({ ...x, lng: x.lon })),
      m,
    );
  }, [listo, vista, caso, camaras]);

  // Capas del caso.
  useEffect(() => {
    const m = mapa.current;
    const gl = mapbox.current;
    if (!listo || !m) return;
    const c = vista === "caso" ? caso : null;
    fijar(m, "calor", c && verCalor ? calorGeo(c) : VACIA);
    fijar(m, "zona", c ? zonaGeo(c) : VACIA);
    fijar(m, "rutas-caso", c ? rutasCasoGeo(c) : VACIA);
    fijar(m, "tramos", c ? tramosGeo(c) : VACIA);
    fijar(m, "recorrido", c ? recorridoGeo(c) : VACIA);
    const capasCaso = capas.current;

    // Misiones: trazo de la patrulla al destino y anillo en el destino.
    const vigentes = c ? misionesDe(c) : [];
    misiones.current = vigentes;
    if (capasCaso) fijar(m, "misiones", trazosMision(vigentes, capasCaso.unidades));
    fijar(m, "destinos", destinosGeo(vigentes));
    // Llegada: la unidad que iba en misión pasa a ocupada → pulso en su destino.
    if (c && gl) {
      const estado = new Map(c.unidades.map((u) => [u.id, u.estado] as const));
      for (const [id, mision] of destinoPrevio.current) {
        if (!vigentes.some((v) => v.unidad === id) && estado.get(id) === "ocupada") pulsoLlegada(gl, m, mision);
      }
    }
    destinoPrevio.current = new Map(vigentes.map((v) => [v.unidad, v]));

    const cierre = c ? cierreDe(c) : null;
    // Puntos de intercepción con unidad: rótulo "CAR 2 llega 3:10 antes" con el color de su central.
    const centralDe = new Map<string, CentralId>();
    if (c) {
      for (const u of c.unidades) centralDe.set(u.id, u.central);
      for (const p of c.propuestas) if (p.unidad && !centralDe.has(p.unidad)) centralDe.set(p.unidad, p.central);
    }
    capasCaso?.puntos.sincronizar(
      c && !cierre ? c.puntos.filter((p) => p.unidad).map((p) => ({ ...p, lng: p.lon, central: centralDe.get(p.unidad!) ?? null })) : [],
      m,
    );
    // Salidas sin unidad: una por coordenada, como rombo hueco; el detalle va en el title.
    const salidas = new Map<string, SalidaSinUnidad>();
    for (const p of cierre ? [] : (c?.puntos ?? [])) {
      if (p.unidad) continue;
      const id = `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`;
      const linea = `${p.ruta}: el auto llegaría en ${duracion(p.eta_auto_s)}`;
      const s = salidas.get(id);
      if (s) s.detalle += `\n${linea}`;
      else salidas.set(id, { id, lng: p.lon, lat: p.lat, detalle: `Salida sin unidad asignada\n${linea}` });
    }
    capasCaso?.salidas.sincronizar([...salidas.values()], m);

    // Rótulos "R1 · 36 %" en un tramo propio de cada ruta (no donde se superponen); la favorita, destacada.
    const fav = c ? favoritaDe(c) : null;
    const dibujables = c ? c.rutas.filter((r) => r.polilinea.length > 1) : [];
    capasCaso?.rotulos.sincronizar(
      dibujables.map((r) => {
        const [lng, lat] = puntoRotulo(
          r.polilinea,
          dibujables.filter((x) => x.id !== r.id).map((x) => x.polilinea),
        );
        return { id: r.id, lng, lat, texto: `${r.id} · ${porcentaje(r.probabilidad)}`, favorita: r.id === fav };
      }),
      m,
    );

    // Giro de la favorita (A3): fantasma, ensanche y pulso una vez por giro (el chip va en el render).
    const giro = c?.giro_ruta ?? null;
    if (c && giro) {
      const clave = `${c.incidente_id}:${giro.hora}`;
      if (giroVisto.current !== clave) {
        giroVisto.current = clave;
        if (!cierre && giroReciente(giro, c.generado_en)) {
          efectoGiro(gl, m, giro, timersGiro.current);
        }
      }
    }
    const sospechoso = c && !cierre ? sospechosoDe(c) : null;
    capasCaso?.auto.sincronizar(sospechoso ? [{ id: "auto", ...sospechoso }] : [], m);

    capasCaso?.intentos.sincronizar(
      intentosDelCaso(c).map((i) => ({ ...i, id: `intento-${i.unidad}`, lng: i.punto[0], lat: i.punto[1] })),
      m,
    );

    // Cierre (atrapado): rombo en el punto de captura, recorrido visto en verde y rutas predichas apagadas.
    capasCaso?.cierre.sincronizar(cierre ? [cierre] : [], m);
    const op = cierre ? RUTAS_CERRADO : RUTAS_ABIERTO;
    m.setPaintProperty("rutas-caso", "line-opacity", op.alternativas);
    m.setPaintProperty("ruta-favorita", "line-opacity", op.favorita);
    m.setPaintProperty("ruta-favorita-halo", "line-opacity", op.halo);
    m.setPaintProperty("recorrido", "line-color", cierre ? COLOR.verde : COLOR.rojo);
    contenedor.current?.classList.toggle("caso-cerrado", cierre != null);
    despejarTextos(capas.current);

    // Encuadre: sigue al caso mientras su caja crece (rutas, patrullas con misión, avistamientos),
    // salvo que el operador haya movido el mapa. Al volver a la ciudad, la vista inicial.
    if (c) {
      if (encuadre.current?.id !== c.incidente_id) {
        encuadre.current = { id: c.incidente_id, clave: null, caja: null };
        usuarioMovio.current = false;
      }
      const clave = `${c.incidente_id}:${c.rutas.length}:${vigentes.length}:${c.ultimo_avistamiento?.hora ?? ""}`;
      const e = encuadre.current;
      if (clave !== e.clave && !usuarioMovio.current) {
        e.clave = clave;
        if (c.rutas.length === 0) {
          const origen = origenDe(c);
          if (origen && !e.caja) m.easeTo({ center: origen, zoom: ZOOM_CASO, pitch: 0, bearing: 0, duration: 1200 });
        } else {
          const b = cajaEncuadre(c, vigentes);
          if (b && (!e.caja || !contiene(e.caja, b))) {
            e.caja = b;
            m.fitBounds(b, { padding: MARGEN_ENCUADRE, maxZoom: ZOOM_CASO, duration: 1200, easing: suave });
          }
        }
      }
    } else if (vista === "ciudad" && encuadre.current) {
      encuadre.current = null;
      usuarioMovio.current = false;
      m.easeTo({ ...VISTA_INICIAL, pitch: 0, bearing: 0, duration: 900 });
    }
  }, [listo, vista, caso, verCalor]);

  // El popup del vuelo es de la ciudad: al abrir un caso (o volver) se cierra.
  useEffect(() => {
    popup.current?.remove();
    popup.current = null;
  }, [vista]);

  // Foco pedido desde la lista (un reporte de SoSafe).
  useEffect(() => {
    const m = mapa.current;
    const gl = mapbox.current;
    if (!listo || !m || !gl || !foco) return;
    m.flyTo({ center: [foco.lng, foco.lat], zoom: Math.max(m.getZoom(), 14.5), duration: 900 });
    popup.current?.remove();
    popup.current = new gl.Popup({ closeButton: false, maxWidth: "260px" })
      .setLngLat([foco.lng, foco.lat])
      .setDOMContent(contenidoPopup(foco.titulo, foco.detalle))
      .addTo(m);
  }, [listo, foco]);

  // Chip del giro: se deriva de la vista (sin estado propio) y se apaga solo con el tiempo del caso.
  const giroCaso = vista === "caso" && caso?.giro_ruta ? caso.giro_ruta : null;
  const chip =
    caso && giroCaso && !cierreDe(caso) && giroReciente(giroCaso, caso.generado_en, CHIP_GIRO_S)
      ? { clave: `${caso.incidente_id}:${giroCaso.hora}`, ...textoGiro(giroCaso) }
      : null;

  if (sinToken) {
    return (
      <div className="mapa sin-mapa" role="note">
        Falta el token de Mapbox: define NEXT_PUBLIC_MAPBOX_TOKEN en frontend/web/.env.local. Las listas funcionan igual.
      </div>
    );
  }
  return (
    <div className="mapa-marco">
      <div ref={contenedor} className="mapa" />
      {fallo ? <p className="aviso-mapa">{fallo}</p> : null}
      {chip ? (
        <p className="chip-giro" role="status" key={chip.clave}>
          <b>{chip.titulo}</b>
          <span>{chip.detalle}</span>
        </p>
      ) : null}
    </div>
  );
}

/** Entrada y salida suaves para la cámara. */
function suave(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/** Trazo de cada misión: de la patrulla (donde se dibuja ahora) a su destino, con el color de su central. */
function trazosMision(lista: readonly Mision[], unidades: Marcadores<Unidad>): Coleccion {
  return {
    type: "FeatureCollection",
    features: lista.flatMap((x) => {
      const desde = unidades.posicion(x.unidad);
      if (!desde || metros(desde, x.destino) < 15) return [];
      return [
        {
          type: "Feature" as const,
          properties: { unidad: x.unidad, color: colorCentral(x.central) },
          geometry: { type: "LineString" as const, coordinates: x.ruta ? desdeAqui(x.ruta, desde) : [desde, x.destino] },
        },
      ];
    }),
  };
}

function destinosGeo(lista: readonly Mision[]): Coleccion {
  return {
    type: "FeatureCollection",
    features: lista.map((x) => ({
      type: "Feature" as const,
      properties: { unidad: x.unidad, color: colorCentral(x.central) },
      geometry: { type: "Point" as const, coordinates: x.destino },
    })),
  };
}

/** Pulso de llegada en el destino: un marcador que se expande y se borra solo. */
function pulsoLlegada(gl: typeof import("mapbox-gl").default, m: MapaMapbox, x: Mision) {
  const el = document.createElement("div");
  const hijo = document.createElement("div");
  hijo.className = "pulso-llegada";
  hijo.style.setProperty("--central", colorCentral(x.central));
  el.appendChild(hijo);
  const marca = new gl.Marker({ element: el }).setLngLat(x.destino).addTo(m);
  setTimeout(() => marca.remove(), 2600);
}

/** Pulso rojo en el punto de la señal que hizo girar la predicción. */
function pulsoSenal(gl: typeof import("mapbox-gl").default, m: MapaMapbox, punto: LngLat) {
  const el = document.createElement("div");
  const hijo = document.createElement("div");
  hijo.className = "pulso-llegada pulso-senal";
  el.appendChild(hijo);
  const marca = new gl.Marker({ element: el }).setLngLat(punto).addTo(m);
  setTimeout(() => marca.remove(), 2600);
}

/**
 * Giro de la favorita (A3): la anterior queda como trazo fantasma que se apaga en unos segundos,
 * la nueva se ensancha y vuelve, y un pulso marca la señal que lo causó. Las transiciones son de
 * propiedades de pintura (setPaintProperty), que Mapbox sí anima; los datos (setData) no.
 */
function efectoGiro(gl: typeof import("mapbox-gl").default | null, m: MapaMapbox, g: GiroRuta, timers: ReturnType<typeof setTimeout>[]) {
  for (const t of timers.splice(0)) clearTimeout(t);
  fijar(m, "ruta-fantasma", {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { id: g.de.id }, geometry: { type: "LineString", coordinates: g.de.polilinea } }],
  });
  m.setPaintProperty("ruta-fantasma", "line-opacity-transition", { duration: 0 });
  m.setPaintProperty("ruta-fantasma", "line-opacity", 0.8);
  m.setPaintProperty("ruta-favorita", "line-width-transition", { duration: 0 });
  m.setPaintProperty("ruta-favorita", "line-width", ANCHO_FAVORITA * 2.2);
  timers.push(
    setTimeout(() => {
      m.setPaintProperty("ruta-favorita", "line-width-transition", { duration: 900 });
      m.setPaintProperty("ruta-favorita", "line-width", ANCHO_FAVORITA);
    }, 150),
    setTimeout(() => {
      m.setPaintProperty("ruta-fantasma", "line-opacity-transition", { duration: FANTASMA_MS - 1000 });
      m.setPaintProperty("ruta-fantasma", "line-opacity", 0);
    }, 1000),
    setTimeout(() => fijar(m, "ruta-fantasma", VACIA), FANTASMA_MS + 200),
  );
  if (gl && g.senal && g.senal.lat !== null && g.senal.lon !== null) pulsoSenal(gl, m, [g.senal.lon, g.senal.lat]);
}

function contenidoPopup(titulo: string, detalle: string): HTMLElement {
  const div = document.createElement("div");
  const t = document.createElement("strong");
  t.textContent = titulo;
  const d = document.createElement("span");
  d.textContent = detalle;
  div.append(t, d);
  return div;
}

/** Elemento con clase y texto. */
function el(etiqueta: string, clase: string, texto?: string): HTMLElement {
  const e = document.createElement(etiqueta);
  e.className = clase;
  if (texto != null) e.textContent = texto;
  return e;
}

/** Sube el marcador sobre patrullas y rótulos (las tarjetas no deben quedar tapadas). */
function alFrente(hijo: HTMLElement, z: number) {
  if (hijo.parentElement) hijo.parentElement.style.zIndex = String(z);
}

/** Tarjeta de captura sobre su punto: título y hora, quién y dónde, cifras; abajo, la punta y el punto. */
function pintarCaptura(hijo: HTMLElement, c: Cierre) {
  const t = c.tarjeta;
  const clave = JSON.stringify(t);
  hijo.title = c.titulo;
  alFrente(hijo, 6);
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = "captura";
  const tarjeta = el("div", "captura-tarjeta");
  const cabeza = el("p", "captura-titulo");
  cabeza.append(el("b", "", t?.titulo ?? "Atrapado"));
  if (t?.hora) cabeza.append(el("span", "", t.hora));
  tarjeta.append(cabeza);
  if (t?.quien) tarjeta.append(el("p", "captura-quien", t.quien));
  if (t?.como) tarjeta.append(el("p", "captura-como", t.como));
  if (t?.cifras.length) tarjeta.append(el("p", "captura-cifras", t.cifras.join(" · ")));
  hijo.replaceChildren(tarjeta, el("div", "captura-punta"), el("div", "captura-punto"));
}

const SVG_CAMARA =
  '<svg viewBox="0 0 16 12" width="14" height="11" aria-hidden="true"><rect x="0.5" y="2" width="10.5" height="8" rx="1.5" fill="currentColor"/><path d="M11.5 5 15.5 2.5v7L11.5 7z" fill="currentColor"/></svg>';

/**
 * Cámara: ícono en un cuadro. Si vio el auto del caso, roja y con una tarjeta encima: la última que
 * lo vio, con el cruce, la hora y lo que reportó; las anteriores, solo con la hora.
 */
function pintarCamara(hijo: HTMLElement, c: CamaraMapa) {
  const clave = `${c.vio ?? ""}|${c.ultima}|${c.detalle ?? ""}`;
  hijo.title = c.vio ? `Cámara ${c.nombre}: vio el auto a las ${c.vio.slice(11, 19)}` : `Cámara ${c.nombre}`;
  alFrente(hijo, c.ultima ? 5 : c.vio ? 4 : 0);
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = `camara${c.vio ? " vio" : ""}${c.ultima ? " ultima" : ""}`;
  const icono = el("div", "camara-icono");
  icono.innerHTML = SVG_CAMARA;
  if (!c.vio) {
    hijo.replaceChildren(icono);
    return;
  }
  const tarjeta = el("div", "camara-tarjeta");
  const cabeza = el("p", "camara-titulo");
  cabeza.append(el("b", "", "Cámara"), el("span", "", c.vio.slice(11, 19)));
  tarjeta.append(cabeza);
  if (c.ultima) {
    tarjeta.append(el("p", "camara-lugar", c.nombre));
    if (c.detalle) tarjeta.append(el("p", "camara-detalle", c.detalle));
  }
  hijo.replaceChildren(tarjeta, el("div", "camara-punta"), icono);
}

/**
 * La ruta por calles desde donde se dibuja la patrulla: sigue la ruta desde su vértice más cercano.
 * Así el trazo no corta cuadras mientras la ficha se desliza entre lecturas.
 */
function desdeAqui(ruta: readonly LngLat[], desde: LngLat): LngLat[] {
  let mejor = 0;
  let dmin = Infinity;
  for (let i = 0; i < ruta.length; i++) {
    const d = metros(ruta[i], desde);
    if (d < dmin) {
      dmin = d;
      mejor = i;
    }
  }
  const resto = ruta.slice(mejor + 1);
  return resto.length ? [ruta[mejor], ...resto] : [desde, ruta[ruta.length - 1]];
}

/** Intento fallido: tarjeta naranja con el resultado, la hora, qué pasó y la probabilidad que tenía. */
function pintarIntento(hijo: HTMLElement, i: IntentoCaso) {
  const clave = `${i.unidad}|${i.hora}`;
  hijo.title = `${i.texto} Probabilidad de detenerlo: ${Math.round(i.probabilidad * 100)} %.`;
  alFrente(hijo, 4);
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = `intento ${i.resultado}`;
  const tarjeta = el("div", "intento-tarjeta");
  const cabeza = el("p", "intento-titulo");
  cabeza.append(el("b", "", tituloIntento(i)), el("span", "", i.hora.slice(11, 19)));
  tarjeta.append(cabeza, el("p", "intento-texto", i.texto), el("p", "intento-prob", `Probabilidad de detenerlo: ${Math.round(i.probabilidad * 100)} %`));
  hijo.replaceChildren(tarjeta, el("div", "intento-punta"), el("div", "intento-punto"));
}
