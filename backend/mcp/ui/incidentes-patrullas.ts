// Patrullas sobre el mapa de incidentes (mundo vivo, SIMULADO): dónde está cada una, a qué
// llamada va y por dónde. Lee la tool `patrullas` cada pocos segundos y asigna con
// `asignar_patrulla`, siempre por un clic del operador:
// - a mano: en el popup de una llamada, las patrullas en ronda más cercanas; se toca una.
// - automático: el botón del robot, junto al de volver al norte. Mientras está encendido, cada
//   llamada nueva de la ventana sin patrulla recibe la más cercana en ronda (una vez por llamada),
//   y también cada reporte de SoSafe de gravedad alta o crítica de la ventana (la patrulla va a
//   verificar). Los de gravedad media o baja se mandan a mano desde su popup.
// Al tocar una patrulla se dibuja su recorrido: la ruta por calles a su llamada si tiene misión, o
// su circuito de ronda (punteado) si no. Tocarla otra vez lo oculta.
// Al tocar un incidente se dibuja la ruta por calles de la patrulla que va hacia él. Cuando la
// patrulla llega, la llamada queda resuelta (la tool `patrullas` trae `resueltas`) y la patrulla
// sigue su ronda.
import type { App } from "@modelcontextprotocol/ext-apps";
import mapboxgl from "./lib/mapbox";
import { colorCentral, NOMBRE_CENTRAL } from "./lib/centrales";
import { contenidoPopup, menosMovimiento } from "./lib/marco";
import { capital, esAtendible, esSosafe, horaCorta, type Incidente } from "./lib/tarjeta";

interface Mision {
  incidente_id: string | null;
  /** IDs de las llamadas a las que va (los mismos `id` de los incidentes del mapa). */
  llamadas: string[];
  fase: "ida" | "atencion";
  destino: { lat: number; lon: number };
  ruta: [number, number][];
  llega_en: string;
}
interface Patrulla {
  id: string;
  central: string;
  central_nombre: string;
  lat: number;
  lon: number;
  estado: string;
  estado_texto: string;
  demo: boolean;
  /** Móvil del mundo vivo: el único que se puede mandar. */
  asignable: boolean;
  mision: Mision | null;
  /** Circuito de su ronda por calles (la tool lo trae solo de la patrulla tocada, con `ronda_de`). */
  ronda?: [number, number][];
}

/** Llamada resuelta: llegó la patrulla asignada. */
interface Resolucion {
  unidad: string;
  central: string;
  en: string;
}

const CADA_MS = 3_000;
/** Cuántas patrullas en ronda ofrece el popup para asignar a mano. */
const OPCIONES = 3;
/** Quién asigna desde el panel (id de cuenta, no un nombre). */
const OPERADOR = "panel-incidentes";

/** En automático: todas las llamadas y, de SoSafe, solo lo grave (para no vaciar las rondas). */
const autoAtendible = (i: Incidente) => esAtendible(i) && (!esSosafe(i) || i.gravedad === "critica" || i.gravedad === "alta");

const enMision = (u: Patrulla) => u.estado === "en_ruta" || u.estado === "ocupada";
const km = (m: number) => `${(m / 1000).toFixed(1).replace(".", ",")} km`;

function distanciaM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/**
 * Botón para minimizar el popup de una llamada a su título (la ruta sigue en el mapa). Se agrega
 * una vez por popup; tocarlo de nuevo lo despliega.
 */
function agregarMinimizar(cont: HTMLElement | null, popup: mapboxgl.Popup) {
  if (!cont || cont.querySelector(".popup-minimizar")) return;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "popup-minimizar";
  const pintar = () => {
    const min = cont.classList.contains("minimizado");
    b.title = min ? "Ver el detalle" : "Minimizar (la ruta sigue en el mapa)";
    b.setAttribute("aria-label", b.title);
    b.setAttribute("aria-expanded", String(!min));
  };
  b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    cont.classList.toggle("minimizado");
    pintar();
    // El popup cambia de alto: que Mapbox lo reubique.
    popup.setLngLat(popup.getLngLat());
  });
  pintar();
  cont.prepend(b);
}

export interface OpcionesPatrullas {
  /** Botón del rayo (asignación automática); se muestra cuando hay patrullas. */
  boton: HTMLButtonElement;
  /** Alto que tapa el pie y la pila de arriba, para encuadrar la ruta sin que quede debajo. */
  margenes: () => { top: number; bottom: number };
}

export class PatrullasEnMapa {
  private mapa: mapboxgl.Map | undefined;
  private unidades: Patrulla[] = [];
  private marcadores = new Map<string, mapboxgl.Marker>();
  private temporizador: ReturnType<typeof setInterval> | undefined;
  /** El mundo vivo responde (argos-agents conectado). Sin él, no hay patrullas ni botón. */
  private hay = false;
  /** Incidente tocado: su patrulla se resalta y se dibuja su ruta. */
  private seleccion: string | undefined;
  /** Patrulla tocada: se dibuja su recorrido (misión o ronda). */
  private patrullaElegida: string | undefined;
  /** Popup de llamada abierto, para mantener al día lo que dice de su patrulla. */
  private abierto: { i: Incidente; extra: HTMLElement; clave: string } | undefined;
  private auto = false;
  /** Llamadas que el modo automático ya resolvió (no se les vuelve a mandar otra al volver la patrulla). */
  private hechas = new Set<string>();
  private corriendo = false;
  private asignando = false;
  /** Por qué falló la última asignación a mano, para decirlo en el popup de esa llamada. */
  private fallo: { id: string; texto: string } | undefined;
  /** Llamadas resueltas al llegar su patrulla. */
  private resueltas = new Map<string, Resolucion>();
  private claveResueltas = "";
  /** La tarjeta lo conecta para marcar resueltas las llamadas del mapa cuando cambian. */
  alResolver?: () => void;

  constructor(
    private app: App,
    private op: OpcionesPatrullas,
  ) {
    op.boton.hidden = true;
    op.boton.setAttribute("aria-pressed", "false");
    this.pintarBoton();
    op.boton.addEventListener("click", () => this.alternarAuto());
  }

  /** Con el estilo cargado: capas de rutas y marcadores. */
  conectar(mapa: mapboxgl.Map) {
    this.mapa = mapa;
    if (!mapa.getSource("rutas-patrulla")) {
      mapa.addSource("rutas-patrulla", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      // Borde negro bajo la línea de color: se lee sobre el mapa monocromo claro u oscuro.
      mapa.addLayer({
        id: "rutas-patrulla-borde",
        type: "line",
        slot: "top",
        source: "rutas-patrulla",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-emissive-strength": 1, "line-color": "#000", "line-width": 7, "line-opacity": 0.7 },
      });
      mapa.addLayer({
        id: "rutas-patrulla",
        type: "line",
        slot: "top",
        source: "rutas-patrulla",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-emissive-strength": 1, "line-color": ["get", "color"], "line-width": 4 },
      });
    }
    if (!mapa.getSource("ronda-patrulla")) {
      // Circuito de ronda de la patrulla tocada: punteado, para no confundirlo con una ruta a un incidente.
      mapa.addSource("ronda-patrulla", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      mapa.addLayer({
        id: "ronda-patrulla-borde",
        type: "line",
        slot: "top",
        source: "ronda-patrulla",
        layout: { "line-join": "round" },
        paint: { "line-emissive-strength": 1, "line-color": "#000", "line-width": 5, "line-opacity": 0.6 },
      });
      mapa.addLayer({
        id: "ronda-patrulla",
        type: "line",
        slot: "top",
        source: "ronda-patrulla",
        layout: { "line-join": "round" },
        paint: { "line-emissive-strength": 1, "line-color": ["get", "color"], "line-width": 2.5, "line-dasharray": [2, 1.5] },
      });
    }
    this.dibujar();
  }

  empezar() {
    if (this.temporizador) return;
    void this.actualizar();
    this.temporizador = setInterval(() => void this.actualizar(), CADA_MS);
  }

  async actualizar() {
    if (document.hidden) return;
    try {
      const r = await this.app.callServerTool({
        name: "patrullas",
        arguments: this.patrullaElegida ? { ronda_de: this.patrullaElegida } : {},
      });
      if (r.isError || !r.structuredContent) {
        this.ocultar();
        return;
      }
      const sc = r.structuredContent as unknown as { unidades?: Patrulla[]; resueltas?: (Resolucion & { llamada: string })[] };
      this.unidades = sc.unidades ?? [];
      this.hay = true;
      this.op.boton.hidden = false;
      const resueltas = sc.resueltas ?? [];
      const clave = JSON.stringify(resueltas.map((x) => x.llamada).sort());
      this.resueltas = new Map(resueltas.map(({ llamada, ...r }) => [llamada, r]));
      if (clave !== this.claveResueltas) {
        this.claveResueltas = clave;
        if (this.abierto) this.abierto.i = this.marcarUna(this.abierto.i);
        this.alResolver?.();
      }
      this.dibujar();
    } catch (error) {
      console.error("patrullas en incidentes:", error);
    }
  }

  /** Sin mundo vivo (argos-agents caído o sin binding): el mapa sigue con los incidentes solos. */
  private ocultar() {
    this.hay = false;
    this.unidades = [];
    this.op.boton.hidden = true;
    this.dibujar();
  }

  /** La lista con las llamadas resueltas marcadas (estado "cerrado" y quién llegó). */
  marcar<T extends Incidente>(lista: readonly T[]): T[] {
    return lista.map((i) => this.marcarUna(i));
  }

  private marcarUna<T extends Incidente>(i: T): T {
    const r = this.resueltas.get(i.id);
    return r && !i.resuelto ? { ...i, estado: "cerrado", resuelto: r } : i;
  }

  private asignadasA(id: string) {
    return this.unidades.filter((u) => u.mision?.llamadas.includes(id));
  }

  // ---------- dibujo ----------

  private dibujar() {
    this.dibujarMarcadores();
    this.dibujarRuta();
    this.llenarAbierto();
  }

  private dibujarMarcadores() {
    if (!this.mapa) return;
    const vigentes = new Set(this.unidades.map((u) => u.id));
    for (const [id, m] of this.marcadores) {
      if (!vigentes.has(id)) {
        m.remove();
        this.marcadores.delete(id);
      }
    }
    if (this.patrullaElegida && !vigentes.has(this.patrullaElegida)) this.patrullaElegida = undefined;
    const elegidas = new Set(this.seleccion ? this.asignadasA(this.seleccion).map((u) => u.id) : []);
    for (const u of this.unidades) {
      let m = this.marcadores.get(u.id);
      if (!m) {
        // Mapbox pone sus clases en el elemento del marcador: las nuestras van en un hijo.
        const el = document.createElement("div");
        const etiqueta = document.createElement("div");
        etiqueta.className = "etiqueta patrulla";
        etiqueta.style.setProperty("--fuerza", colorCentral(u.central));
        etiqueta.textContent = u.id;
        el.append(etiqueta);
        const id = u.id;
        el.addEventListener("click", () => this.tocarPatrulla(id));
        m = new mapboxgl.Marker({ element: el }).setLngLat([u.lon, u.lat]).setPopup(new mapboxgl.Popup({ offset: 14, closeButton: false, maxWidth: "240px" })).addTo(this.mapa);
        this.marcadores.set(u.id, m);
      }
      m.setLngLat([u.lon, u.lat]);
      m.getPopup()?.setDOMContent(this.popupPatrulla(u));
      const etiqueta = m.getElement().firstElementChild as HTMLElement | null;
      etiqueta?.classList.toggle("mision", enMision(u));
      const elegida = elegidas.has(u.id) || this.patrullaElegida === u.id;
      etiqueta?.classList.toggle("elegida", elegida);
      // La elegida, encima de las demás etiquetas.
      m.getElement().style.zIndex = elegida ? "3" : "";
    }
  }

  private popupPatrulla(u: Patrulla): HTMLElement {
    const lineas = [`${capital(u.estado_texto)} · ${NOMBRE_CENTRAL[u.central] ?? u.central_nombre}`];
    if (u.mision) lineas.push(u.mision.fase === "ida" ? `Llega ${horaCorta.format(new Date(u.mision.llega_en))}` : "En el lugar");
    return contenidoPopup(u.id, ...lineas);
  }

  /** Tocar una patrulla muestra su recorrido; tocarla otra vez lo oculta. */
  private tocarPatrulla(id: string) {
    const otra = this.patrullaElegida !== id;
    this.patrullaElegida = otra ? id : undefined;
    this.dibujar();
    if (!otra) return;
    const u = this.unidades.find((x) => x.id === id);
    // Sin misión, la ronda no viene en cada vuelta: se pide al tiro y se encuadra cuando llega.
    if (u && (u.mision?.ruta.length ?? 0) > 1) this.encuadrarPatrulla(u);
    else void this.actualizar().then(() => {
      const v = this.unidades.find((x) => x.id === id);
      if (v && this.patrullaElegida === id) this.encuadrarPatrulla(v);
    });
  }

  private dibujarRuta() {
    const fuente = this.mapa?.getSource("rutas-patrulla") as mapboxgl.GeoJSONSource | undefined;
    const fuenteRonda = this.mapa?.getSource("ronda-patrulla") as mapboxgl.GeoJSONSource | undefined;
    if (!fuente) return;
    const linea = (u: Patrulla, coordenadas: [number, number][]): GeoJSON.Feature<GeoJSON.LineString> => ({
      type: "Feature",
      properties: { color: colorCentral(u.central), unidad: u.id },
      geometry: { type: "LineString", coordinates: coordenadas },
    });
    const conRuta = (u: Patrulla) => (u.mision?.ruta.length ?? 0) > 1;
    const conMisionVista = new Map<string, Patrulla>();
    if (this.seleccion) for (const u of this.asignadasA(this.seleccion).filter(conRuta)) conMisionVista.set(u.id, u);
    const elegida = this.unidades.find((u) => u.id === this.patrullaElegida);
    if (elegida && conRuta(elegida)) conMisionVista.set(elegida.id, elegida);
    fuente.setData({ type: "FeatureCollection", features: [...conMisionVista.values()].map((u) => linea(u, u.mision!.ruta)) });
    // Sin ruta a una misión (en ronda, atendiendo o volviendo): su circuito de ronda.
    const ronda = elegida && !conRuta(elegida) && (elegida.ronda?.length ?? 0) > 1 ? [linea(elegida, elegida.ronda!)] : [];
    fuenteRonda?.setData({ type: "FeatureCollection", features: ronda });
  }

  /** Encuadra el recorrido de la patrulla tocada (ruta o ronda), sin que lo tape el pie. */
  private encuadrarPatrulla(u: Patrulla) {
    if (!this.mapa) return;
    const puntos: [number, number][] = [[u.lon, u.lat], ...((u.mision?.ruta.length ?? 0) > 1 ? u.mision!.ruta : (u.ronda ?? []))];
    if (puntos.length < 2) return;
    const lngs = puntos.map((p) => p[0]);
    const lats = puntos.map((p) => p[1]);
    const m = this.op.margenes();
    this.mapa.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: { top: m.top, bottom: m.bottom, left: 40, right: 40 }, maxZoom: 15.5, duration: menosMovimiento() ? 0 : 700 },
    );
  }

  /** Encuadra la ruta de la patrulla y el incidente, sin que los tape el pie. */
  private encuadrar(i: Incidente) {
    if (!this.mapa) return;
    const puntos: [number, number][] = [[i.lng, i.lat]];
    for (const u of this.asignadasA(i.id)) {
      puntos.push([u.lon, u.lat]);
      for (const c of u.mision?.ruta ?? []) puntos.push(c);
    }
    if (puntos.length < 2) return;
    const lngs = puntos.map((p) => p[0]);
    const lats = puntos.map((p) => p[1]);
    const m = this.op.margenes();
    this.mapa.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: { top: m.top, bottom: m.bottom, left: 40, right: 40 }, maxZoom: 15.5, duration: menosMovimiento() ? 0 : 700 },
    );
  }

  // ---------- incidente tocado ----------

  /**
   * Al tocar un incidente: resalta su patrulla, dibuja la ruta y, en una llamada, muestra la
   * asignación. La ruta queda aunque el popup se minimice o se cierre: se cambia al tocar otro.
   */
  tocar(i: Incidente, extra: HTMLElement | null, popup: mapboxgl.Popup) {
    i = this.marcarUna(i);
    // Al tocar un incidente manda su ruta: se suelta la patrulla tocada antes.
    this.patrullaElegida = undefined;
    const otro = this.seleccion !== i.id;
    this.seleccion = i.id;
    this.abierto = extra ? { i, extra, clave: "" } : undefined;
    if (extra) agregarMinimizar(extra.parentElement, popup);
    this.dibujar();
    if (otro) this.encuadrar(i);
  }

  /** Lo que el popup de la llamada dice de su patrulla; solo se rehace si cambió. */
  private llenarAbierto() {
    const a = this.abierto;
    if (!a) return;
    if (!this.hay || !esAtendible(a.i)) {
      a.extra.hidden = true;
      return;
    }
    const asignadas = this.asignadasA(a.i.id);
    const resuelta = this.resueltas.get(a.i.id) ?? a.i.resuelto;
    if (resuelta && !asignadas.length) {
      const clave = JSON.stringify(["resuelta", resuelta]);
      if (clave === a.clave) return;
      a.clave = clave;
      a.extra.hidden = false;
      const titulo = document.createElement("div");
      titulo.className = "asignacion-titulo";
      titulo.textContent = "Resuelto";
      const d = document.createElement("div");
      d.className = "asignada";
      d.style.setProperty("--fuerza", colorCentral(resuelta.central));
      d.textContent = `${resuelta.unidad} · ${NOMBRE_CENTRAL[resuelta.central] ?? resuelta.central} · llegó ${horaCorta.format(new Date(resuelta.en))}`;
      a.extra.replaceChildren(titulo, d);
      return;
    }
    const opciones = asignadas.length ? [] : this.cercanas(a.i);
    const fallo = this.fallo?.id === a.i.id && !asignadas.length ? this.fallo.texto : "";
    const clave = JSON.stringify([asignadas.map((u) => [u.id, u.mision?.fase, u.mision?.llega_en]), opciones.map((o) => [o.u.id, Math.round(o.d / 100)]), this.asignando, fallo]);
    if (clave === a.clave) return;
    a.clave = clave;
    a.extra.hidden = false;
    const titulo = document.createElement("div");
    titulo.className = "asignacion-titulo";
    if (asignadas.length) {
      titulo.textContent = asignadas.length === 1 ? "Patrulla asignada" : "Patrullas asignadas";
      a.extra.replaceChildren(
        titulo,
        ...asignadas.map((u) => {
          const d = document.createElement("div");
          d.className = "asignada";
          d.style.setProperty("--fuerza", colorCentral(u.central));
          const fase = u.mision?.fase === "ida" ? `en ruta, llega ${horaCorta.format(new Date(u.mision.llega_en))}` : "en el lugar";
          d.textContent = `${u.id} · ${NOMBRE_CENTRAL[u.central] ?? u.central_nombre} · ${fase}`;
          return d;
        }),
      );
      return;
    }
    if (!opciones.length) {
      titulo.textContent = "Sin patrullas en ronda para asignar";
      a.extra.replaceChildren(titulo);
      return;
    }
    titulo.textContent = "Asignar patrulla";
    const aviso = document.createElement("div");
    aviso.className = "asignacion-fallo";
    aviso.textContent = fallo;
    aviso.hidden = !fallo;
    a.extra.replaceChildren(
      titulo,
      aviso,
      ...opciones.map(({ u, d }, n) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "asignar-opcion";
        b.disabled = this.asignando;
        b.style.setProperty("--fuerza", colorCentral(u.central));
        b.textContent = `${u.id} · ${NOMBRE_CENTRAL[u.central] ?? u.central_nombre} · ${km(d)}${n === 0 ? " · más cercana" : ""}`;
        b.title = `Mandar ${u.id} a este incidente`;
        b.addEventListener("click", (ev) => {
          ev.stopPropagation();
          void this.asignar(a.i, u.id);
        });
        return b;
      }),
    );
  }

  /** Las patrullas asignables en ronda más cercanas a la llamada (línea recta). */
  private cercanas(i: Incidente) {
    return this.unidades
      .filter((u) => u.asignable && !enMision(u))
      .map((u) => ({ u, d: distanciaM(u, { lat: i.lat, lon: i.lng }) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, OPCIONES);
  }

  // ---------- asignar ----------

  /** Asigna `unidad` (o la más cercana en ronda, sin ella). Devuelve si quedó con patrulla. */
  private async asignar(i: Incidente, unidad?: string): Promise<boolean> {
    this.asignando = true;
    this.llenarAbierto();
    try {
      const r = await this.app.callServerTool({
        name: "asignar_patrulla",
        arguments: { confirmado_por_operador: true, incidente: i.id, operador: OPERADOR, ...(unidad ? { unidad } : {}) },
      });
      if (r.isError) {
        const t = r.content?.find((c) => c.type === "text");
        if (unidad) this.fallo = { id: i.id, texto: t && "text" in t ? String(t.text) : "No se pudo asignar." };
        console.error("asignar_patrulla:", r.content);
        return false;
      }
      this.fallo = undefined;
      const s = r.structuredContent as { accion?: string; nota?: string } | undefined;
      if (s?.accion === "asignada" && s.nota) void this.contarAlAgente(`${unidad ? "El operador asignó" : "Asignación automática"}: ${s.nota} (incidente ${i.id})`);
      return s?.accion === "asignada" || s?.accion === "ya_asignada";
    } catch (error) {
      console.error("asignar_patrulla:", error);
      return false;
    } finally {
      this.asignando = false;
      await this.actualizar();
    }
  }

  /** Deja el hecho en el contexto del chat (sin escribir por la persona): así el agente lo sabe. */
  private async contarAlAgente(texto: string) {
    try {
      await this.app.updateModelContext({ content: [{ type: "text", text: texto }] });
    } catch {
      // El host puede no soportarlo: la asignación ya quedó hecha.
    }
  }

  // ---------- automático ----------

  private alternarAuto() {
    this.auto = !this.auto;
    this.pintarBoton();
    if (this.auto) {
      // Lo que ya tiene patrulla no se toca.
      for (const u of this.unidades) for (const l of u.mision?.llamadas ?? []) this.hechas.add(l);
      this.alCambiarAuto?.();
    }
  }

  /** La tarjeta la conecta para revisar al tiro las llamadas visibles al encender el modo. */
  alCambiarAuto?: () => void;

  private pintarBoton() {
    const b = this.op.boton;
    b.setAttribute("aria-pressed", String(this.auto));
    b.title = this.auto
      ? "Asignación automática encendida: cada llamada nueva y cada reporte grave de SoSafe recibe la patrulla en ronda más cercana. Tocar para apagar."
      : "Asignación automática apagada: se asigna a mano desde cada llamada o reporte. Tocar para encender.";
    b.setAttribute("aria-label", b.title);
  }

  /**
   * Modo automático: a cada llamada abierta reportada desde `desdeMs` que no tenga patrulla, la más
   * cercana en ronda. Una a la vez, para no mandar la misma patrulla a dos llamadas.
   */
  async revisarAuto(incidentes: readonly Incidente[], desdeMs: number) {
    if (!this.auto || !this.hay || this.corriendo) return;
    this.corriendo = true;
    try {
      const pendientes = incidentes
        .filter(
          (i) =>
            autoAtendible(i) && i.estado !== "cerrado" && !this.resueltas.has(i.id) && Date.parse(i.reportado_en) >= desdeMs && !this.hechas.has(i.id),
        )
        // La más reciente primero.
        .sort((a, b) => Date.parse(b.reportado_en) - Date.parse(a.reportado_en));
      for (const i of pendientes) {
        if (!this.auto) break;
        if (this.asignadasA(i.id).length) {
          this.hechas.add(i.id);
          continue;
        }
        // Si no hay patrullas en ronda, se reintenta en la próxima vuelta.
        if (await this.asignar(i)) this.hechas.add(i.id);
      }
    } finally {
      this.corriendo = false;
    }
  }
}
