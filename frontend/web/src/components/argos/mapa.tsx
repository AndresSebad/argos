"use client";

// Mapa de Argos. React entrega los datos; aquí se sincronizan las capas GeoJSON (setData) y los
// marcadores HTML (comparados por id). Mapbox se carga en el navegador: necesita `window`.

import type { GeoJSONSource, Map as MapaMapbox, Marker, MapMouseEvent, Popup } from "mapbox-gl";
import { useEffect, useRef, useState } from "react";

import {
  type Coleccion,
  cajaCaso,
  calorGeo,
  claseMovil,
  colorCentral,
  detalleCalor,
  duracion,
  ESTADO_UNIDAD_TEXTO,
  type IncidenteVista,
  NIVEL_TEXTO,
  nombreCentral,
  porcentaje,
  recorridoGeo,
  rutasCasoGeo,
  rutasCiudadGeo,
  sosafeGeo,
  tramosGeo,
  VACIA,
  zonaGeo,
} from "@/argos/adaptadores";
import { COLOR, COMUNAS_D23, configBase, ESTILO_MAPBOX, FUENTE_MAPA, registrarFuentesMapa, VISTA_INICIAL } from "@/argos/estilo";
import comunas from "@/argos/geo/comunas.json";
import type { MovilPublico, ReporteSosafe, VistaCaso } from "@/argos/tipos";

const TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? "";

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

/** Marcadores HTML comparados por id: agrega, mueve o quita. Las clases van en un hijo (Mapbox pisa las del elemento). */
class Marcadores<T extends { id: string; lng: number; lat: number }> {
  private actuales = new Map<string, { marcador: Marker; hijo: HTMLElement }>();
  constructor(
    private crear: (lngLat: [number, number], el: HTMLElement) => Marker,
    private pintar: (hijo: HTMLElement, dato: T) => void,
    private alClic?: (dato: T) => void,
  ) {}

  sincronizar(datos: readonly T[], mapa: MapaMapbox) {
    const vistos = new Set<string>();
    for (const d of datos) {
      vistos.add(d.id);
      let m = this.actuales.get(d.id);
      if (!m) {
        const el = document.createElement("div");
        const hijo = document.createElement("div");
        el.appendChild(hijo);
        m = { marcador: this.crear([d.lng, d.lat], el).addTo(mapa), hijo };
        this.actuales.set(d.id, m);
      }
      m.marcador.setLngLat([d.lng, d.lat]);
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
      }
    }
  }

  vaciar() {
    for (const m of this.actuales.values()) m.marcador.remove();
    this.actuales.clear();
  }
}

type Unidad = { id: string; central: string; lng: number; lat: number; estado: string; en_plan: boolean; en_escena: boolean };
type Punto = VistaCaso["puntos"][number] & { lng: number };
type Rotulo = { id: string; lng: number; lat: number; texto: string };

const MEDIO = "middle";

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
  fuente("recorrido");
  fuente("rutas-vivas");
  fuente("sosafe");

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
  capa({
    id: "rutas-caso",
    type: "line",
    source: "rutas-caso",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": COLOR.rojo,
      "line-width": ["interpolate", ["linear"], ["get", "peso"], 0, 1.5, 1, 4.5],
      "line-opacity": ["+", 0.3, ["*", 0.7, ["get", "peso"]]],
      "line-dasharray": [1.5, 1.5],
      "line-emissive-strength": 1,
    },
  });
  capa({
    id: "recorrido",
    type: "line",
    source: "recorrido",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": COLOR.rojo, "line-width": 4, "line-emissive-strength": 1 },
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

export function MapaArgos(props: Props) {
  const contenedor = useRef<HTMLDivElement>(null);
  const mapa = useRef<MapaMapbox | null>(null);
  const mapbox = useRef<typeof import("mapbox-gl").default | null>(null);
  const capas = useRef<{
    incidentes: Marcadores<IncidenteVista & { lng: number; lat: number }>;
    unidades: Marcadores<Unidad>;
    puntos: Marcadores<Punto>;
    rotulos: Marcadores<Rotulo>;
    auto: Marcadores<{ id: string; lng: number; lat: number; hora: string }>;
  } | null>(null);
  const popup = useRef<Popup | null>(null);
  const encuadrado = useRef<string | null>(null);
  const alAbrir = useRef(props.alAbrirCaso);
  const [listo, setListo] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  const sinToken = !TOKEN.startsWith("pk.");

  useEffect(() => {
    alAbrir.current = props.alAbrirCaso;
  }, [props.alAbrirCaso]);

  // Crear el mapa una sola vez.
  useEffect(() => {
    if (sinToken || !contenedor.current) return;
    let cancelado = false;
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
      const marcador = (opciones: ConstructorParameters<typeof mapboxgl.Marker>[0]) => (lngLat: [number, number], el: HTMLElement) =>
        new mapboxgl.Marker({ element: el, ...opciones }).setLngLat(lngLat);
      capas.current = {
        incidentes: new Marcadores(
          marcador({}),
          (hijo, i) => {
            hijo.className = `marcador ${i.nivel} vivo${i.estado === "cerrado" ? " cerrado" : ""}${i.estado === "nuevo" ? " nuevo" : ""}`;
            hijo.title = `${i.tipo} · ${i.comuna} · ${NIVEL_TEXTO[i.nivel]} · abre el caso`;
          },
          (i) => alAbrir.current(i.id),
        ),
        unidades: new Marcadores(marcador({}), (hijo, u) => {
          hijo.className = `patrulla ${claseMovil(u.estado)}${u.en_plan ? "" : " fuera-plan"}${u.en_escena ? " en-escena" : ""}`;
          hijo.style.setProperty("--central", colorCentral(u.central));
          hijo.textContent = u.id;
          hijo.title = `${u.id} · ${nombreCentral(u.central)} · ${ESTADO_UNIDAD_TEXTO[u.estado] ?? u.estado} (simulada)`;
        }),
        puntos: new Marcadores(marcador({}), (hijo, p) => {
          hijo.className = `punto-intercepcion${p.unidad ? "" : " sin-unidad"}`;
          hijo.textContent = p.unidad ? `${p.unidad}${p.margen_s != null ? ` · +${duracion(p.margen_s)}` : ""}` : "salida sin unidad";
          hijo.title = p.unidad
            ? `Punto de intercepción en ${p.ruta}: ${p.unidad} llega en ${duracion(p.eta_unidad_s)}, el auto en ${duracion(p.eta_auto_s)}`
            : `Salida de ${p.ruta} sin unidad asignada: el auto llegaría en ${duracion(p.eta_auto_s)}`;
        }),
        rotulos: new Marcadores(marcador({ anchor: "left", offset: [6, 0] }), (hijo, r) => {
          hijo.className = "rotulo-ruta";
          hijo.textContent = r.texto;
        }),
        auto: new Marcadores(marcador({}), (hijo, a) => {
          hijo.className = "auto";
          hijo.title = `Último avistamiento (${a.hora}): lo visto, no la posición real`;
        }),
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
      const verReporte = (e: MapMouseEvent) => {
        const f = m.queryRenderedFeatures(e.point, { layers: ["sosafe"] })[0] as unknown as
          | { geometry: { type: string; coordinates: [number, number] }; properties: { tipo: string; texto: string } }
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
          | { geometry: { type: string; coordinates: [number, number] }; properties: { n: number; tipos: string; ultima: string } }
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
      capas.current = null;
      mapa.current?.remove();
      mapa.current = null;
    };
  }, [sinToken]);

  const { vista, incidentes, moviles, sosafe, verSosafe, alertas, caso, verCalor, foco } = props;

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

  // Patrullas: las del tablero en la ciudad; en el caso, las de la vista (con en_plan).
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    const lista: Unidad[] =
      vista === "caso" && caso
        ? caso.unidades.map((u) => ({ id: u.id, central: u.central, lng: u.lon, lat: u.lat, estado: u.estado, en_plan: u.en_plan, en_escena: false }))
        : moviles.map((u) => ({ id: u.id, central: u.central, lng: u.lon, lat: u.lat, estado: u.estado, en_plan: true, en_escena: u.en_escena }));
    capas.current?.unidades.sincronizar(lista, m);
  }, [listo, vista, moviles, caso]);

  // Capas del caso.
  useEffect(() => {
    const m = mapa.current;
    if (!listo || !m) return;
    const c = vista === "caso" ? caso : null;
    fijar(m, "calor", c && verCalor ? calorGeo(c) : VACIA);
    fijar(m, "zona", c ? zonaGeo(c) : VACIA);
    fijar(m, "rutas-caso", c ? rutasCasoGeo(c) : VACIA);
    fijar(m, "tramos", c ? tramosGeo(c) : VACIA);
    fijar(m, "recorrido", c ? recorridoGeo(c) : VACIA);
    const capasCaso = capas.current;
    capasCaso?.puntos.sincronizar(c ? c.puntos.map((p) => ({ ...p, lng: p.lon })) : [], m);
    capasCaso?.rotulos.sincronizar(
      c
        ? c.rutas
            .filter((r) => r.polilinea.length > 1)
            .map((r) => {
              const [lng, lat] = r.polilinea[r.polilinea.length - 1];
              return { id: r.id, lng, lat, texto: `${r.id} · ${porcentaje(r.probabilidad)}` };
            })
        : [],
      m,
    );
    const ultimo = c?.ultimo_avistamiento;
    capasCaso?.auto.sincronizar(ultimo ? [{ id: "auto", lng: ultimo.lon, lat: ultimo.lat, hora: ultimo.hora }] : [], m);

    // Encuadre: una vez por caso al abrirlo; al volver a la ciudad, la vista inicial.
    if (c && encuadrado.current !== c.incidente_id) {
      const b = cajaCaso(c);
      if (b) {
        encuadrado.current = c.incidente_id;
        m.fitBounds(b, { padding: { top: 60, bottom: 60, left: 60, right: 60 }, maxZoom: 15.5, duration: 900 });
      }
    } else if (!c && vista === "ciudad" && encuadrado.current) {
      encuadrado.current = null;
      m.easeTo({ ...VISTA_INICIAL, pitch: 0, bearing: 0, duration: 900 });
    }
  }, [listo, vista, caso, verCalor]);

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
    </div>
  );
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
