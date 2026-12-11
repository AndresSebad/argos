"use client";

// Mapa de Argos. React entrega los datos; aquí se sincronizan las capas GeoJSON (setData) y los
// marcadores HTML (comparados por id). Mapbox se carga en el navegador: necesita `window`.
//
// Movimiento con intención: las patrullas se deslizan entre lecturas (interpolación lineal), la
// misión de cada patrulla despachada se ve como un trazo de su color que fluye al destino, y la
// cámara sigue al caso cuando su caja crece (rutas, patrullas con misión), salvo que el operador
// haya movido el mapa.

import type { ExpressionSpecification, GeoJSONSource, LayerSpecification, Map as MapaMapbox, Marker, Popup } from "mapbox-gl";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import {
  asignadasDelCaso,
  type Coleccion,
  cajaCaso,
  calorGeo,
  colorCentral,
  duracion,
  favoritaDe,
  giroReciente,
  hora,
  type IncidenteVista,
  NIVEL_TEXTO,
  porNivel,
  porcentaje,
  puntoRotulo,
  recorridoGeo,
  rutasCasoGeo,
  rutasCiudadGeo,
  sospechosoALaVista,
  sospechosoDe,
  textoFuenteSenal,
  textoVelocidad,
  tramosGeo,
  VACIA,
} from "@/argos/adaptadores";
import { type CamaraMapa, camarasDelCaso, type TarjetaCaptura, tarjetaCaptura, tituloIntento } from "@/argos/captura";
import {
  ANCHO_CASCO_CIUDAD,
  ANCHO_CASCO_RUTA,
  ANCHO_RUTA,
  ANCHO_RUTA_CIUDAD,
  anchoRutaPor,
  claseUnidad,
  colorComunaExpr,
  comunasCaso,
  horaCorta,
  leyendaMapaCaso,
  OPACIDAD_RUTA,
  origenSenal,
  popupIntercepcion,
  popupRuta,
  popupUnidad,
  RADIO_HECHO,
  rutasConRotulo,
  sumarSegundos,
  textoChipGiro,
  textoIntercepcion,
  zonaGeoMCP,
} from "@/argos/capas";
import { capaEdificios, COLOR, COMUNAS_D23, configBase, ESTILO_MAPBOX, FUENTE_MAPA, registrarFuentesMapa, VISTA_INICIAL } from "@/argos/estilo";
import comunas from "@/argos/geo/comunas.json";
import { icono } from "@/argos/iconos";
import { contenidoPopup, tarjetaIncidente, tarjetaPrensa, tarjetaSosafe } from "@/argos/tarjeta-mapa";
import type { CamaraTablero, CentralId, GiroRuta, IntentoCaso, MovilPublico, Nivel, ReporteSosafe, RutaResumen, VistaCaso } from "@/argos/tipos";
import { nombreUnidad, siglaUnidad } from "@/argos/unidades";

import { Icono } from "./icono";
import { Secuencia } from "./linea-tiempo";
import { PanelTactico } from "./panel-tactico";
import { cardinal, rumbo, rumboDelRecorrido } from "@/argos/hitos";
import { type CorteMapa, cortesDelCaso, cortesPorPunto, huecoPrincipal, type Hueco, kmhRuta, marcasTiempo, misionesDelCaso, tareaMapa, textoMarca } from "@/argos/tactico";
import { centroide, COMUNAS_SALA, conteoComunas, haceCorto } from "@/argos/ciudad";
import "./mapa.css";
import "./mapa-marco.css";
import "./mapa-tactico.css";

const TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? "";

/** Bajo este zoom la ficha de patrulla queda solo como cuadro de color (sin sigla). */
const ZOOM_SIN_SIGLA = 13;
/** Zoom máximo del encuadre del caso: se ve el barrio y las rutas a la vez. */
const ZOOM_CASO = 14;
/** Zoom de la cámara de persecución (auto a la vista) y del punto de captura: se ve la calle. */
const ZOOM_PERSECUCION = 14.8;
const ZOOM_CIERRE = 15.2;
/** Margen del encuadre: arriba deja la leyenda; a la derecha, los controles del mapa. */
const MARGEN_ENCUADRE = { top: 54, bottom: 60, left: 50, right: 70 };
/** El caso se ve de arriba y con el norte arriba, como una carta táctica. */
const INCLINACION_CASO = { pitch: 0, bearing: 0 };
/** Dos fichas de patrulla a menos de esto (px) se separan en vertical. */
const SEPARACION_PX = 20;

export interface Foco {
  id: string;
  lng: number;
  lat: number;
  titulo: string;
  detalle: string;
  /** Zoom del vuelo; sin él, el de un reporte (cerca, 14,5). */
  zoom?: number;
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
  /** Visibilidad inicial de los hechos recientes del caso. */
  verCalor: boolean;
  foco: Foco | null;
  alAbrirCaso: (id: string) => void;
}

type LngLat = [number, number];
const menosMovimiento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function contenidoFicha({ titulo, lineas }: { titulo: string; lineas: string[] }) {
  return contenidoPopup(titulo, ...lineas);
}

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
  private actuales = new Map<string, {
    marcador: Marker;
    hijo: HTMLElement;
    dato: T;
    contenido?: HTMLElement;
    desplazamiento: number;
  }>();
  private tramos = new Map<string, Tramo>();
  private cuadro = 0;
  /** Se llama en cada cuadro mientras algo se mueve (para los trazos que salen de la patrulla). */
  alMover?: () => void;

  constructor(
    private crear: (lngLat: LngLat, el: HTMLElement) => Marker,
    private pintar: (hijo: HTMLElement, dato: T) => void,
    private tarjeta: { crear: () => Popup; contenido: (dato: T) => HTMLElement },
    /** El offset con que se crea el marcador: despejar lo corre desde aquí. */
    private base: [number, number] = [0, 0],
    /**
     * Con un selector, despejar mueve solo ese rótulo (no el símbolo, que queda en su punto). Sin
     * él, mueve el marcador entero.
     */
    private rotulo: string | null = null,
    /** Con rótulo: si no lo tiene (una cámara que no vio el auto), no se mueve. */
    private soloRotulo = false,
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
        const marcador = this.crear(hacia, el);
        const registro = { marcador, hijo, dato: d, desplazamiento: 0 };
        const popup = this.tarjeta.crear();
        popup.on("open", () => {
          this.actualizarPopup(registro);
          if (document.activeElement !== el) return;
          const boton = popup.getElement()?.querySelector<HTMLButtonElement>(".popup-abrir");
          if (boton) {
            boton.focus({ preventScroll: true });
            boton.onkeydown = (e) => {
              if (e.key !== "Escape") return;
              popup.remove();
              el.focus({ preventScroll: true });
            };
          }
        });
        popup.on("close", () => el.setAttribute("aria-expanded", "false"));
        // Espacio activa el botón del marcador sin desplazar la página.
        el.addEventListener("keydown", (e) => {
          if (e.key === " ") {
            e.preventDefault();
            if (!e.repeat) marcador.togglePopup();
          } else if (e.key === "Escape" && popup.isOpen()) {
            e.stopPropagation();
            popup.remove();
          }
        });
        marcador.setPopup(popup).addTo(mapa);
        m = registro;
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
      m.dato = d;
      this.pintar(m.hijo, d);
      m.marcador.getElement().setAttribute("aria-label", m.hijo.ariaLabel || m.hijo.textContent || "Ver detalle");
      if (m.marcador.getPopup()?.isOpen()) this.actualizarPopup(m);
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

  private actualizarPopup(m: { marcador: Marker; dato: T; contenido?: HTMLElement }) {
    const contenido = this.tarjeta.contenido(m.dato);
    if (m.contenido?.isEqualNode(contenido)) return;
    m.contenido = contenido;
    m.marcador.getPopup()?.setDOMContent(contenido);
  }

  abrir(id: string): boolean {
    const m = this.actuales.get(id)?.marcador;
    if (!m) return false;
    if (!m.getPopup()?.isOpen()) m.togglePopup();
    return true;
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
    const sel = this.rotulo;
    if (sel) {
      return [...this.actuales.keys()].sort().flatMap((id) => {
        const m = this.actuales.get(id)!;
        const r = m.hijo.querySelector<HTMLElement>(sel);
        if (!r) return this.soloRotulo ? [] : this.fichaEntera(m);
        return [{
          caja: () => {
            const dy = Number(r.dataset.dy ?? 0);
            const b = r.getBoundingClientRect();
            return { izq: b.left, der: b.right, arr: b.top - dy, aba: b.bottom - dy };
          },
          mover: (dy: number) => {
            if (Number(r.dataset.dy ?? 0) === dy) return;
            r.dataset.dy = String(dy);
            r.style.translate = dy ? `0 ${dy}px` : "";
          },
        }];
      });
    }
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

  private fichaEntera(m: { marcador: Marker; hijo: HTMLElement; desplazamiento: number }): Ficha[] {
    if (!m.hijo.getBoundingClientRect().width) return [];
    return [{
      caja: () => {
        const r = m.hijo.getBoundingClientRect();
        return { izq: r.left, der: r.right, arr: r.top - m.desplazamiento, aba: r.bottom - m.desplazamiento };
      },
      mover: (dy: number) => {
        if (dy === m.desplazamiento) return;
        m.desplazamiento = dy;
        m.marcador.setOffset([this.base[0], this.base[1] + dy]);
      },
    }];
  }

  detener() {
    if (this.cuadro) cancelAnimationFrame(this.cuadro);
    this.cuadro = 0;
  }
}

type RotuloComuna = { id: string; nombre: string; lng: number; lat: number; ronda: number; camaras: number };

/** Dónde va el nombre de cada comuna de la sala: el centroide de su polígono (Lo Barnechea, corrido a la ciudad). */
const ROTULOS_COMUNA: Omit<RotuloComuna, "ronda" | "camaras">[] = COMUNAS_SALA.flatMap((id) => {
  const f = (comunas as { features: { properties: { id: number; nombre: string }; geometry: { type: string; coordinates: unknown } }[] }).features
    .find((x) => String(x.properties.id) === id);
  if (!f) return [];
  const g = f.geometry;
  const anillo = (g.type === "Polygon" ? (g.coordinates as number[][][])[0] : (g.coordinates as number[][][][]).map((p) => p[0]).sort((a, b) => b.length - a.length)[0]);
  const [lng, lat] = id === "13115" ? [-70.535, -33.355] : centroide(anillo);
  return [{ id, nombre: f.properties.nombre.toUpperCase(), lng, lat }];
});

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

type Grupo = { fichas(): Ficha[] };
/**
 * Corre los textos que se tocan. Quedan fijos, en este orden: el auto, los cortes y el hueco; después
 * se acomodan las patrullas, los rótulos de ruta, las marcas de tiempo y el alcance.
 */
function despejarTextos(c: Record<"auto" | "cortes" | "hueco" | "unidades" | "puntos" | "rotulos" | "senales" | "marcas" | "alcances" | "camaras", Grupo> | null) {
  if (c) despejar([c.auto, c.cortes, c.hueco, c.unidades, c.camaras, c.puntos, c.rotulos, c.marcas, c.alcances, c.senales]);
}

type Unidad = {
  id: string;
  central: CentralId;
  lng: number;
  lat: number;
  estado: string;
  en_plan: boolean;
  en_escena: boolean;
  mision: boolean;
  llega_en?: string | null;
  /** Despachada a este caso (vista del caso): ficha destacada con su velocidad. */
  en_caso?: boolean;
  /** La unidad de contacto: va detrás del auto. */
  siguiendo?: boolean;
  velocidad_kmh?: number | null;
  /** Rumbo (grados, 0 = norte) entre las dos últimas lecturas: dibuja su vector de movimiento. */
  rumbo?: number | null;
  /** Qué hace, para su rótulo en el mapa («SIGUE · 41 km/h»). Null: solo la sigla (o nada, si corta). */
  tarea?: string | null;
  /** En su punto de corte: el rótulo lo lleva el corte; aquí queda el círculo de su color. */
  en_corte?: boolean;
};
type FichaSospechoso = { id: string; lng: number; lat: number; hora: string; fuente: string | null; kmh: number | null; a_la_vista?: string | null;
  rumbo?: number | null;
  /** A la vista: el rótulo va arriba o abajo del punto, del lado contrario a la patrulla (no tapa su ficha). */
  lado?: "arriba" | "abajo";
};
type Punto = VistaCaso["puntos"][number] & { lng: number; central: CentralId | null };
type SalidaSinUnidad = { id: string; lng: number; lat: number; lineas: string[] };
type Rotulo = Pick<RutaResumen, "id" | "probabilidad" | "duracion_s"> & { lng: number; lat: number; favorita: boolean };
type Avistamiento = { id: string; lng: number; lat: number; hora: string; origen: string; ultimo: boolean };
type MarcaTexto = { id: string; lng: number; lat: number; texto: string; lado: 1 | -1 };
type Alcance = { id: string; lng: number; lat: number; texto: string };
type Cierre = { id: string; lng: number; lat: number; titulo: string; unidad: string | null; tarjeta: TarjetaCaptura | null };
/** Lo que publica D2 en la vista del caso. Puede faltar con un argos-agents anterior. */
type FinalCaso = { resultado: "atrapado" | "escapado"; hora: string; unidad: string | null; central: CentralId | null; lat: number; lon: number };
/** `ruta`: lo que le falta por calles (del servidor); sin ella, el trazo va recto al destino. */
type Mision = { unidad: string; central: CentralId; destino: LngLat; llega_en: string | null; ruta?: LngLat[] | null };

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
 * Cuánto dura el trazo fantasma de la favorita anterior y el chip que explica el giro. El chip se
 * ve mientras la vista del caso (hora del servidor) esté a menos de CHIP_GIRO_S del giro.
 */
const FANTASMA_MS = 4000;
const CHIP_GIRO_S = 12;
const ES_FAVORITA: ExpressionSpecification = ["==", ["get", "favorita"], true];
const NO_FAVORITA: ExpressionSpecification = ["!=", ["get", "favorita"], true];

/** Fuentes y capas propias. Se vuelven a registrar si cambia el estilo base. */
function agregarCapas(m: MapaMapbox) {
  const fuente = (id: string, datos: unknown = VACIA) => {
    if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: datos as Coleccion });
  };
  const capa = (def: LayerSpecification) => {
    if (!m.getLayer(def.id)) m.addLayer({ slot: "middle", ...def });
  };
  const redondeada = { "line-cap": "round", "line-join": "round" } as const;
  const porProbabilidad = { ...redondeada, "line-sort-key": ["get", "p"] as ExpressionSpecification };
  const comunasVacias: ExpressionSpecification = ["in", ["get", "id"], ["literal", []]];
  const zonaMenor: ExpressionSpecification = ["boolean", ["get", "menor"], false];

  capaEdificios(m);
  fuente("comunas", comunas);
  for (const id of ["prensa", "zona", "tramos", "rutas-caso", "ruta-fantasma", "recorrido", "rutas-vivas", "misiones", "destinos", "rastros", "incertidumbre", "marcas"]) fuente(id);

  capa({
    id: "comunas-area", type: "fill", source: "comunas", filter: comunasVacias,
    paint: { "fill-color": colorComunaExpr(), "fill-opacity": 0.03, "fill-emissive-strength": 1 },
  });
  capa({
    id: "comunas-borde", type: "line", source: "comunas", filter: comunasVacias,
    paint: { "line-emissive-strength": 1 },
  });
  capa({
    id: "alertas-area", type: "fill", source: "comunas", filter: comunasVacias,
    paint: { "fill-color": COLOR.rojo, "fill-opacity": 0.1, "fill-emissive-strength": 1 },
  });
  capa({
    id: "alertas-borde", type: "line", source: "comunas", filter: comunasVacias,
    paint: { "line-color": COLOR.rojo, "line-width": 1.5, "line-opacity": 0.8, "line-emissive-strength": 1 },
  });
  capa({
    id: "zona-area", type: "fill", source: "zona",
    // Hasta dónde puede llegar el auto en 1 y 2 min: un tinte rojo, sin borde (un borde se confunde con una calle).
    paint: { "fill-color": COLOR.rojo, "fill-opacity": ["case", zonaMenor, 0.09, 0.045], "fill-emissive-strength": 1 },
  });
  capa({
    id: "zona-borde", type: "line", source: "zona",
    paint: {
      "line-color": COLOR.baja,
      "line-width": ["case", zonaMenor, 1.2, 1],
      "line-opacity": 0,
      "line-emissive-strength": 1,
    },
  });
  capa({
    id: "rutas-vivas-casco", type: "line", source: "rutas-vivas", layout: porProbabilidad,
    paint: { "line-color": "#000", "line-width": ANCHO_CASCO_CIUDAD, "line-opacity": 0.6, "line-emissive-strength": 1 },
  });
  capa({
    id: "rutas-vivas", type: "line", source: "rutas-vivas", layout: porProbabilidad,
    paint: { "line-color": COLOR.rojo, "line-width": ANCHO_RUTA_CIUDAD, "line-opacity": OPACIDAD_RUTA, "line-emissive-strength": 1 },
  });
  capa({
    id: "rutas-casco", type: "line", source: "rutas-caso", layout: porProbabilidad,
    paint: { "line-color": "#000", "line-width": ANCHO_CASCO_RUTA, "line-opacity": 0.75, "line-emissive-strength": 1 },
  });
  capa({
    id: "rutas-caso", type: "line", source: "rutas-caso", filter: NO_FAVORITA, layout: porProbabilidad,
    paint: { "line-color": COLOR.rojo, "line-width": ANCHO_RUTA, "line-opacity": OPACIDAD_RUTA, "line-emissive-strength": 1 },
  });
  capa({
    id: "ruta-fantasma", type: "line", source: "ruta-fantasma", layout: redondeada,
    paint: { "line-color": COLOR.baja, "line-width": 3, "line-opacity": 0, "line-dasharray": [1, 1.6], "line-emissive-strength": 1 },
  });
  capa({
    id: "ruta-favorita", type: "line", source: "rutas-caso", filter: ES_FAVORITA, layout: redondeada,
    paint: { "line-color": COLOR.rojo, "line-width": ANCHO_RUTA, "line-opacity": 1, "line-emissive-strength": 1 },
  });
  capa({
    id: "tramos", type: "line", source: "tramos", layout: redondeada,
    // El tramo sin corte se marca con su rótulo (hueco), no con una línea más.
    paint: { "line-color": COLOR.oro, "line-width": 3, "line-opacity": 0, "line-emissive-strength": 1 },
  });
  // Incertidumbre del auto: sin nadie que lo vea, el círculo de dónde puede estar crece con el tiempo.
  capa({
    id: "incertidumbre-area", type: "fill", source: "incertidumbre",
    paint: { "fill-color": COLOR.rojo, "fill-opacity": 0.04, "fill-emissive-strength": 1 },
  });
  capa({
    id: "incertidumbre", type: "line", source: "incertidumbre",
    paint: { "line-color": COLOR.rojo, "line-width": 1, "line-opacity": 0, "line-emissive-strength": 1 },
  });
  // Rastro de las patrullas del caso: sus últimas posiciones, tenue.
  capa({
    id: "rastros", type: "line", source: "rastros", layout: redondeada,
    paint: { "line-color": "#fff", "line-width": 1.5, "line-opacity": 0.22, "line-emissive-strength": 1 },
  });
  capa({
    id: "recorrido", type: "line", source: "recorrido", layout: redondeada,
    // Por donde ya pasó: puntos (trazo de largo 0 con punta redonda), no una línea más.
    paint: { "line-color": "#fff", "line-width": 4, "line-opacity": 0.7, "line-dasharray": [0, 2.4], "line-emissive-strength": 1 },
  });
  // Marcas cada 30 s sobre la ruta más probable.
  capa({
    id: "marcas", type: "line", source: "marcas", layout: { "line-cap": "butt" },
    paint: { "line-color": "#fff", "line-width": 2, "line-opacity": 0.95, "line-emissive-strength": 1 },
  });
  capa({
    id: "misiones-casco", type: "line", source: "misiones", layout: redondeada,
    paint: { "line-color": "#000", "line-width": 5, "line-opacity": 0.6, "line-emissive-strength": 1 },
  });
  capa({
    id: "misiones", type: "line", source: "misiones", layout: { "line-join": "round" },
    paint: {
      "line-color": "#fff", "line-width": 1.5, "line-opacity": 0.55,
      "line-dasharray": PASOS_TRAZO[0], "line-emissive-strength": 1,
    },
  });
  capa({
    id: "destinos", type: "circle", source: "destinos",
    paint: {
      "circle-radius": 6, "circle-color": "transparent", "circle-stroke-width": 1.5,
      "circle-stroke-color": "#fff", "circle-stroke-opacity": 0.6, "circle-emissive-strength": 1,
    },
  });
  capa({
    id: "prensa", type: "circle", source: "prensa",
    paint: {
      "circle-radius": RADIO_HECHO, "circle-color": "transparent", "circle-stroke-width": 2,
      "circle-stroke-color": COLOR.baja, "circle-stroke-opacity": 0.8, "circle-emissive-strength": 1,
    },
  });
}

/** Anota la posición de una unidad y devuelve su rumbo: el de la última vez que se movió más de 8 m. */
function anotarHuella(h: Map<string, { rumbo: number | null; puntos: [number, number][] }>, id: string, pos: [number, number]): number | null {
  const r = h.get(id) ?? { rumbo: null, puntos: [] };
  const ultimo = r.puntos[r.puntos.length - 1];
  if (!ultimo || metros(ultimo, pos) > 8) {
    if (ultimo) r.rumbo = rumbo(ultimo, pos);
    r.puntos = [...r.puntos, pos].slice(-8);
  }
  h.set(id, r);
  return r.rumbo;
}

/** Estela de cada unidad: sus últimas posiciones hasta donde está ahora. */
function rastrosGeo(lista: readonly Pick<Unidad, "id" | "lng" | "lat">[], h: Map<string, { puntos: [number, number][] }>): Coleccion {
  return {
    type: "FeatureCollection",
    features: lista.flatMap((u) => {
      const puntos = h.get(u.id)?.puntos ?? [];
      return puntos.length > 1 ? [{ type: "Feature" as const, properties: { id: u.id }, geometry: { type: "LineString" as const, coordinates: puntos } }] : [];
    }),
  };
}

/**
 * Dónde puede estar el auto si nadie lo ve: un círculo desde lo último visto, de radio velocidad ×
 * tiempo transcurrido (entre 80 m y 1,5 km). Es una cota, no una predicción: las rutas dicen por dónde.
 */
function circuloIncertidumbre(a: { lng: number; lat: number; hora: string; kmh: number | null }, ahora: string): Coleccion {
  const edad = (Date.parse(ahora) - Date.parse(a.hora)) / 1000;
  if (!Number.isFinite(edad) || edad < 3) return VACIA;
  const radio = Math.min(1500, Math.max(80, ((a.kmh ?? 40) / 3.6) * edad));
  const dLat = radio / 111_320;
  const dLng = radio / (111_320 * Math.cos((a.lat * Math.PI) / 180));
  const anillo: [number, number][] = Array.from({ length: 65 }, (_, i) => {
    const t = (i / 64) * 2 * Math.PI;
    return [a.lng + dLng * Math.cos(t), a.lat + dLat * Math.sin(t)];
  });
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: { radio }, geometry: { type: "Polygon", coordinates: [anillo] } }] };
}

function fijar(m: MapaMapbox, id: string, datos: Coleccion) {
  (m.getSource(id) as GeoJSONSource | undefined)?.setData(datos as Parameters<GeoJSONSource["setData"]>[0]);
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
    const decision = c.decisiones.find((d) => d.propuesta_id === p.id && d.resultado === "confirmada");
    porUnidad.set(p.unidad, {
      unidad: p.unidad, central: p.central, destino: [p.destino.lon, p.destino.lat],
      llega_en: decision ? sumarSegundos(decision.hora, p.eta_s) : null,
    });
  }
  for (const d of c.decisiones) {
    if (!d.cambio_a || d.resultado === "frenada" || d.resultado === "rechazada") continue;
    const original = c.propuestas.find((p) => p.id === d.propuesta_id);
    if (original?.unidad) porUnidad.delete(original.unidad);
    porUnidad.set(d.cambio_a.unidad, {
      unidad: d.cambio_a.unidad, central: d.central, destino: [d.cambio_a.destino.lon, d.cambio_a.destino.lat],
      llega_en: sumarSegundos(d.cambio_a.calculado_en, d.cambio_a.eta_unidad_s),
    });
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
  if (resultado === "escapado") {
    // Escapó tras un choque o a pie: la tarjeta va donde pasó. Sin evento no se sabe dónde: nada.
    const tarjeta = tarjetaCaptura(c as VistaCaso & { final?: FinalCaso | null });
    if (!tarjeta || !final || !Number.isFinite(final.lat) || !Number.isFinite(final.lon)) return null;
    return { id: "cierre", lng: final.lon, lat: final.lat, titulo: ["Escapó", horaCorta(final.hora)].join(" · "), unidad: null, tarjeta };
  }
  if (resultado !== "atrapado") return null;
  const unidadId = final?.unidad ?? null;
  const quien = unidadId ? `${nombreUnidad(unidadId)} · ` : "";
  const tarjeta = tarjetaCaptura(c as VistaCaso & { final?: FinalCaso | null });
  if (final && Number.isFinite(final.lat) && Number.isFinite(final.lon)) {
    return { id: "cierre", lng: final.lon, lat: final.lat, titulo: [`${quien}Atrapado`, horaCorta(final.hora)].filter(Boolean).join(" · "), unidad: unidadId, tarjeta };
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
  const leyenda = useRef<HTMLUListElement>(null);
  const coordenadas = useRef<HTMLParagraphElement>(null);
  const mapa = useRef<MapaMapbox | null>(null);
  const mapbox = useRef<typeof import("mapbox-gl").default | null>(null);
  const capas = useRef<{
    incidentes: Marcadores<IncidenteVista & { lng: number; lat: number }>;
    sosafe: Marcadores<ReporteSosafe>;
    senales: Marcadores<Avistamiento>;
    unidades: Marcadores<Unidad>;
    puntos: Marcadores<Punto>;
    salidas: Marcadores<SalidaSinUnidad>;
    rotulos: Marcadores<Rotulo>;
    auto: Marcadores<FichaSospechoso>;
    cierre: Marcadores<Cierre>;
    camaras: Marcadores<CamaraMapa & { lng: number }>;
    intentos: Marcadores<IntentoCaso & { id: string; lng: number; lat: number }>;
    cortes: Marcadores<CorteMapa>;
    marcas: Marcadores<MarcaTexto>;
    hueco: Marcadores<Hueco & { id: string }>;
    alcances: Marcadores<Alcance>;
    comunasSala: Marcadores<RotuloComuna>;
  } | null>(null);
  const popup = useRef<Popup | null>(null);
  const ultimoFoco = useRef<string | null>(null);
  /** Encuadre del caso: con qué clave y qué caja se encuadró por última vez. */
  const encuadre = useRef<{ id: string; clave: string | null; caja: [LngLat, LngLat] | null } | null>(null);
  /** El operador arrastró o hizo zoom: la cámara deja de seguir al caso hasta cambiar de caso. */
  const usuarioMovio = useRef(false);
  /** Misiones vigentes (para el trazo que sale de la posición interpolada) y el estado previo de cada unidad. */
  const misiones = useRef<Mision[]>([]);
  const destinoPrevio = useRef(new Map<string, Mision>());
  /** Última lectura de patrullas (para que el deslizamiento dure lo que tarda la próxima). */
  const lectura = useRef<{ dato: unknown; t: number; dur: number }>({ dato: null, t: 0, dur: 2000 });
  /** Posición de cada patrulla en la lectura actual y en la anterior: su sentido de marcha. */
  const marcha = useRef(new Map<string, { actual: [number, number]; previa: [number, number] | null }>());
  /** Por unidad: su rumbo y su rastro (últimas posiciones), para el vector de movimiento y la estela. */
  const huella = useRef(new Map<string, { rumbo: number | null; puntos: [number, number][] }>());
  const alAbrir = useRef(props.alAbrirCaso);
  const reportes = useRef(props.sosafe);
  /** Último giro de la favorita ya mostrado ("incidente:hora") y los timers de su efecto. */
  const giroVisto = useRef<string | null>(null);
  const timersGiro = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [listo, setListo] = useState(0);
  const [mostrarSosafe, setMostrarSosafe] = useState(props.verSosafe);
  const [mostrarPrensa, setMostrarPrensa] = useState(props.verCalor);
  const [leyendaAbierta, setLeyendaAbierta] = useState(false);

  const [fallo, setFallo] = useState<string | null>(null);
  const sinToken = !TOKEN.startsWith("pk.");

  useEffect(() => {
    alAbrir.current = props.alAbrirCaso;
    reportes.current = props.sosafe;
  }, [props.alAbrirCaso, props.sosafe]);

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
        config: configBase({ show3dBuildings: false }),
        localFontFamily: FUENTE_MAPA,
        center: VISTA_INICIAL.center,
        zoom: VISTA_INICIAL.zoom,
        attributionControl: false,
        language: "es",
        locale: {
          "Map.Title": "Mapa",
          "NavigationControl.ZoomIn": "Acercar",
          "NavigationControl.ZoomOut": "Alejar",
          "NavigationControl.ResetBearing": "Volver al norte",
          "AttributionControl.ToggleAttribution": "Ver atribución",
        },
      });
      m.addControl(new mapboxgl.NavigationControl({ showCompass: true, visualizePitch: true }), "top-right");
      m.addControl(new mapboxgl.AttributionControl({ compact: true }), "bottom-right");
      m.addControl(new mapboxgl.ScaleControl({ unit: "metric", maxWidth: 90 }), "bottom-right");
      // Lectura de posición: el cursor sobre el mapa; sin cursor, el centro. Va directo al DOM (sin render).
      const posicion = (lng: number, lat: number) => {
        if (coordenadas.current) coordenadas.current.textContent = `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? "S" : "N"} · ${Math.abs(lng).toFixed(4)}° ${lng < 0 ? "O" : "E"} · Z ${m.getZoom().toFixed(1)}`;
      };
      m.on("mousemove", (e) => posicion(e.lngLat.lng, e.lngLat.lat));
      m.on("move", () => { const c = m.getCenter(); posicion(c.lng, c.lat); });
      const marcador = (opciones: ConstructorParameters<typeof mapboxgl.Marker>[0]) => (lngLat: LngLat, el: HTMLElement) =>
        new mapboxgl.Marker({ element: el, ...opciones }).setLngLat(lngLat);
      const crearPopup = (offset = 14, className?: string) => {
        const p = new mapboxgl.Popup({ offset, className, closeButton: false, maxWidth: "260px" });
        p.on("open", () => {
          popup.current?.remove();
          popup.current = p;
        });
        p.on("close", () => {
          if (popup.current === p) popup.current = null;
        });
        return p;
      };
      const ficha = <T,>(contenido: (dato: T) => HTMLElement) => ({ crear: crearPopup, contenido });
      const unidades = new Marcadores<Unidad>(marcador({}), (hijo, u) => {
        if (u.en_caso) {
          pintarUnidadCaso(hijo, u, mapa.current?.getBearing() ?? 0);
          return;
        }
        hijo.className = claseUnidad(u);
        hijo.style.setProperty("--fuerza", colorCentral(u.central));
        hijo.textContent = siglaUnidad(u.id);
        hijo.ariaLabel = nombreUnidad(u.id);
        if (hijo.parentElement) hijo.parentElement.style.zIndex = u.mision ? "3" : "1";
      }, ficha((u: Unidad) => {
        const f = popupUnidad(u);
        const kmh = textoVelocidad(u.velocidad_kmh);
        const extra = [u.siguiendo ? "Lo sigue, detrás del auto" : null, kmh ? `Va a ${kmh}` : null].filter((x): x is string => x != null);
        return contenidoFicha({ titulo: f.titulo, lineas: [...f.lineas, ...extra] });
      }), [0, 0], ".ut-rotulo");
      capas.current = {
        incidentes: new Marcadores(
          marcador({}),
          (hijo, i) => {
            const llamada = i.llamadas > 0;
            const cerrada = i.estado === "cerrado";
            hijo.className = `marcador ${i.nivel}${cerrada ? " cerrado" : ""}${llamada ? " llamada" : ""}${i.estado === "nuevo" ? " nuevo" : ""}`;
            if (llamada && !hijo.firstChild) hijo.append(icono("llamada"));
            else if (!llamada) hijo.replaceChildren();
            hijo.ariaLabel = `${llamada ? "Llamada: " : ""}${i.tipo}, ${i.comuna}`;
            if (hijo.parentElement) hijo.parentElement.style.zIndex = llamada && !cerrada ? "4" : "2";
          },
          ficha((i: IncidenteVista & { lng: number; lat: number }) => tarjetaIncidente(i, reportes.current, () => alAbrir.current(i.id))),
        ),
        sosafe: new Marcadores(marcador({}), (hijo, r: ReporteSosafe) => {
          hijo.className = `marcador ${r.gravedad} sosafe`;
          hijo.ariaLabel = `SoSafe: ${r.tipo}`;
          // Rótulo táctico: qué y hace cuánto. Solo los graves, para no llenar la ciudad.
          const grave = r.gravedad === "critica" || r.gravedad === "alta";
          hijo.replaceChildren(...(grave ? [el("span", "sosafe-rotulo", r.tipo), el("span", "sosafe-hace", `SoSafe · ${haceCorto(r.reportado_en, Date.now())}`)] : []));
        }, ficha(tarjetaSosafe)),
        unidades,
        comunasSala: new Marcadores<RotuloComuna>(marcador({}), (hijo, c) => {
          hijo.className = "rotulo-comuna";
          hijo.replaceChildren(el("b", "", c.nombre), el("span", "", `${c.ronda} en ronda · ${c.camaras} cám`));
        }, ficha((c: RotuloComuna) => contenidoPopup(c.nombre, `${c.ronda} patrullas en ronda · ${c.camaras} cámaras municipales`))),
        puntos: new Marcadores(
          marcador({ anchor: "left", offset: [-5, 0] }),
          (hijo, p) => {
            hijo.className = "intercepcion-etiqueta";
            const punto = document.createElement("span");
            punto.className = "intercepcion";
            const etiqueta = document.createElement("span");
            etiqueta.className = "etiqueta";
            etiqueta.style.setProperty("--fuerza", colorCentral(p.central ?? ""));
            etiqueta.textContent = textoIntercepcion(p);
            hijo.replaceChildren(punto, etiqueta);
          },
          ficha((p: Punto) => contenidoFicha(popupIntercepcion(p))),
          [-5, 0],
        ),
        salidas: new Marcadores(marcador({}), (hijo, s: SalidaSinUnidad) => {
          hijo.className = "intercepcion candidata";
          hijo.ariaLabel = `Salida sin unidad · ${s.lineas[0]}`;
        }, ficha((s: SalidaSinUnidad) => contenidoPopup("Salida sin unidad", ...s.lineas))),
        rotulos: new Marcadores(
          marcador({ anchor: "left", offset: [6, 0] }),
          (hijo, r) => {
            // Caja chica y neutra: «R1 · 45 % · MÁS PROBABLE» y, abajo, cuánto dura el viaje.
            hijo.className = `rotulo-tactico${r.favorita ? " favorita" : ""}`;
            const linea = el("b", "", `${r.id} · ${porcentaje(r.probabilidad)}${r.favorita ? " · MÁS PROBABLE" : ""}`);
            hijo.replaceChildren(linea, ...(r.duracion_s != null ? [el("i", "", `${duracion(r.duracion_s)} de viaje`)] : []));
          },
          ficha((r: Rotulo) => contenidoFicha(popupRuta(r, r.favorita))),
          [6, 0],
        ),
        senales: new Marcadores(
          marcador({ anchor: "top", offset: [0, 8] }),
          (hijo, s) => {
            // Solo el último lleva la hora; los anteriores quedan como un punto (no se apilan).
            hijo.className = `etiqueta avistamiento${s.ultimo ? " ultimo" : " previo"}`;
            hijo.textContent = s.ultimo ? s.hora || s.origen : "";
            hijo.ariaLabel = [s.origen, s.hora].filter(Boolean).join(" · ");
          },
          ficha((s: Avistamiento) => contenidoPopup([s.hora, s.origen].filter(Boolean).join(" · "))),
          [0, 8],
        ),
        // Auto sospechoso: punto rojo con onda y rótulo «SOSPECHOSO visto 13:32:05 (cámara) · ~77 km/h».
        auto: new Marcadores(marcador({}), (hijo, a) => pintarSospechoso(hijo, a), ficha((a: FichaSospechoso) => contenidoPopup(
          ["Auto sospechoso", a.a_la_vista ? "a la vista" : horaCorta(a.hora)].filter(Boolean).join(" · "),
          a.a_la_vista
            ? `${nombreUnidad(a.a_la_vista)} lo tiene a la vista y lo sigue: es su posición de ahora. Si lo pierde, avisa y queda el último punto donde lo vio.`
            : `Último avistamiento${a.fuente ? ` por ${textoFuenteSenal(a.fuente)}` : ""}: lo visto, no su posición de ahora.`,
          ...(a.kmh != null ? [`Velocidad estimada por el motor: ${a.kmh} km/h.`] : []),
        )), [0, 0], ".auto-rotulo"),
        // Tarjeta de captura sobre su punto: anclada abajo, el centro del punto cae en el lugar.
        cierre: new Marcadores(marcador({ anchor: "bottom", offset: [0, 7] }), (hijo, c) => pintarCaptura(hijo, c),
          ficha((c: Cierre) => contenidoPopup(c.titulo, ...(c.tarjeta?.como ? [c.tarjeta.como] : []))), [0, 7]),
        // Cámara anclada abajo (el ícono en el cruce); si vio el auto, su tarjeta sale por encima.
        camaras: new Marcadores<CamaraMapa & { lng: number }>(marcador({}), (hijo, c) => pintarCamara(hijo, c),
          ficha((c: CamaraMapa & { lng: number }) => contenidoPopup(`Cámara ${c.nombre}`, ...(c.vio ? [`Vio el auto a las ${hora(c.vio)}`] : []), ...(c.detalle ? [c.detalle] : []))), [0, 0], ".camara-rotulo", true),
        // Intento fallido: tarjeta naranja sobre el punto donde la patrulla lo tuvo de frente.
        intentos: new Marcadores<IntentoCaso & { id: string; lng: number; lat: number }>(marcador({ anchor: "bottom", offset: [0, 5] }), (hijo, i) => pintarIntento(hijo, i),
          ficha((i: IntentoCaso & { id: string; lng: number; lat: number }) => contenidoPopup(tituloIntento(i), i.texto, `Probabilidad de detenerlo: ${Math.round(i.probabilidad * 100)} %`)), [0, 5]),
        // Corte: barrera blanca sobre la ruta, la unidad en su color y «CAR 6 · CORTA R3 / LLEGA 77 s ANTES».
        cortes: new Marcadores<CorteMapa>(marcador({}), (hijo, x) => pintarCorte(hijo, x, mapa.current?.getBearing() ?? 0),
          ficha((x: CorteMapa) => contenidoPopup(`${x.unidades.map(nombreUnidad).join(" y ")} · corta ${x.ruta ?? "la ruta"}`,
            ...(x.margen_s != null ? [`Llega ${Math.round(x.margen_s)} s antes que el auto.`] : []),
            x.en_posicion ? "En posición." : "Va en camino.")), [0, 0], ".corte-rotulo"),
        // «+1:30» junto a cada marca de 30 s de la ruta más probable.
        marcas: new Marcadores<MarcaTexto>(marcador({}), (hijo, x) => {
          hijo.className = `marca-tiempo ${x.lado > 0 ? "der" : "izq"}`;
          hijo.textContent = x.texto;
        }, ficha((x: MarcaTexto) => contenidoPopup(`El auto pasaría aquí en ${x.texto.slice(1)} min`, "Si sigue por la ruta más probable a la velocidad que estima el motor."))),
        // La ruta más probable sin corte: triángulo ámbar y quién lo sigue.
        hueco: new Marcadores<Hueco & { id: string }>(marcador({}), (hijo, h) => pintarHueco(hijo, h),
          ficha((h: Hueco & { id: string }) => contenidoPopup(h.titulo, "Ninguna unidad alcanza a llegar antes que el auto por esa ruta.", ...(h.detalle ? [h.detalle] : []))), [0, 0], ".hueco-rotulo"),
        // «ALCANCE 2 MIN» en el borde de cada área.
        alcances: new Marcadores<Alcance>(marcador({ anchor: "left", offset: [6, 0] }), (hijo, a) => {
          hijo.className = "rotulo-alcance";
          hijo.textContent = a.texto;
        }, ficha((a: Alcance) => contenidoPopup(a.texto, "Hasta donde puede llegar el auto desde lo último visto, por calles.")), [6, 0]),
      };

      // El trazo de misión sale de donde se dibuja la patrulla (interpolada), no de la última lectura.
      let ultimoTrazo = 0;
      let ultimoDespeje = 0;
      // Mientras se deslizan, los textos se vuelven a despejar (si no, quedan donde chocaban al partir).
      let despejeFinal = 0;
      const despejarEnMarcha = (ahora: number) => {
        // Uno más al quedar quietos, para que el último cuadro también quede despejado.
        clearTimeout(despejeFinal);
        despejeFinal = window.setTimeout(() => despejarTextos(capas.current), 300);
        if (ahora - ultimoDespeje < 250) return;
        ultimoDespeje = ahora;
        despejarTextos(capas.current);
      };
      if (capas.current) capas.current.auto.alMover = () => despejarEnMarcha(performance.now());
      unidades.alMover = () => {
        const ahora = performance.now();
        despejarEnMarcha(ahora);
        if (ahora - ultimoTrazo < 90) return;
        ultimoTrazo = ahora;
        fijar(m, "misiones", trazosMision(misiones.current, unidades));
      };

      m.on("style.load", () => {
        agregarCapas(m);
        setListo((v) => v + 1);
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
        if (!m.getLayer("misiones") || misiones.current.length === 0 || menosMovimiento() || contenedor.current?.classList.contains("con-caso")) return;
        pasoTrazo = (pasoTrazo + 1) % PASOS_TRAZO.length;
        m.setPaintProperty("misiones", "line-dasharray", PASOS_TRAZO[pasoTrazo]);
      }, 80);

      m.on("click", "prensa", (e) => {
        const f = e.features?.[0] as unknown as {
          geometry: { type: string; coordinates: LngLat };
          properties: { n: number; tipos: string; ultima: string };
        } | undefined;
        if (f?.geometry.type !== "Point" || !f.properties) return;
        crearPopup(12, "popup-prensa")
          .setLngLat(f.geometry.coordinates)
          .setDOMContent(tarjetaPrensa(f.properties))
          .addTo(m);
      });
      m.on("mouseenter", "prensa", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "prensa", () => (m.getCanvas().style.cursor = ""));
      mapa.current = m;
      // El caso usa todo el ancho (sin barra lateral): el lienzo cambia de tamaño y el mapa debe seguirlo.
      const marco = m.getContainer();
      const obs = new ResizeObserver(() => m.resize());
      obs.observe(marco);
      m.once("remove", () => obs.disconnect());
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

  const { vista, incidentes, moviles, camaras, sosafe, alertas, caso, foco } = props;

  // Capas de la ciudad.
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    const ciudad = vista === "ciudad";
    fijar(m, "rutas-vivas", ciudad ? rutasCiudadGeo(incidentes) : VACIA);
    capas.current?.sosafe.sincronizar(ciudad && mostrarSosafe ? sosafe : [], m);
    const conteo = conteoComunas(moviles, camaras);
    capas.current?.comunasSala.sincronizar(ciudad ? ROTULOS_COMUNA.map((c) => ({ ...c, ...(conteo.get(c.id) ?? { ronda: 0, camaras: 0 }) })) : [], m);
    const ids = ciudad ? alertas.map(Number) : [];
    m.setFilter("alertas-area", ["in", ["get", "id"], ["literal", ids]]);
    m.setFilter("alertas-borde", ["in", ["get", "id"], ["literal", ids]]);
    capas.current?.incidentes.sincronizar(
      ciudad ? incidentes.filter((i): i is IncidenteVista & { lng: number; lat: number } => i.lng != null && i.lat != null) : [],
      m,
    );
  }, [listo, vista, incidentes, sosafe, mostrarSosafe, alertas, moviles, camaras]);

  // Patrullas: las del tablero en la ciudad; en el caso, las de la vista (con en_plan). Se deslizan
  // entre lecturas: la interpolación dura lo que tarda la próxima lectura.
  useEffect(() => {
    const m = mapa.current;
    const capasMapa = capas.current;
    if (!listo || !m || !capasMapa) return;
    const enCaso = vista === "caso" && caso;
    const conMision = new Map(enCaso ? misionesDe(caso).map((x) => [x.unidad, x] as const) : []);
    const enEscena = new Set(moviles.filter((u) => u.en_escena).map((u) => u.id));
    const delCaso = new Set(enCaso ? asignadasDelCaso(caso).map((u) => u.id) : []);
    // La que lo atrapó la nombra la tarjeta de captura, en su mismo punto: no se dibuja encima.
    const capturo = enCaso ? cierreDe(caso)?.unidad ?? null : null;
    const casoTerminado = enCaso ? capturo != null || caso.resultado != null || caso.incidente.estado === "cerrado" : false;
    const misionesCaso = enCaso ? misionesDelCaso(caso) : new Map();
    const cortesCaso = enCaso ? cortesDelCaso(caso) : [];
    const lista: Unidad[] = enCaso
      ? caso.unidades.filter((u) => u.id !== capturo).map((u) => ({
          id: u.id,
          central: u.central,
          lng: u.lon,
          lat: u.lat,
          estado: u.estado,
          en_plan: u.en_plan,
          en_escena: enEscena.has(u.id),
          mision: conMision.has(u.id),
          llega_en: conMision.get(u.id)?.llega_en,
          en_caso: delCaso.has(u.id),
          siguiendo: u.siguiendo === true,
          velocidad_kmh: u.velocidad_kmh ?? null,
          rumbo: anotarHuella(huella.current, u.id, [u.lon, u.lat]),
          tarea: casoTerminado ? (u.estado === "en_ruta" || u.estado === "asignada" ? "VUELVE" : null) : tareaMapa(u, misionesCaso.get(u.id), cortesCaso.find((x) => x.unidad === u.id)),
          en_corte: cortesCaso.some((x) => x.unidad === u.id && x.en_posicion),
        }))
      : moviles.map((u) => ({ id: u.id, central: u.central, lng: u.lon, lat: u.lat, estado: u.estado, en_plan: true, en_escena: u.en_escena, mision: u.estado === "asignada" || u.estado === "en_ruta" }));
    // Duración del deslizamiento: lo que tardó la última lectura nueva (tablero o caso).
    const dato = enCaso ? caso : moviles;
    const l = lectura.current;
    if (dato !== l.dato) {
      const ahora = performance.now();
      const dur = l.t ? Math.min(6000, Math.max(800, ahora - l.t)) : l.dur;
      lectura.current = { dato, t: ahora, dur };
    }
    capasMapa.unidades.sincronizar(lista, m, menosMovimiento() ? 0 : lectura.current.dur * 1.05);
    // Estela: solo de las del caso que se mueven.
    fijar(m, "rastros", enCaso ? rastrosGeo(lista.filter((u) => u.en_caso && u.velocidad_kmh), huella.current) : VACIA);
    despejarTextos(capas.current);
  }, [listo, vista, moviles, caso]);

  // Cámaras: siempre; en el caso, con la hora en que vieron el auto.
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    const c = vista === "caso" ? caso : null;
    capas.current?.camaras.sincronizar(camarasDelCaso(camaras, c).map((x) => ({ ...x, lng: x.lon })), m);
  }, [listo, vista, caso, camaras]);

  // En el caso, el mapa queda casi vacío: sin nombres de barrios ni lugares, solo calles. Cambiar la
  // config del mapa base lo vuelve a armar: solo al entrar o salir del caso, no en cada lectura.
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    try {
      m.setConfigProperty("basemap", "showPlaceLabels", false);
    } catch {
      // Un estilo sin import "basemap": se queda como está.
    }
  }, [listo, vista]);

  // Capas del caso.
  useEffect(() => {
    const m = mapa.current;
    const gl = mapbox.current;
    if (!listo || !m) return;
    const c = vista === "caso" ? caso : null;
    // Atrapado: la zona, los huecos y las intercepciones ya no dicen nada; queda lo visto y la captura.
    const cierre = c ? cierreDe(c) : null;
    const vivo = c && !cierre ? c : null;
    fijar(m, "zona", vivo ? zonaGeoMCP(vivo) : VACIA);
    const ids = c ? comunasCaso(c) : COMUNAS_D23;
    m.setFilter("comunas-area", ["in", ["get", "id"], ["literal", []]]);
    m.setFilter("comunas-borde", ["in", ["get", "id"], ["literal", ids]]);
    // En el caso, el límite comunal queda fino y gris: no compite con las rutas.
    // En la ciudad marca la sala (las cuatro comunas), claro y fino.
    m.setPaintProperty("comunas-borde", "line-color", c ? "#8a919b" : "#c8ccd4");
    m.setPaintProperty("comunas-borde", "line-width", c ? 1 : 1.2);
    m.setPaintProperty("comunas-borde", "line-opacity", c ? 0.35 : 0.5);
    fijar(m, "rutas-caso", c ? rutasCasoGeo(c) : VACIA);
    fijar(m, "tramos", vivo ? tramosGeo(vivo) : VACIA);
    fijar(m, "recorrido", c ? recorridoGeo(c) : VACIA);
    const capasCaso = capas.current;

    // Misiones: trazo de la patrulla al destino y anillo en el destino.
    const vigentes = c ? misionesDe(c) : [];
    misiones.current = vigentes;
    if (capasCaso) fijar(m, "misiones", trazosMision(vigentes, capasCaso.unidades));
    // En el caso, el camino de cada patrulla a su punto es un trazo fino de su color, sin guiones.
    m.setPaintProperty("misiones", "line-dasharray", c ? [1, 0] : PASOS_TRAZO[0]);
    m.setPaintProperty("misiones", "line-color", c ? ["get", "color"] : "#fff");
    m.setPaintProperty("misiones", "line-opacity", c ? 0.5 : 0.55);
    m.setPaintProperty("misiones-casco", "line-opacity", c ? 0.35 : 0.6);
    fijar(m, "destinos", destinosGeo(vigentes));
    m.setPaintProperty("destinos", "circle-stroke-opacity", c ? 0 : 0.6);
    // Llegada: la unidad que iba en misión pasa a ocupada → pulso en su destino.
    if (c && gl && !menosMovimiento()) {
      const estado = new Map(c.unidades.map((u) => [u.id, u.estado] as const));
      for (const [id, mision] of destinoPrevio.current) {
        if (!vigentes.some((v) => v.unidad === id) && estado.get(id) === "ocupada") pulsoLlegada(gl, m, mision);
      }
    }
    destinoPrevio.current = new Map(vigentes.map((v) => [v.unidad, v]));

    // Cortes: la barrera en el punto de cada unidad que corta. Los puntos sin unidad y los rótulos
    // viejos de intercepción no se dibujan: la carrera por ruta y el hueco ya lo dicen.
    capasCaso?.puntos.sincronizar([], m);
    capasCaso?.salidas.sincronizar([], m);
    capasCaso?.cortes.sincronizar(vivo ? cortesPorPunto(cortesDelCaso(vivo)) : [], m);
    const hueco = vivo ? huecoPrincipal(vivo) : null;
    capasCaso?.hueco.sincronizar(hueco ? [{ ...hueco, id: `hueco-${hueco.ruta}` }] : [], m);

    // Rótulos de ruta «R1 · 45 % · MÁS PROBABLE» en un tramo propio de cada ruta (no donde se superponen).
    const fav = c ? favoritaDe(c) : null;
    const dibujables = c ? c.rutas.filter((r) => r.polilinea.length > 1) : [];
    capasCaso?.rotulos.sincronizar(
      rutasConRotulo(dibujables).map((r) => {
        const [lng, lat] = puntoRotulo(
          r.polilinea,
          dibujables.filter((x) => x.id !== r.id).map((x) => x.polilinea),
        );
        return { id: r.id, lng, lat, probabilidad: r.probabilidad, duracion_s: r.duracion_s, favorita: r.id === fav };
      }),
      m,
    );

    // Marcas cada 30 s en la ruta más probable, desde donde va el auto.
    const rutaFav = vivo && fav ? vivo.rutas.find((r) => r.id === fav) ?? null : null;
    const desde: LngLat | null = vivo?.ultimo_avistamiento ? [vivo.ultimo_avistamiento.lon, vivo.ultimo_avistamiento.lat] : null;
    const marcas = rutaFav ? marcasTiempo(rutaFav.polilinea, kmhRuta(rutaFav, vivo?.zona?.velocidad_kmh), desde) : [];
    fijar(m, "marcas", marcasGeo(marcas));
    capasCaso?.marcas.sincronizar(
      marcas.map((x, i) => {
        // El texto va al lado de la marca que mira al poniente (o al sur), fijo para toda la ruta.
        const lado: 1 | -1 = Math.cos(((x.rumbo - m.getBearing()) * Math.PI) / 180) >= 0 ? -1 : 1;
        return { id: `marca-${i}`, lng: x.lng, lat: x.lat, texto: textoMarca(x.s), lado };
      }),
      m,
    );
    // El área de alcance se explica en la leyenda: sin rótulos encima de las unidades.
    capasCaso?.alcances.sincronizar([], m);

    // Giro de la favorita (A3): fantasma, ensanche y pulso una vez por giro (el chip va en el render).
    const giro = c?.giro_ruta ?? null;
    if (c && giro) {
      const clave = `${c.incidente_id}:${giro.hora}`;
      if (giroVisto.current !== clave) {
        giroVisto.current = clave;
        if (!cierre && !menosMovimiento() && giroReciente(giro, c.generado_en)) {
          efectoGiro(gl, m, giro, timersGiro.current);
        }
      }
    }
    const ultimo = c?.ultimo_avistamiento;
    capasCaso?.senales.sincronizar(
      c?.senales.flatMap((s) => s.lat == null || s.lon == null ? [] : [{
        id: s.id,
        lng: s.lon,
        lat: s.lat,
        hora: horaCorta(s.hora),
        origen: origenSenal(s),
        ultimo: s.id === ultimo?.senal_id,
      }]) ?? [],
      m,
    );
    // A la vista (una patrulla lo sigue): va donde ella y se desliza con ella. Si no, el último visto.
    for (const u of c?.unidades ?? []) {
      const pos: [number, number] = [u.lon, u.lat];
      const r = marcha.current.get(u.id);
      if (!r) marcha.current.set(u.id, { actual: pos, previa: null });
      else if (r.actual[0] !== pos[0] || r.actual[1] !== pos[1]) marcha.current.set(u.id, { actual: pos, previa: r.actual });
    }
    const aLaVista = c && !cierre ? sospechosoALaVista(c, (id) => marcha.current.get(id)?.previa ?? null) : null;
    const sigue = aLaVista ? c?.unidades.find((u) => u.id === aLaVista.a_la_vista) : null;
    // Con el auto hacia el sur de la patrulla, el rótulo va abajo; si no, arriba.
    const lado: FichaSospechoso["lado"] = sigue && aLaVista
      ? (sigue.lat - aLaVista.lat) * 111_320 > Math.abs(aLaVista.lng - sigue.lon) * 111_320 * Math.cos((sigue.lat * Math.PI) / 180) ? "abajo" : "arriba"
      : undefined;
    const rumboAuto = aLaVista && sigue
      ? (() => { const r = marcha.current.get(sigue.id); return r?.previa ? rumbo(r.previa, r.actual) : null; })() ?? (c ? rumboDelRecorrido(c.recorrido) : null)
      : c ? rumboDelRecorrido(c.recorrido) : null;
    const base = aLaVista ? { ...aLaVista, lado } : (c && !cierre ? sospechosoDe(c) : null);
    const sospechoso = base ? { ...base, rumbo: rumboAuto != null ? rumboAuto - m.getBearing() : null } : null;
    // Sin nadie que lo vea, dónde puede estar: un círculo que crece con el tiempo desde lo último visto.
    fijar(m, "incertidumbre", c && !cierre && !aLaVista && base ? circuloIncertidumbre(base, c.generado_en) : VACIA);
    capasCaso?.auto.sincronizar(
      sospechoso ? [{ id: "auto", ...sospechoso }] : [],
      m,
      aLaVista && !menosMovimiento() ? lectura.current.dur * 1.05 : 0,
    );
    // Los intentos fallidos no se dibujan: lo que no sirvió va a la bitácora; el mapa muestra lo de ahora.
    capasCaso?.intentos.sincronizar([], m);

    // Cierre (atrapado): rombo en el punto de captura, recorrido visto en verde y rutas predichas apagadas.
    capasCaso?.cierre.sincronizar(cierre ? [cierre] : [], m);
    m.setPaintProperty("rutas-casco", "line-opacity", cierre ? 0.08 : 0.6);
    m.setPaintProperty("rutas-caso", "line-opacity", cierre ? 0.12 : OPACIDAD_RUTA);
    m.setPaintProperty("ruta-favorita", "line-opacity", cierre ? 0.15 : 1);
    m.setPaintProperty("recorrido", "line-color", cierre ? (cierre.tarjeta?.resultado === "escapado" ? COLOR.naranjo : COLOR.verde) : "#fff");
    m.setPaintProperty("recorrido", "line-width", cierre ? 3 : 4);
    m.setPaintProperty("recorrido", "line-dasharray", cierre ? [1, 0] : [0, 2.4]);
    contenedor.current?.classList.toggle("caso-cerrado", cierre != null);
    contenedor.current?.classList.toggle("con-caso", c != null);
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
      // Persecución: con el auto a la vista, la cámara va con él; al cerrarse, al punto de captura.
      // Cuando deja de estar a la vista, vuelve el encuadre de todo el caso.
      if (!usuarioMovio.current && (cierre || aLaVista)) {
        if (cierre && e.clave !== "cierre") {
          e.clave = "cierre";
          e.caja = null;
          m.easeTo({ center: [cierre.lng, cierre.lat], zoom: ZOOM_CIERRE, ...INCLINACION_CASO, duration: menosMovimiento() ? 0 : 1400, easing: suave });
        } else if (!cierre && aLaVista) {
          e.clave = "persecucion";
          e.caja = null;
          m.easeTo({
            center: [aLaVista.lng, aLaVista.lat],
            zoom: ZOOM_PERSECUCION,
            ...INCLINACION_CASO,
            duration: menosMovimiento() ? 0 : lectura.current.dur * 1.05,
            easing: (t) => t,
          });
        }
      } else if (clave !== e.clave && !usuarioMovio.current) {
        e.clave = clave;
        const b = cajaEncuadre(c, vigentes);
        const duracion = menosMovimiento() ? 0 : 1200;
        if (b && (b[0][0] !== b[1][0] || b[0][1] !== b[1][1])) {
          if (!e.caja || !contiene(e.caja, b)) {
            e.caja = b;
            const alto = leyenda.current?.offsetHeight ?? 0;
            const padding = { ...MARGEN_ENCUADRE, top: Math.max(MARGEN_ENCUADRE.top, alto + 24) };
            m.fitBounds(b, { ...INCLINACION_CASO, padding, maxZoom: ZOOM_CASO, duration: duracion, easing: suave });
          }
        } else {
          const origen = origenDe(c);
          if (origen && !e.caja) m.easeTo({ center: origen, zoom: ZOOM_CASO, ...INCLINACION_CASO, duration: duracion });
        }
      }
    } else if (vista === "ciudad" && encuadre.current) {
      encuadre.current = null;
      usuarioMovio.current = false;
      m.easeTo({ ...VISTA_INICIAL, pitch: 0, bearing: 0, duration: menosMovimiento() ? 0 : 900 });
    }
  }, [listo, vista, caso]);

  // La prensa llega agrupada por punto, solo en la vista del caso.
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    fijar(m, "prensa", vista === "caso" && caso && mostrarPrensa ? calorGeo(caso) : VACIA);
    if (!mostrarPrensa && popup.current?.getElement()?.classList.contains("popup-prensa")) popup.current.remove();
  }, [listo, vista, caso, mostrarPrensa]);

  // Cierra la ficha al pasar de un caso a otro o volver a la ciudad.
  useEffect(() => {
    popup.current?.remove();
    popup.current = null;
  }, [vista, caso?.incidente_id]);

  // Foco pedido desde la lista (un reporte de SoSafe).
  useEffect(() => {
    const m = mapa.current;
    const gl = mapbox.current;
    if (!listo || !m || !gl || !foco || vista !== "ciudad" || ultimoFoco.current === foco.id) return;
    ultimoFoco.current = foco.id;
    m.flyTo({ center: [foco.lng, foco.lat], zoom: foco.zoom ?? Math.max(m.getZoom(), 14.5), duration: menosMovimiento() ? 0 : 900 });
    popup.current?.remove();
    if (capas.current?.sosafe.abrir(foco.id.replace(/-\d+$/, "")) ||
        capas.current?.incidentes.abrir(foco.id.replace(/-llamada$/, ""))) return;
    popup.current = new gl.Popup({ closeButton: false, maxWidth: "260px" })
      .setLngLat([foco.lng, foco.lat])
      .setDOMContent(contenidoPopup(foco.titulo, foco.detalle))
      .addTo(m);
  }, [listo, foco, vista]);

  // Chip del giro: se deriva de la vista (sin estado propio) y se apaga solo con el tiempo del caso.
  const giroCaso = vista === "caso" && caso?.giro_ruta ? caso.giro_ruta : null;
  const chip =
    caso && giroCaso && !cierreDe(caso) && giroReciente(giroCaso, caso.generado_en, CHIP_GIRO_S)
      ? { clave: `${caso.incidente_id}:${giroCaso.hora}`, ...textoChipGiro(giroCaso) }
      : null;

  const enCaso = vista === "caso";
  const piezas = enCaso && caso ? leyendaMapaCaso(caso, cierreDe(caso) != null) : [];
  const niveles = !enCaso ? porNivel(incidentes.filter((i) => i.estado !== "cerrado")) : null;
  const hayLlamadas = !enCaso && incidentes.some((i) => i.llamadas > 0 && i.estado !== "cerrado");
  const hayRutasCiudad = !enCaso && incidentes.some((i) => i.ruta && i.estado !== "cerrado");
  const hayLeyenda = piezas.length > 0 || (niveles && Object.values(niveles).some(Boolean)) || (!enCaso && moviles.length > 0) || camaras.length > 0;
  const prensa = enCaso && (caso?.puntos_calientes?.puntos.length ?? 0) > 0;
  const interruptor = prensa || (!enCaso && sosafe.length > 0);

  if (sinToken) {
    return (
      <div className="mapa sin-mapa" role="note">
        Falta el token de Mapbox: define NEXT_PUBLIC_MAPBOX_TOKEN en frontend/web/.env.local. Las listas funcionan igual.
      </div>
    );
  }
  return (
    <div className={`mapa-marco${interruptor ? " con-interruptor" : ""}${enCaso && caso ? " con-tiempo" : ""}${leyendaAbierta ? " leyenda-abierta" : ""}`}>
      <div ref={contenedor} className="mapa" />
      {hayLeyenda ? (
        <>
          <button type="button" className="capa-boton-leyenda" aria-expanded={leyendaAbierta} aria-controls="leyenda-mapa"
            onClick={() => setLeyendaAbierta((v) => !v)}>
            Leyenda
          </button>
          <ul id="leyenda-mapa" ref={leyenda} className={`capa-leyenda${leyendaAbierta ? " abierta" : ""}`} aria-label="Leyenda del mapa">
            {piezas.map((p) => (
              <li key={p.clave}><span className={`muestra-mapa ${p.muestra}`} aria-hidden="true" style={{ "--fuerza": p.color } as CSSProperties} />{p.texto}</li>
            ))}
            {niveles ? (Object.keys(niveles) as Nivel[]).map((n) => niveles[n] > 0 && (
              <li key={n}><span className={`muestra-mapa gravedad ${n}`} aria-hidden="true" />{NIVEL_TEXTO[n]} <b>{niveles[n]}</b></li>
            )) : null}
            {hayLlamadas ? <li><Icono nombre="llamada" />Llamada</li> : null}
            {!enCaso && moviles.length > 0 ? <li><span className="muestra-mapa fuerza" aria-hidden="true" />Patrullas <b>{moviles.length}</b></li> : null}
            {camaras.length > 0 ? (
              <li><span className="icono-camara" aria-hidden="true" />Cámaras{enCaso ? <> · <span className="icono-camara vio" aria-hidden="true" />lo vio</> : null}</li>
            ) : null}
            {hayRutasCiudad ? <li><span className="muestra-mapa ruta" aria-hidden="true" />Ruta probable</li> : null}
          </ul>
        </>
      ) : null}
      {prensa ? (
        <button type="button" className="capa-interruptor" aria-pressed={mostrarPrensa} onClick={() => setMostrarPrensa((v) => !v)}>
          <Icono nombre="prensa" />Prensa
        </button>
      ) : null}
      {!enCaso && sosafe.length > 0 ? (
        <button type="button" className="capa-interruptor" aria-pressed={mostrarSosafe} onClick={() => setMostrarSosafe((v) => !v)}>
          <Icono nombre="app" />SoSafe <b>{sosafe.length}</b>
        </button>
      ) : null}
      {enCaso && caso ? <PanelTactico caso={caso} /> : null}
      {enCaso && caso ? <Secuencia caso={caso} /> : null}
      {enCaso && caso ? <LeyendaTactica /> : null}
      <p ref={coordenadas} className="coordenadas" aria-hidden="true" />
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
  m.setPaintProperty("ruta-favorita", "line-width", anchoRutaPor(2.2));
  timers.push(
    setTimeout(() => {
      m.setPaintProperty("ruta-favorita", "line-width-transition", { duration: 900 });
      m.setPaintProperty("ruta-favorita", "line-width", ANCHO_RUTA);
    }, 150),
    setTimeout(() => {
      m.setPaintProperty("ruta-fantasma", "line-opacity-transition", { duration: FANTASMA_MS - 1000 });
      m.setPaintProperty("ruta-fantasma", "line-opacity", 0);
    }, 1000),
    setTimeout(() => fijar(m, "ruta-fantasma", VACIA), FANTASMA_MS + 200),
  );
  if (gl && g.senal && g.senal.lat !== null && g.senal.lon !== null) pulsoSenal(gl, m, [g.senal.lon, g.senal.lat]);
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

/**
 * Auto sospechoso: rombo rojo de amenaza, su vector y un rótulo corto con lo que sirve mirar en el
 * mapa: velocidad y sentido, y hace cuánto se vio. La patente y el vehículo van en la ficha del objetivo.
 */
function pintarSospechoso(hijo: HTMLElement, a: FichaSospechoso) {
  const sentido = a.rumbo != null ? cardinal(a.rumbo) : null;
  const kmh = a.kmh != null ? `${Math.round(a.kmh)} km/h` : null;
  const visto = a.a_la_vista ? "VISTO AHORA" : `VISTO ${hora(a.hora)}`;
  hijo.className = a.a_la_vista ? "auto a-la-vista" : "auto";
  hijo.ariaLabel = `Auto sospechoso${kmh ? `, ${kmh}` : ""}${a.a_la_vista ? `, a la vista de ${siglaUnidad(a.a_la_vista)}` : `, visto ${hora(a.hora)}`}`;
  alFrente(hijo, 6);
  const rotulo = el("span", "auto-rotulo");
  const dato = [kmh, sentido].filter(Boolean).join(" · ");
  if (dato) rotulo.append(el("b", "", dato));
  rotulo.append(el("span", "auto-visto", visto));
  const piezas: HTMLElement[] = [];
  if (a.rumbo != null) {
    const vector = el("span", "auto-vector");
    vector.style.setProperty("--rumbo", `${a.rumbo - 90}deg`);
    vector.style.setProperty("--vector", `${Math.round(22 + Math.min(110, a.kmh ?? 40) * 0.35)}px`);
    piezas.push(vector);
  }
  hijo.replaceChildren(...piezas, el("span", "auto-punto"), rotulo);
}

/** Tarjeta de captura sobre su punto: título y hora, quién y dónde, cifras; abajo, la punta y el punto. */
function pintarCaptura(hijo: HTMLElement, c: Cierre) {
  const t = c.tarjeta;
  const clave = JSON.stringify(t);
  hijo.ariaLabel = c.titulo;
  alFrente(hijo, 6);
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = `captura ${t?.resultado ?? "atrapado"}`;
  const tarjeta = el("div", "captura-tarjeta");
  const cabeza = el("p", "captura-titulo");
  cabeza.append(el("b", "", t?.titulo ?? "Atrapado"));
  if (t?.evento) cabeza.append(el("i", "captura-evento", t.evento));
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
 * Cámara: ícono en un cuadro (en la vista del caso, un punto gris). Si vio el auto, un anillo rojo; la
 * última que lo vio, con «CÁM · LO VIO 14:54:58».
 */
function pintarCamara(hijo: HTMLElement, c: CamaraMapa) {
  const clave = `${c.vio ?? ""}|${c.ultima}`;
  hijo.ariaLabel = c.vio ? `Cámara ${c.nombre}: vio el auto a las ${hora(c.vio)}` : `Cámara ${c.nombre}`;
  alFrente(hijo, c.ultima ? 5 : c.vio ? 4 : 0);
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = `camara${c.vio ? " vio" : ""}${c.ultima ? " ultima" : ""}`;
  const icono = el("div", "camara-icono");
  icono.innerHTML = SVG_CAMARA;
  const piezas: HTMLElement[] = [icono, el("span", "camara-punto")];
  if (c.vio && c.ultima) piezas.push(el("span", "camara-rotulo", `CÁM · LO VIO ${hora(c.vio)}`));
  hijo.replaceChildren(...piezas);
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
  hijo.ariaLabel = `${i.texto} Probabilidad de detenerlo: ${Math.round(i.probabilidad * 100)} %.`;
  alFrente(hijo, 4);
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = `intento ${i.resultado}`;
  const tarjeta = el("div", "intento-tarjeta");
  const cabeza = el("p", "intento-titulo");
  cabeza.append(el("b", "", tituloIntento(i)), el("span", "", hora(i.hora)));
  tarjeta.append(cabeza, el("p", "intento-texto", i.texto), el("p", "intento-prob", `Probabilidad de detenerlo: ${Math.round(i.probabilidad * 100)} %`));
  hijo.replaceChildren(tarjeta, el("div", "intento-punta"), el("div", "intento-punto"));
}

/** Marcas de 30 s: un trazo corto perpendicular a la ruta (unos 36 m de lado a lado). */
function marcasGeo(lista: readonly { lng: number; lat: number; rumbo: number }[]): Coleccion {
  return {
    type: "FeatureCollection",
    features: lista.map((x) => {
      const a = ((x.rumbo + 90) * Math.PI) / 180;
      const dx = (Math.sin(a) * 18) / (111_320 * Math.cos((x.lat * Math.PI) / 180));
      const dy = (Math.cos(a) * 18) / 110_540;
      return {
        type: "Feature" as const,
        properties: {},
        geometry: { type: "LineString" as const, coordinates: [[x.lng - dx, x.lat - dy], [x.lng + dx, x.lat + dy]] },
      };
    }),
  };
}

const SVG_FLECHA = '<svg viewBox="-12 -12 32 24" width="30" height="22" aria-hidden="true"><path d="M18 0 -11 -11 -5 0 -11 11Z" fill="currentColor" stroke="#05070a" stroke-width="2.5" stroke-linejoin="round"/></svg>';

/**
 * Unidad del caso, como en una carta táctica: flecha de su color hacia donde va (en marcha) o
 * círculo hueco (detenida); en su punto de corte, círculo lleno (el corte lleva el rótulo). Al lado,
 * la sigla y qué hace.
 */
function pintarUnidadCaso(hijo: HTMLElement, u: Unidad, bearing: number) {
  const mueve = (u.velocidad_kmh ?? 0) >= 1 && u.rumbo != null;
  const forma = u.en_corte ? "en-corte" : mueve ? "mueve" : "quieta";
  const clave = `${forma}|${u.tarea ?? ""}|${u.en_corte ? "" : siglaUnidad(u.id)}`;
  hijo.style.setProperty("--fuerza", colorCentral(u.central));
  if (mueve) hijo.style.setProperty("--rumbo", `${(u.rumbo ?? 0) - bearing - 90}deg`);
  hijo.ariaLabel = `${nombreUnidad(u.id)}${u.tarea ? ` · ${u.tarea.toLowerCase()}` : ""}`;
  if (hijo.parentElement) hijo.parentElement.style.zIndex = u.siguiendo ? "5" : "4";
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = `unidad-tactica ${forma}${u.siguiendo ? " siguiendo" : ""}`;
  const simbolo = el("span", "ut-simbolo");
  if (mueve) simbolo.innerHTML = SVG_FLECHA;
  const piezas: HTMLElement[] = [simbolo];
  if (!u.en_corte) {
    const rotulo = el("span", "ut-rotulo");
    rotulo.append(el("b", "", siglaUnidad(u.id)));
    if (u.tarea) rotulo.append(el("i", "", u.tarea));
    piezas.push(rotulo);
  }
  hijo.replaceChildren(...piezas);
}

/** Corte: barrera blanca perpendicular a la ruta, con el rótulo de la unidad y su margen. */
function pintarCorte(hijo: HTMLElement, x: CorteMapa, bearing: number) {
  hijo.style.setProperty("--fuerza", colorCentral(x.central));
  hijo.style.setProperty("--barrera", `${(x.rumbo ?? 0) - bearing}deg`);
  const quienes = x.unidades.map(siglaUnidad).join(" + ");
  hijo.ariaLabel = `${x.unidades.map(nombreUnidad).join(" y ")} cortan ${x.ruta ?? "la ruta"}`;
  alFrente(hijo, 4);
  const margen = x.margen_s != null && x.margen_s > 0 ? `LLEGA ${Math.round(x.margen_s)} s ANTES` : x.en_posicion ? "EN POSICIÓN" : "VA EN CAMINO";
  const clave = `${quienes}|${x.ruta}|${margen}|${x.en_posicion}`;
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = `corte${x.en_posicion ? " en-posicion" : ""}`;
  const rotulo = el("span", "corte-rotulo");
  rotulo.append(el("b", "", `${quienes} · CORTA ${x.ruta ?? ""}`.trim()), el("i", "", margen));
  hijo.replaceChildren(el("span", "corte-barrera"), el("span", "corte-unidad"), rotulo);
}

/** Hueco: triángulo ámbar sobre la ruta más probable y «R1 · SIN CORTE / LO SIGUEN LCO 2 Y VIT 7». */
function pintarHueco(hijo: HTMLElement, h: Hueco) {
  const clave = `${h.titulo}|${h.detalle ?? ""}`;
  hijo.ariaLabel = [h.titulo, h.detalle].filter(Boolean).join(" · ");
  alFrente(hijo, 4);
  if (hijo.dataset.clave === clave) return;
  hijo.dataset.clave = clave;
  hijo.className = "hueco";
  const tag = el("span", "hueco-rotulo");
  tag.append(el("b", "", h.titulo));
  if (h.detalle) tag.append(el("i", "", h.detalle));
  hijo.replaceChildren(el("span", "hueco-triangulo"), tag);
}

/** «Cómo leer el mapa» del caso: lo justo para leer la carta sin ayuda. */
function LeyendaTactica() {
  return (
    <section className="leyenda-tactica" aria-label="Cómo leer el mapa">
      <p className="pt-eyebrow">Cómo leer el mapa</p>
      <ul>
        <li><span className="lt-muestra ruta" aria-hidden="true" />Ruta probable de escape. Más gruesa, más probable</li>
        <li><span className="lt-muestra pasado" aria-hidden="true" />Por donde ya pasó</li>
        <li><span className="lt-muestra alcance" aria-hidden="true" />Hasta donde puede llegar en 1 y 2 min</li>
        <li><span className="lt-muestra flecha" aria-hidden="true" />Patrulla en marcha · <span className="lt-muestra quieta" aria-hidden="true" />detenida</li>
        <li><span className="lt-muestra corte" aria-hidden="true" />Patrulla que le corta el paso en ese punto</li>
      </ul>
    </section>
  );
}
