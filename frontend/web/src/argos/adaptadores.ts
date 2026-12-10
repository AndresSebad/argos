// Adaptadores puros entre el contrato de argos-agents y lo que dibuja la web: textos, niveles de
// gravedad, colores por central, GeoJSON de las capas y el cuerpo de una decisión. Sin DOM ni
// Mapbox, para probarlos con node:test.

import type {
  AlternativasPropuesta,
  CapaPuntosCalientes,
  CentralId,
  ContextoPlanCaso,
  CuerpoDecision,
  DatosDecision,
  EstadoCiudad,
  GiroRuta,
  GravedadOrquestador,
  IncidenteTablero,
  MovilPublico,
  Nivel,
  Polilinea,
  Prioridad,
  PropuestaCaso,
  ReporteSosafe,
  RolUnidad,
  UnidadCaso,
  VistaCaso,
} from "./tipos.ts";

// ─── Textos ──────────────────────────────────────────────────────────────────

export const TIPO_TEXTO: Readonly<Record<string, string>> = {
  robo_vehiculo: "Robo de vehículo",
  robo_telefono: "Robo de teléfono",
  disparos: "Disparos",
  secuestro: "Secuestro",
  robo_sin_urgencia: "Robo sin urgencia",
  nino_perdido: "Niño perdido",
};

export function textoTipo(tipo: string | null | undefined): string {
  return (tipo && TIPO_TEXTO[tipo]) || "Incidente en curso";
}

export const ROL_TEXTO: Readonly<Record<RolUnidad, string>> = {
  seguir: "Seguir",
  observar: "Observar",
  interceptar: "Interceptar",
  cubrir: "Cubrir",
};

export const ESTADO_PROPUESTA_TEXTO: Readonly<Record<string, string>> = {
  pendiente: "Por decidir",
  confirmada: "Confirmada",
  cambiada: "Cambiada",
  rechazada: "Rechazada",
  vencida: "Vencida",
  bloqueada: "Bloqueada",
  frenada: "Frenada",
};

export const ESTADO_UNIDAD_TEXTO: Readonly<Record<string, string>> = {
  disponible: "En ronda",
  asignada: "Asignada",
  en_ruta: "En camino",
  ocupada: "En escena",
  fuera_de_servicio: "Fuera de servicio",
};

export const NIVELES: readonly Nivel[] = ["critica", "alta", "media", "baja"];
export const NIVEL_TEXTO: Readonly<Record<Nivel, string>> = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  baja: "Baja",
};

/** Comunas de Santiago (código CUT → nombre). */
export const COMUNAS: Readonly<Record<string, string>> = {
  "13101": "Santiago", "13102": "Cerrillos", "13103": "Cerro Navia", "13104": "Conchalí",
  "13105": "El Bosque", "13106": "Estación Central", "13107": "Huechuraba", "13108": "Independencia",
  "13109": "La Cisterna", "13110": "La Florida", "13111": "La Granja", "13112": "La Pintana",
  "13113": "La Reina", "13114": "Las Condes", "13115": "Lo Barnechea", "13116": "Lo Espejo",
  "13117": "Lo Prado", "13118": "Macul", "13119": "Maipú", "13120": "Ñuñoa",
  "13121": "Pedro Aguirre Cerda", "13122": "Peñalolén", "13123": "Providencia", "13124": "Pudahuel",
  "13125": "Quilicura", "13126": "Quinta Normal", "13127": "Recoleta", "13128": "Renca",
  "13129": "San Joaquín", "13130": "San Miguel", "13131": "San Ramón", "13132": "Vitacura",
  "13201": "Puente Alto", "13401": "San Bernardo",
};

export function nombreComuna(codigo: string | null | undefined): string {
  if (!codigo) return "Comuna sin confirmar";
  return COMUNAS[codigo] ?? `Comuna ${codigo}`;
}

/** Colores por central: los de backend/mcp/ui/patrullas.ts. */
export const COLOR_CENTRAL: Readonly<Record<string, string>> = {
  "municipal-13114": "#3fc7bc",
  "municipal-13132": "#a08cf6",
  "municipal-13115": "#4c90f0",
  "municipal-13123": "#ec9a3c",
  carabineros: "#32a467",
};
export const COLOR_SIN_CENTRAL = "#738091";

export function colorCentral(central: CentralId): string {
  return COLOR_CENTRAL[central] ?? COLOR_SIN_CENTRAL;
}

export function nombreCentral(central: CentralId): string {
  if (central === "general") return "Vista general";
  if (central === "carabineros") return "Carabineros";
  if (central === "pdi") return "PDI";
  if (central === "samu") return "SAMU";
  const m = /^municipal-(\d{5})$/.exec(central);
  if (m) return `Seguridad ${nombreComuna(m[1])}`;
  return central;
}

// ─── Gravedad ────────────────────────────────────────────────────────────────

/**
 * Prioridad y gravedad (1 a 5) de argos-agents → 4 niveles de las tarjetas. Manda la prioridad del
 * playbook; sin ella, la gravedad. La escala está abierta (D11): cambiarla solo aquí.
 */
export function nivelDe(prioridad: Prioridad | null | undefined, gravedad: GravedadOrquestador | number | null | undefined): Nivel {
  switch (prioridad) {
    case "maxima":
    case "critica":
      return "critica";
    case "alta":
      return "alta";
    case "media":
    case "serie":
      return "media";
    case "baja":
      return "baja";
  }
  if (gravedad == null) return "media";
  if (gravedad >= 5) return "critica";
  if (gravedad >= 4) return "alta";
  if (gravedad >= 3) return "media";
  return "baja";
}

const RANGO: Readonly<Record<Nivel, number>> = { critica: 0, alta: 1, media: 2, baja: 3 };

// ─── Ciudad ──────────────────────────────────────────────────────────────────

const CON_MISION = new Set(["asignada", "en_ruta", "ocupada"]);

/** Un incidente vivo listo para la lista y el mapa de la ciudad. */
export interface IncidenteVista {
  id: string;
  tipo: string;
  nivel: Nivel;
  comuna: string;
  lng: number | null;
  lat: number | null;
  /** Hora de apertura o, si no viene, la de la última señal. */
  desde: string;
  pendientes: number;
  centrales: string[];
  resultado: "atrapado" | "escapado" | null;
  estado: "nuevo" | "en_atencion" | "cerrado";
  arma: boolean;
  llamadas: number;
  ruta: Polilinea | null;
  ruta_p: number | null;
  simulada: boolean;
}

export function incidenteVista(inc: IncidenteTablero, moviles: readonly MovilPublico[] = []): IncidenteVista {
  // Sin el vínculo unidad → incidente en el tablero, cuenta una unidad con misión de una central sumada.
  const conMision = moviles.some((m) => CON_MISION.has(m.estado) && inc.centrales.includes(m.central));
  return {
    id: inc.id,
    tipo: textoTipo(inc.tipo),
    nivel: nivelDe(inc.prioridad, inc.gravedad),
    comuna: nombreComuna(inc.comuna_actual),
    lng: inc.lon,
    lat: inc.lat,
    desde: inc.abierto_en ?? inc.ultima_senal_en,
    pendientes: inc.pendientes.length,
    centrales: inc.centrales.map(nombreCentral),
    resultado: inc.resultado,
    estado: inc.resultado ? "cerrado" : inc.en_escena.length > 0 || conMision ? "en_atencion" : "nuevo",
    arma: inc.arma === true,
    llamadas: inc.llamadas.length,
    ruta: inc.ruta_principal && inc.ruta_principal.polilinea.length > 1 ? inc.ruta_principal.polilinea : null,
    ruta_p: inc.ruta_principal?.probabilidad ?? null,
    simulada: inc.simulada,
  };
}

/** Abiertos antes que cerrados; después por gravedad y el más nuevo primero. */
export function ordenarIncidentes(lista: readonly IncidenteVista[]): IncidenteVista[] {
  return [...lista].sort(
    (a, b) =>
      Number(a.estado === "cerrado") - Number(b.estado === "cerrado") ||
      RANGO[a.nivel] - RANGO[b.nivel] ||
      Date.parse(b.desde) - Date.parse(a.desde),
  );
}

export function porNivel<T extends { nivel?: Nivel; gravedad?: Nivel }>(lista: readonly T[]): Record<Nivel, number> {
  const cuenta: Record<Nivel, number> = { critica: 0, alta: 0, media: 0, baja: 0 };
  for (const x of lista) cuenta[(x.nivel ?? x.gravedad) as Nivel] += 1;
  return cuenta;
}

export interface ResumenPatrullas {
  total: number;
  con_mision: number;
  en_ronda: number;
  por_central: { central: CentralId; nombre: string; color: string; total: number; con_mision: number }[];
}

export function resumenPatrullas(moviles: readonly MovilPublico[]): ResumenPatrullas {
  const centrales = new Map<CentralId, { total: number; con_mision: number }>();
  let con_mision = 0;
  let en_ronda = 0;
  for (const m of moviles) {
    const mision = CON_MISION.has(m.estado);
    if (mision) con_mision += 1;
    if (m.estado === "disponible") en_ronda += 1;
    const c = centrales.get(m.central) ?? { total: 0, con_mision: 0 };
    c.total += 1;
    if (mision) c.con_mision += 1;
    centrales.set(m.central, c);
  }
  return {
    total: moviles.length,
    con_mision,
    en_ronda,
    por_central: [...centrales.entries()]
      .map(([central, c]) => ({ central, nombre: nombreCentral(central), color: colorCentral(central), ...c }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
  };
}

export function claseMovil(estado: string): "mision" | "ronda" | "fuera" {
  if (CON_MISION.has(estado)) return "mision";
  if (estado === "disponible") return "ronda";
  return "fuera";
}

export interface AlertaComuna {
  id: string;
  comuna: string;
  codigo: string;
  texto: string;
  emitida_en: string;
  simulada: boolean;
  /** Segunda opinión del agente de IA, con su marca (marcaIA). Null si no hubo. */
  opinion: string | null;
}

/** Marca de un texto de IA: de dónde salió (D33: no dice si es de la demo). */
export function marcaIA(n: { origen: string }): string {
  const origen = n.origen === "red" ? "en vivo" : n.origen === "cache" ? "caché" : n.origen;
  return `IA · ${origen}`;
}

/** Alertas activas de los vigías comunales, la más nueva primero. */
export function alertasDeVigias(ciudad: EstadoCiudad | null | undefined): AlertaComuna[] {
  if (!ciudad) return [];
  return ciudad.vigias
    .flatMap((v) =>
      v.alertas_activas.map((a) => ({
        id: a.id,
        comuna: nombreComuna(a.comuna ?? v.comuna),
        codigo: a.comuna ?? v.comuna,
        texto: a.texto,
        emitida_en: a.emitida_en,
        simulada: a.simulada,
        opinion: a.segunda_opinion
          ? `${a.segunda_opinion.es_hecho ? "Parece un hecho" : "Parece ruido"}: ${a.segunda_opinion.texto} (${marcaIA(a.segunda_opinion)})`
          : null,
      })),
    )
    .sort((a, b) => Date.parse(b.emitida_en) - Date.parse(a.emitida_en));
}

// ─── GeoJSON ─────────────────────────────────────────────────────────────────

type Geometria =
  | { type: "Point"; coordinates: [number, number] }
  | { type: "LineString"; coordinates: Polilinea }
  | { type: "Polygon"; coordinates: Polilinea[] };
export interface Rasgo {
  type: "Feature";
  id?: number;
  properties: Record<string, string | number | boolean | null>;
  geometry: Geometria;
}
export interface Coleccion {
  type: "FeatureCollection";
  features: Rasgo[];
}

export const VACIA: Coleccion = { type: "FeatureCollection", features: [] };
const coleccion = (features: Rasgo[]): Coleccion => ({ type: "FeatureCollection", features });

/** Ruta probable principal de cada incidente vivo (trazo punteado en la ciudad). */
export function rutasCiudadGeo(lista: readonly IncidenteVista[]): Coleccion {
  return coleccion(
    lista
      .filter((i) => i.ruta && i.estado !== "cerrado")
      .map((i) => ({
        type: "Feature",
        properties: { id: i.id, p: i.ruta_p ?? 0.5 },
        geometry: { type: "LineString", coordinates: i.ruta as Polilinea },
      })),
  );
}

/** La ruta favorita del caso: la más probable (con empate, la primera). Null sin rutas dibujables. */
export function favoritaDe(caso: Pick<VistaCaso, "rutas">): string | null {
  let mejor: { id: string; p: number } | null = null;
  for (const r of caso.rutas) if (r.polilinea.length > 1 && (!mejor || r.probabilidad > mejor.p)) mejor = { id: r.id, p: r.probabilidad };
  return mejor?.id ?? null;
}

/**
 * Rutas probables del caso. `peso` (0 a 1) es la probabilidad relativa a la más alta; `favorita`
 * marca la más probable (el mapa la dibuja destacada y las demás tenues, A3).
 */
export function rutasCasoGeo(caso: Pick<VistaCaso, "rutas">): Coleccion {
  const max = Math.max(0, ...caso.rutas.map((r) => r.probabilidad));
  const fav = favoritaDe(caso);
  return coleccion(
    caso.rutas
      .filter((r) => r.polilinea.length > 1)
      .map((r, i) => ({
        type: "Feature",
        properties: { id: r.id, p: r.probabilidad, peso: max > 0 ? r.probabilidad / max : 1, orden: i, favorita: r.id === fav },
        geometry: { type: "LineString", coordinates: r.polilinea },
      })),
  );
}

/** El punto a una fracción (0 a 1) del largo de la línea, medido en grados planos (basta para rótulos). */
export function puntoALo(linea: Polilinea, fraccion: number): [number, number] {
  if (linea.length === 0) return [0, 0];
  const tramos = linea.slice(1).map((b, i) => Math.hypot(b[0] - linea[i][0], b[1] - linea[i][1]));
  let resta = Math.max(0, Math.min(1, fraccion)) * tramos.reduce((a, b) => a + b, 0);
  for (let i = 0; i < tramos.length; i++) {
    if (resta <= tramos[i] && tramos[i] > 0) {
      const f = resta / tramos[i];
      const [a, b] = [linea[i], linea[i + 1]];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    resta -= tramos[i];
  }
  const u = linea[linea.length - 1];
  return [u[0], u[1]];
}

/** Metros aproximados de un punto a una polilínea (equirectangular; sobra para rótulos). */
function metrosALinea(p: [number, number], linea: Polilinea): number {
  const kx = Math.cos((p[1] * Math.PI) / 180) * 111_320;
  const ky = 110_540;
  let min = Infinity;
  for (let i = 1; i < linea.length; i++) {
    const ax = (linea[i - 1][0] - p[0]) * kx, ay = (linea[i - 1][1] - p[1]) * ky;
    const bx = (linea[i][0] - p[0]) * kx, by = (linea[i][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    min = Math.min(min, Math.hypot(ax + dx * t, ay + dy * t));
  }
  return min;
}

/**
 * Dónde va el rótulo de una ruta: desde un tercio del largo hacia el final, el primer punto que
 * queda a más de `separacion_m` de las otras rutas (donde la ruta ya es solo suya). Si comparte
 * todo el trazado, a dos tercios.
 */
export function puntoRotulo(linea: Polilinea, otras: readonly Polilinea[], separacion_m = 120): [number, number] {
  for (const f of [1 / 3, 0.42, 0.5, 0.58, 0.66, 0.75, 0.85, 0.95]) {
    const p = puntoALo(linea, f);
    if (otras.every((o) => o.length < 2 || metrosALinea(p, o) > separacion_m)) return p;
  }
  return puntoALo(linea, 2 / 3);
}

/** "Ruta 2" de "R2"; otro id queda igual. */
export function nombreRuta(id: string): string {
  const m = /^R(\d+)$/.exec(id);
  return m ? `Ruta ${m[1]}` : id;
}

/** Qué señal movió la predicción, en palabras: "avistamiento de patrulla", "otra llamada"… */
export function textoSenalGiro(s: NonNullable<GiroRuta["senal"]>): string {
  const f = s.fuente.toLowerCase();
  if (f === "terreno" || f === "unidad" || f === "patrulla" || f === "radio") return "avistamiento de patrulla";
  if (f === "camara" || f === "cámara" || f === "camaras") return "cámara";
  if (f === "x" || f === "redes") return "post en redes";
  if (s.puerta === "llamada" || f === "llamada") return "otra llamada";
  return "nueva señal";
}

/**
 * El chip del giro (A3): "Ruta 1 → Ruta 2 · por avistamiento de patrulla". Re-anclada, los ids no
 * se comparan: "Rutas recalculadas · por …". `detalle`: la probabilidad de antes y la de ahora de
 * la nueva favorita, solo si es la misma ruta (sin re-anclaje).
 */
export function textoGiro(g: GiroRuta): { titulo: string; detalle: string } {
  const por = g.senal ? ` · por ${textoSenalGiro(g.senal)} (${hora(g.senal.hora)})` : "";
  if (g.reanclada) {
    return { titulo: `Rutas recalculadas desde lo visto${por}`, detalle: `${nombreRuta(g.a.id)} ahora es la más probable (${porcentaje(g.a.probabilidad)})` };
  }
  const antes = g.a.antes === null ? "" : `${porcentaje(g.a.antes).replace(" %", "")} → `;
  return { titulo: `${nombreRuta(g.de.id)} → ${nombreRuta(g.a.id)}${por}`, detalle: `${nombreRuta(g.a.id)}: ${antes}${porcentaje(g.a.probabilidad)}` };
}

/** El giro es de hace poco (respecto de la hora de la vista): vale mostrarlo como novedad. */
export function giroReciente(g: GiroRuta | null | undefined, generadoEn: string, ventanaS = 60): boolean {
  if (!g) return false;
  const d = (Date.parse(generadoEn) - Date.parse(g.hora)) / 1000;
  return Number.isFinite(d) && d <= ventanaS;
}

/** Isócronas de la zona, la más grande primero (así la chica queda arriba). */
export function zonaGeo(caso: Pick<VistaCaso, "zona">): Coleccion {
  if (!caso.zona) return VACIA;
  return coleccion(
    [...caso.zona.isocronas]
      .filter((i) => i.anillo.length >= 4)
      .sort((a, b) => b.minutos - a.minutos)
      .map((i) => ({
        type: "Feature",
        properties: { minutos: i.minutos },
        geometry: { type: "Polygon", coordinates: [i.anillo] },
      })),
  );
}

export function tramosGeo(caso: Pick<VistaCaso, "sin_cobertura">): Coleccion {
  return coleccion(
    caso.sin_cobertura
      .filter((s) => s.tramo.length > 1)
      .map((s) => ({
        type: "Feature",
        properties: { ruta: s.ruta, comuna: nombreComuna(s.comuna), central: nombreCentral(s.central) },
        geometry: { type: "LineString", coordinates: s.tramo },
      })),
  );
}

/** Lo visto: une los puntos de las señales en orden de hora. Con menos de 2 puntos no hay línea. */
export function recorridoGeo(caso: Pick<VistaCaso, "recorrido">): Coleccion {
  if (caso.recorrido.length < 2) return VACIA;
  return coleccion([{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: caso.recorrido } }]);
}

export function sosafeGeo(reportes: readonly ReporteSosafe[]): Coleccion {
  return coleccion(
    reportes.map((r, i) => ({
      type: "Feature",
      id: i,
      properties: { id: r.id, tipo: r.tipo, gravedad: r.gravedad, texto: r.texto, reportado_en: r.reportado_en },
      geometry: { type: "Point", coordinates: [r.lng, r.lat] },
    })),
  );
}

/** Puntos calientes del caso (#26): un punto por coordenada, `n` = hechos en ese punto. */
export function calorGeo(caso: Pick<VistaCaso, "puntos_calientes">): Coleccion {
  const capa = caso.puntos_calientes;
  if (!capa) return VACIA;
  return coleccion(
    capa.puntos.map((p, i) => ({
      type: "Feature",
      id: i,
      properties: { n: p.n, tipos: p.tipos.map(textoTipoHecho).join(", "), ultima: p.ultima },
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    })),
  );
}

// ─── Contexto del lugar (#26, #30) ───────────────────────────────────────────

/** Nombres de los tipos de `hechos` (los de backend/mcp/src/hechos.ts, copiados). */
const TIPO_HECHO_TEXTO: Readonly<Record<string, string>> = {
  "robo-vehiculo": "Robo de vehículo",
  "robo-violento": "Robo violento",
  "robo-sorpresa": "Robo por sorpresa",
  "robo-fuerza": "Robo con fuerza",
  "robo-comercio": "Robo a comercio",
  "robo-domicilio": "Robo en domicilio",
  "robo-otros": "Otros robos",
  persecucion: "Persecución",
  receptacion: "Receptación",
  "violencia-intrafamiliar": "Violencia intrafamiliar",
  "delito-sexual": "Delito sexual",
  danos: "Daños",
  desorden: "Desórdenes",
  "desorden-publico": "Desórdenes públicos",
  "consumo-via-publica": "Consumo en la vía pública",
  menores: "Menores involucrados",
};

/** "robo-vehiculo" → "Robo de vehículo"; un tipo nuevo, con los guiones como espacios. */
export function textoTipoHecho(tipo: string): string {
  if (TIPO_HECHO_TEXTO[tipo]) return TIPO_HECHO_TEXTO[tipo];
  const t = tipo.replace(/-/g, " ").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : "Hecho";
}

const NUMERO = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });
/** 92.6 → "92,6". */
export const numero = (n: number) => NUMERO.format(n);

/** "Hechos recientes, 06/11 a 06/12/2026" con mayúscula: el período tal como lo manda argos-agents. */
export function periodoCalor(capa: Pick<CapaPuntosCalientes, "periodo">): string {
  const t = capa.periodo.texto;
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}

/** Línea de la leyenda del mapa: período, cuántos hechos y de dónde salen. */
export function leyendaCalor(capa: CapaPuntosCalientes): string {
  return `${periodoCalor(capa)} · ${capa.total} ${capa.total === 1 ? "hecho" : "hechos"} · prensa y redes, sin verificar`;
}

export type PiezaLeyenda = "favorita" | "otras" | "visto" | "zona" | "interceptar" | "tramo" | "salida" | "captura";

/**
 * Leyenda del caso: solo lo que el mapa dibuja ahora, en el orden de lectura. Con el auto atrapado
 * el mapa apaga rutas, zona, intercepciones y huecos: queda lo visto y la marca de captura.
 */
export function leyendaCaso(
  caso: Pick<VistaCaso, "rutas" | "recorrido" | "zona" | "puntos" | "sin_cobertura">,
  atrapado: boolean,
): { pieza: PiezaLeyenda; texto: string }[] {
  const piezas: { pieza: PiezaLeyenda; texto: string }[] = [];
  const rutas = caso.rutas.filter((r) => r.polilinea.length > 1).length;
  if (!atrapado && rutas > 0) piezas.push({ pieza: "favorita", texto: "Ruta más probable" });
  if (!atrapado && rutas > 1) piezas.push({ pieza: "otras", texto: "Otras rutas" });
  if (caso.recorrido.length > 1) piezas.push({ pieza: "visto", texto: atrapado ? "Recorrido visto" : "Lo visto" });
  const minutos = [...new Set((caso.zona?.isocronas ?? []).filter((i) => i.anillo.length >= 4).map((i) => i.minutos))].sort((a, b) => a - b);
  if (!atrapado && minutos.length > 0) piezas.push({ pieza: "zona", texto: `Alcance ${minutos.join(" · ")} min` });
  if (!atrapado && caso.puntos.some((p) => p.unidad)) piezas.push({ pieza: "interceptar", texto: "Intercepción" });
  if (!atrapado && caso.sin_cobertura.some((s) => s.tramo.length > 1)) piezas.push({ pieza: "tramo", texto: "Tramo sin unidad" });
  if (!atrapado && caso.puntos.some((p) => !p.unidad)) piezas.push({ pieza: "salida", texto: "Salida sin cubrir" });
  if (atrapado) piezas.push({ pieza: "captura", texto: "Captura" });
  return piezas;
}

/** Texto del popup de un punto caliente. */
export function detalleCalor(p: { n: number; tipos: string; ultima: string }): string {
  const [a, m, d] = p.ultima.split("-");
  const fecha = d && m && a ? `${d}/${m}/${a}` : p.ultima;
  return `${p.n} ${p.n === 1 ? "hecho" : "hechos"} · último ${fecha} · prensa y redes, sin verificar`;
}

/** Sector del plan del turno: "Unidad vecinal C1 (LAS CONDES) · daño esperado 92,6 · 1 móvil en el plan". */
export function textoSectorPlan(ctx: ContextoPlanCaso): string {
  const s = ctx.sector;
  if (!s) return "La comuna del origen no tiene plan del turno: sus móviles usan el sector fijo.";
  const moviles = s.moviles_plan === 0 ? "sin móviles en el plan" : `${s.moviles_plan} ${s.moviles_plan === 1 ? "móvil" : "móviles"} en el plan`;
  return `${s.nombre} · daño esperado ${numero(s.dano_esperado)} · ${numero(s.casos)} casos estimados · ${moviles}`;
}

/** Caja [[oeste, sur], [este, norte]] de varias líneas. Sin puntos: null. */
export function caja(lineas: readonly Polilinea[]): [[number, number], [number, number]] | null {
  let o = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const l of lineas) {
    for (const [lon, lat] of l) {
      o = Math.min(o, lon);
      e = Math.max(e, lon);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
  }
  return Number.isFinite(o) ? [[o, s], [e, n]] : null;
}

/** Encuadre del caso: rutas, isócrona de 5 min (o la menor) y lo visto. */
export function cajaCaso(caso: VistaCaso): [[number, number], [number, number]] | null {
  const isos = caso.zona?.isocronas ?? [];
  const zona = isos.find((i) => i.minutos === 5) ?? [...isos].sort((a, b) => a.minutos - b.minutos)[0];
  return caja([...caso.rutas.map((r) => r.polilinea), zona?.anillo ?? [], caso.recorrido]);
}

// ─── Propuestas y decisiones ─────────────────────────────────────────────────

/** Centrales para "Ver como": la general, las sumadas al incidente y las dueñas de propuestas. */
export function centralesVerComo(
  caso: VistaCaso | null | undefined,
  yo?: { modo?: "asignada" | "sin_asignar" | "demo"; central?: CentralId | null } | null,
): CentralId[] {
  // Con central asignada (ARGOS_CENTRALES en argos-web): la general y la suya. Sin asignar: la general.
  if (yo?.modo === "asignada" && yo.central) return ["general", yo.central];
  if (yo?.modo === "sin_asignar") return ["general"];
  const ids = new Set<CentralId>();
  for (const c of caso?.incidente.centrales ?? []) ids.add(c.central);
  for (const p of caso?.propuestas ?? []) ids.add(p.central);
  return ["general", ...[...ids].sort((a, b) => nombreCentral(a).localeCompare(nombreCentral(b), "es"))];
}

/** Las propuestas que ve esa central: la general ve todas; una central, las suyas. Pendientes primero. Sin vencidas. */
export function propuestasPara(caso: VistaCaso, central: CentralId): PropuestaCaso[] {
  const vigentes = caso.propuestas.filter((p) => p.estado !== "vencida");
  const lista = central === "general" ? vigentes : vigentes.filter((p) => p.central === central);
  return [...lista].sort((a, b) => Number(b.estado === "pendiente") - Number(a.estado === "pendiente"));
}

/** Las vencidas de esa central (aparte y sin botones). Acepta un argos-agents que aún las mezcla. */
export function vencidasPara(caso: VistaCaso, central: CentralId): PropuestaCaso[] {
  const lista = [...(caso.propuestas_vencidas ?? []), ...caso.propuestas.filter((p) => p.estado === "vencida")];
  return central === "general" ? lista : lista.filter((p) => p.central === central);
}

/** Solo la central dueña decide, y solo lo pendiente que argos-agents marca como confirmable. */
export function puedeDecidir(p: PropuestaCaso, central: CentralId): boolean {
  return central !== "general" && p.central === central && p.estado === "pendiente" && p.puede_confirmar;
}

/**
 * Con qué central cierra el caso esta persona: la de su cuenta o, sin central asignada (admin en
 * modo demo), la que está en «Ver como». Si el caso tiene centrales sumadas, tiene que ser una de
 * ellas. Devuelve el porqué cuando no puede (argos-agents vuelve a validar).
 */
export function centralQueCierra(
  caso: VistaCaso,
  como: CentralId,
  yo?: { modo?: "asignada" | "sin_asignar" | "demo"; central?: CentralId | null } | null,
): { central: CentralId } | { porQue: string } {
  if (yo?.modo === "sin_asignar") return { porQue: "Tu cuenta no tiene central asignada: no cierra casos." };
  const central = yo?.modo === "asignada" && yo.central ? yo.central : como;
  if (central === "general") return { porQue: "Para cerrar, elige una central en «Ver como»." };
  const sumadas = caso.incidente.centrales.map((c) => c.central);
  if (sumadas.length && !sumadas.includes(central)) return { porQue: `${nombreCentral(central)} no está en este caso: no puede cerrarlo.` };
  return { central };
}

export type Accion = "confirmar" | "rechazar" | "frenar";

/**
 * Cuerpo de la decisión que el operador toma con un clic. Un solo rechazo explícito con motivo:
 * «Frenar» en la ventana de veto (D32, `resultado: "frenada"`: no se ejecuta) y «Rechazar» en
 * una propuesta que espera aprobación (`resultado: "rechazada"`). argos-agents los guarda como
 * rechazo (`rechazada: true`). No lleva operador: argos-web lo pone con la identidad de
 * la sesión de Argos. Devuelve un texto de error si falta el motivo.
 */
export function cuerpoDecision(accion: Accion, motivo = ""): CuerpoDecision | string {
  if (accion === "confirmar") return { resultado: "confirmada" };
  const porque = motivo.trim();
  if (accion === "frenar") {
    if (porque.length < 3) return "Di en pocas palabras por qué la frenas.";
    return { resultado: "frenada", cambio: porque.slice(0, 450) };
  }
  if (porque.length < 3) return "Di en pocas palabras por qué la rechazas.";
  return { resultado: "rechazada", cambio: porque.slice(0, 450) };
}

/**
 * Cuerpo de «Cambiar» con la opción elegida entre las alternativas: argos-agents recalcula la
 * opción con el motor y ejecuta esa versión. El texto es el que vio el operador (textoCambio).
 */
export function cuerpoCambio(alt: AlternativasPropuesta, unidad: string, punto: string): CuerpoDecision | string {
  const texto = textoCambio(alt, unidad, punto);
  if (!texto) return "Elige otra unidad u otro punto que el motor haya calculado.";
  return { resultado: "cambiada", cambio: texto, alternativa: { unidad, punto } };
}

/** Quita el prefijo que pone argos-agents a un rechazo o un freno ("Rechazada por el operador: …"). */
export function sinPrefijoRechazo(texto: string): string {
  return texto.replace(/^(rechazada|frenada) por el operador(:\s*|\.$)/i, "");
}

/** Segundos que le quedan a la ventana de veto (D32), con el reloj de la página. Null si no hay ventana. */
export function segundosVeto(p: Pick<PropuestaCaso, "autonomia" | "vence_en" | "estado">, ahora: number): number | null {
  if (p.autonomia !== "veto" || p.estado !== "pendiente" || !p.vence_en) return null;
  const fin = Date.parse(p.vence_en);
  if (!Number.isFinite(fin)) return null;
  return Math.max(0, Math.ceil((fin - ahora) / 1000));
}

/**
 * Normaliza un cuerpo de decisión que llega a /api/argos (worker.ts) y le pone el `operador` que
 * sale de la sesión de Argos: el `operador` del cuerpo se ignora. `resultado: "rechazada"` lleva
 * el motivo en `cambio` o `motivo`.
 */
export function normalizarDecision(
  cuerpo: unknown,
  operador: string,
): { ok: true; datos: DatosDecision } | { ok: false; error: string } {
  if (!cuerpo || typeof cuerpo !== "object") return { ok: false, error: "Falta el cuerpo de la decisión (JSON)." };
  const quien = operador.trim();
  if (!quien) return { ok: false, error: "Falta el operador: la decisión la toma una persona identificada." };
  const c = cuerpo as Record<string, unknown>;
  const cambio = typeof c.cambio === "string" ? c.cambio.trim() : typeof c.motivo === "string" ? c.motivo.trim() : "";
  switch (c.resultado) {
    case "confirmada":
      return { ok: true, datos: { resultado: "confirmada", operador: quien } };
    case "cambiada": {
      const alt = c.alternativa as Record<string, unknown> | undefined;
      const valido = (x: unknown): x is string => typeof x === "string" && /^[\w-]{1,64}$/.test(x);
      if (alt !== undefined && (!alt || !valido(alt.unidad) || !valido(alt.punto))) {
        return { ok: false, error: "La alternativa lleva la unidad y el punto elegidos." };
      }
      if (cambio.length < 3 && !alt) return { ok: false, error: "Si cambias la propuesta, elige otra unidad u otro punto." };
      const alternativa = alt ? { alternativa: { unidad: alt.unidad as string, punto: alt.punto as string } } : {};
      return { ok: true, datos: { resultado: "cambiada", operador: quien, ...(cambio ? { cambio: cambio.slice(0, 500) } : {}), ...alternativa } };
    }
    case "frenada":
    case "rechazada": {
      const r = cuerpoDecision(c.resultado === "frenada" ? "frenar" : "rechazar", sinPrefijoRechazo(cambio));
      return typeof r === "string" ? { ok: false, error: r } : { ok: true, datos: { ...r, operador: quien } };
    }
    default:
      return { ok: false, error: 'resultado debe ser "confirmada", "cambiada", "frenada" o "rechazada".' };
  }
}

type DecisionCaso = VistaCaso["decisiones"][number];

/**
 * "Ejecutó" (el sistema, sin veto), "Confirmó", "Cambió", "Frenó" o "Rechazó". Acepta el rechazo
 * viejo (cambiada con el prefijo).
 */
export function verboDecision(d: Pick<DecisionCaso, "resultado" | "cambio"> & Partial<Pick<DecisionCaso, "decidido_por">>): string {
  if (d.decidido_por === "sistema") return "Ejecutó sin veto";
  if (/^frenada por el operador/i.test(d.cambio ?? "") || d.resultado === "frenada") return "Frenó";
  if (d.resultado === "rechazada" || (d.resultado === "cambiada" && /^rechazada por el operador:/i.test(d.cambio ?? ""))) return "Rechazó";
  return d.resultado === "confirmada" ? "Confirmó" : "Cambió";
}

/** true si la propuesta es un aviso del playbook a otra central (no mueve ninguna unidad). */
export function esAvisoPlaybook(p: Pick<PropuestaCaso, "accion">): boolean {
  return p.accion === "aviso.enviar";
}

/**
 * Texto de la insignia de una propuesta. Sale de la decisión cuando la hay: lo que ejecutó el
 * sistema al vencer la ventana (D32) no es «Confirmada» y lo frenado no es «Rechazada». Un aviso
 * del playbook ya ejecutado dice «Avisado» (preparado, no se envía a nadie real).
 */
export function textoEstadoPropuesta(
  p: Pick<PropuestaCaso, "estado" | "accion">,
  d?: (Pick<DecisionCaso, "resultado" | "cambio"> & Partial<Pick<DecisionCaso, "decidido_por">>) | null,
): string {
  if (esAvisoPlaybook(p) && p.estado === "confirmada") return "Avisado";
  if (d) {
    const verbo = verboDecision(d);
    if (verbo === "Ejecutó sin veto") return "Ejecutada sin veto";
    if (verbo === "Frenó") return "Frenada";
    if (verbo === "Rechazó") return "Rechazada";
  }
  return ESTADO_PROPUESTA_TEXTO[p.estado] ?? p.estado;
}

/** Quién decidió: el sistema (D32) o la cuenta, solo si la ve esta central (argos-agents manda null a las otras). */
export function quienDecidio(d: Pick<DecisionCaso, "central" | "operador"> & Partial<Pick<DecisionCaso, "decidido_por">>): string {
  if (d.decidido_por === "sistema") return "Argos (sistema)";
  return d.operador ?? `operador de ${nombreCentral(d.central)}`;
}

/** Avisos armados del caso, el más nuevo primero. */
export function avisosDelCaso(caso: Pick<VistaCaso, "avisos">) {
  return [...(caso.avisos ?? [])].sort((a, b) => Date.parse(b.armado_en) - Date.parse(a.armado_en));
}

// ─── Cambiar una propuesta ───────────────────────────────────────────────────

export type OpcionAlternativa = AlternativasPropuesta["opciones"][number];

/** La opción calculada por el motor para esa unidad y ese punto, o null. */
export function opcionAlternativa(alt: AlternativasPropuesta, unidad: string, punto: string): OpcionAlternativa | null {
  return alt.opciones.find((o) => o.unidad === unidad && o.punto === punto) ?? null;
}

/** La original recalculada ahora (misma unidad y mismo punto de la propuesta). */
export function opcionOriginal(alt: AlternativasPropuesta): OpcionAlternativa | null {
  return alt.original.unidad ? opcionAlternativa(alt, alt.original.unidad, alt.original.punto) : null;
}

/** "margen 1 min 20 s", "llega 30 s tarde" o "sin llegada del auto". */
export function textoMargen(margen: number | null | undefined): string {
  if (margen == null) return "sin llegada del auto";
  return margen >= 0 ? `margen ${duracion(margen)}` : `llega ${duracion(-margen)} tarde`;
}

/**
 * Texto del cambio que se guarda en la decisión ("cambiada"). Null si no cambia nada o la
 * opción no existe: así no se registra un cambio que no calculó el motor.
 */
export function textoCambio(alt: AlternativasPropuesta, unidad: string, punto: string): string | null {
  const o = opcionAlternativa(alt, unidad, punto);
  if (!o) return null;
  const otraUnidad = unidad !== alt.original.unidad;
  const otroPunto = punto !== alt.original.punto;
  if (!otraUnidad && !otroPunto) return null;
  const nombre = (id: string) => alt.puntos.find((p) => p.id === id)?.nombre ?? id;
  const partes: string[] = [];
  if (otraUnidad) partes.push(`${unidad} en vez de ${alt.original.unidad ?? "sin unidad"}`);
  if (otroPunto) partes.push(`punto «${nombre(punto)}» en vez de «${nombre(alt.original.punto)}»`);
  const original = opcionOriginal(alt);
  const antes = original ? ` (la original, recalculada: ${textoMargen(original.margen_s)})` : "";
  const fuente = o.eta_fuente === "matriz" ? "matriz de rutas" : "línea recta, sin matriz";
  return `Cambio: ${partes.join("; ")}. Llega en ${duracion(o.eta_unidad_s)}, ${textoMargen(o.margen_s)}${antes}. Fuente: ${fuente}.`.slice(0, 500);
}

// ─── Tiempo ──────────────────────────────────────────────────────────────────

/** "hace 3 min", "hace 2 h", "recién". */
export function hace(iso: string | null | undefined, ahora: number): string {
  if (!iso) return "";
  const s = Math.round((ahora - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return "";
  if (s < 45) return "recién";
  const min = Math.round(s / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}

/** 159 → "2 min 39 s"; 45 → "45 s". */
export function duracion(segundos: number | null | undefined): string {
  if (segundos == null || !Number.isFinite(segundos)) return "—";
  const s = Math.max(0, Math.round(segundos));
  const m = Math.floor(s / 60);
  if (m === 0) return `${s} s`;
  return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
}

/** Cuánto le queda a una propuesta: "vence en 2:10" o "vencida". */
export function vence(iso: string | null | undefined, ahora: number): string {
  if (!iso) return "";
  const s = Math.round((Date.parse(iso) - ahora) / 1000);
  if (!Number.isFinite(s)) return "";
  if (s <= 0) return "vencida";
  return `vence en ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const HORA = new Intl.DateTimeFormat("es-CL", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "America/Santiago",
});

/** Hora de Santiago, "21:04:09". */
export function hora(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "—" : HORA.format(ms);
}

export function porcentaje(p: number): string {
  return `${Math.round(p * 100)} %`;
}

// ─── Quién está en el caso ───────────────────────────────────────────────────

type ConFinal = VistaCaso & { final?: { resultado: "atrapado" | "escapado"; unidad: string | null } | null };

/**
 * Las unidades despachadas a este caso: las que el servidor marca `asignada` y, con un hack-agents
 * anterior, las de una propuesta ejecutada que siguen con misión. La que lo atrapó va primero;
 * después las que van en camino y las que esperan en la escena.
 */
export function asignadasDelCaso(c: VistaCaso): UnidadCaso[] {
  const captura = (c as ConFinal).final?.unidad ?? null;
  const ejecutadas = new Set(
    c.propuestas.flatMap((p) => (p.unidad && (p.estado === "confirmada" || p.estado === "cambiada") ? [p.unidad] : [])),
  );
  for (const d of c.decisiones) if (d.cambio_a && d.resultado !== "frenada" && d.resultado !== "rechazada") ejecutadas.add(d.cambio_a.unidad);
  const orden = (u: UnidadCaso) => (u.id === captura ? 0 : u.estado === "en_ruta" || u.estado === "asignada" ? 1 : 2);
  return c.unidades
    .filter((u) => u.id === captura || u.asignada === true || (u.asignada === undefined && ejecutadas.has(u.id) && CON_MISION.has(u.estado)))
    .sort((a, b) => orden(a) - orden(b) || a.id.localeCompare(b.id));
}

/** «92 km/h», «quieta» o null si no se sabe. No dice «detenida»: se confunde con una detención. */
export function textoVelocidad(kmh: number | null | undefined): string | null {
  if (kmh == null || !Number.isFinite(kmh)) return null;
  return kmh < 1 ? "quieta" : `${Math.round(kmh)} km/h`;
}

export interface Sospechoso {
  lng: number;
  lat: number;
  /** Hora del último avistamiento (ISO). */
  hora: string;
  /** Quién lo vio: «Cámara municipal», «Llamada»… */
  fuente: string | null;
  /** Lo que estima el motor (D30: no es la velocidad real, que nadie ve). */
  kmh: number | null;
  /** La patrulla que lo tiene a la vista y lo sigue. Con ella, el punto es el de ahora, no el último visto. */
  a_la_vista?: string | null;
}

/** Metros que va el auto delante de la patrulla que lo sigue (config del mundo: contacto.atras_m). */
export const ADELANTE_DE_PATRULLA_M = 60;

/**
 * El punto `metros` más allá de `hasta`, en el sentido `desde` → `hasta`. Si casi no se movió
 * (< 3 m), `hasta`: sin sentido de marcha no se adivina hacia dónde va.
 */
export function adelantar(desde: [number, number] | null, hasta: [number, number], metros: number): [number, number] {
  if (!desde) return hasta;
  const coslat = Math.cos((hasta[1] * Math.PI) / 180);
  const dx = (hasta[0] - desde[0]) * 111_320 * coslat;
  const dy = (hasta[1] - desde[1]) * 111_320;
  const d = Math.hypot(dx, dy);
  if (d < 3) return hasta;
  return [hasta[0] + ((dx / d) * metros) / (111_320 * coslat), hasta[1] + ((dy / d) * metros) / 111_320];
}

/**
 * De las que lo siguen (la de contacto y su apoyo), la que va adelante: las demás quedan detrás de
 * ella en su sentido de marcha. Sin sentido de marcha, la primera.
 */
export function deLaPunta<U extends { id: string; lon: number; lat: number }>(siguen: readonly U[], previa: (id: string) => [number, number] | null): U | null {
  if (siguen.length < 2) return siguen[0] ?? null;
  for (const u of siguen) {
    const p = previa(u.id);
    if (!p) continue;
    const dir = [u.lon - p[0], u.lat - p[1]];
    if (Math.hypot(dir[0], dir[1]) < 1e-7) continue;
    if (siguen.every((o) => o === u || (o.lon - u.lon) * dir[0] + (o.lat - u.lat) * dir[1] < 0)) return u;
  }
  return siguen[0];
}

/**
 * Con una patrulla siguiéndolo, el auto está a la vista: se dibuja donde va ella, unos metros
 * adelante en su sentido de marcha (`previa`: su posición en la lectura anterior). Si la patrulla lo
 * pierde, deja de seguirlo y vuelve el último avistamiento (sospechosoDe).
 */
export function sospechosoALaVista(c: VistaCaso, previa: (id: string) => [number, number] | null): Sospechoso | null {
  if (c.resultado != null || (c as ConFinal).final != null) return null;
  const u = deLaPunta(c.unidades.filter((x) => x.siguiendo === true), previa);
  if (!u) return null;
  const [lng, lat] = adelantar(previa(u.id), [u.lon, u.lat], ADELANTE_DE_PATRULLA_M);
  return { lng, lat, hora: u.actualizada_en, fuente: "terreno", kmh: u.velocidad_kmh ?? c.zona?.velocidad_kmh ?? null, a_la_vista: u.id };
}

/** El auto que huye, tal como lo vio el sistema la última vez. Null sin avistamiento o con el caso resuelto. */
export function sospechosoDe(c: VistaCaso): Sospechoso | null {
  const u = c.ultimo_avistamiento;
  if (!u || c.resultado != null || (c as ConFinal).final != null) return null;
  const s = c.senales.find((x) => x.id === u.senal_id);
  return { lng: u.lon, lat: u.lat, hora: u.hora, fuente: s ? s.fuente : null, kmh: c.zona?.velocidad_kmh ?? null };
}

const FUENTE_SENAL: Readonly<Record<string, string>> = {
  camara: "cámara",
  terreno: "patrulla en terreno",
  llamada: "llamada",
  vecino: "vecino",
};

/** «camara» → «cámara». Lo que no se conoce, tal cual. */
export function textoFuenteSenal(fuente: string): string {
  return FUENTE_SENAL[fuente] ?? fuente;
}
