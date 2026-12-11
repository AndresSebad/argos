// Lo que dibuja el mapa táctico del caso, calculado desde la vista del caso (puro, se prueba en Node).
//
// - Cortes: la unidad despachada a cortar (interceptar o cubrir), con su punto, la ruta que corta
//   y cuánto antes que el auto llega. El mapa los marca como una barrera sobre la ruta.
// - Marcas de tiempo: cada 30 s sobre la ruta más probable, desde donde va el auto.
// - Carrera por ruta: por cada ruta, cuándo llega el auto, quién la corta y con qué margen.
// - Hueco: la ruta más probable sin nadie que la corte, y quién lo sigue.
// - Etiqueta de cada unidad del caso: qué hace, en mayúsculas cortas («SIGUE · 41 km/h»).
//
// Lo que no sirvió (un intento fallido, un corte que quedó atrás) no se dibuja: va a la bitácora.

import { textoTipo } from "./adaptadores.ts";
import { cardinal, type Hito, hitosDelCaso, rumbo } from "./hitos.ts";
import type { CentralId, PropuestaCaso, RutaResumen, VistaCaso } from "./tipos.ts";
import { siglaUnidad } from "./unidades.ts";

type LngLat = [number, number];
type UnidadCaso = VistaCaso["unidades"][number];

const ROLES_CORTE = new Set(["interceptar", "cubrir"]);
/** A menos de esto de su punto, la unidad está en posición. */
const EN_POSICION_M = 60;
/** Un punto de la vista a menos de esto del destino es el mismo punto. */
const MISMO_PUNTO_M = 150;

/** Metros entre dos puntos (equirectangular, sobra para < 50 km). */
export function metros(a: LngLat, b: LngLat): number {
  const x = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180)) * 111_320;
  const y = (b[1] - a[1]) * 110_540;
  return Math.hypot(x, y);
}

/** Rumbo de `a` a `b`, en grados desde el norte (0 a 360). */
export function rumboEntre(a: LngLat, b: LngLat): number {
  const x = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  const y = b[1] - a[1];
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

/** Proyección de un punto sobre la línea: metros desde el inicio, distancia y tramo. */
export function proyectar(linea: readonly LngLat[], p: LngLat): { metros: number; distancia: number; tramo: number } {
  let mejor = { metros: 0, distancia: Infinity, tramo: 0 };
  let acumulado = 0;
  for (let i = 0; i < linea.length - 1; i++) {
    const a = linea[i];
    const b = linea[i + 1];
    const largo = metros(a, b);
    const kx = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180)) * 111_320;
    const ky = 110_540;
    const [ax, ay, bx, by, px, py] = [a[0] * kx, a[1] * ky, b[0] * kx, b[1] * ky, p[0] * kx, p[1] * ky];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    const d = Math.hypot(ax + dx * t - px, ay + dy * t - py);
    if (d < mejor.distancia) mejor = { metros: acumulado + largo * t, distancia: d, tramo: i };
    acumulado += largo;
  }
  return mejor;
}

/** El punto a `m` metros del inicio de la línea y el rumbo del tramo. */
export function puntoEn(linea: readonly LngLat[], m: number): { punto: LngLat; rumbo: number } | null {
  if (linea.length < 2) return null;
  let resta = Math.max(0, m);
  for (let i = 0; i < linea.length - 1; i++) {
    const a = linea[i];
    const b = linea[i + 1];
    const largo = metros(a, b);
    if (largo <= 0) continue;
    if (resta <= largo) {
      const f = resta / largo;
      return { punto: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], rumbo: rumboEntre(a, b) };
    }
    resta -= largo;
  }
  return null;
}

export function largo(linea: readonly LngLat[]): number {
  let m = 0;
  for (let i = 0; i < linea.length - 1; i++) m += metros(linea[i], linea[i + 1]);
  return m;
}

/** km/h del auto en la ruta: largo / duración del motor; sin duración, la de la zona; si no, 40. */
export function kmhRuta(r: Pick<RutaResumen, "polilinea" | "duracion_s">, zona: number | null | undefined): number {
  if (r.duracion_s && r.duracion_s > 0) {
    const k = (largo(r.polilinea as LngLat[]) / r.duracion_s) * 3.6;
    if (k > 5) return k;
  }
  return zona && zona > 0 ? zona : 40;
}

export interface MarcaTiempo {
  lng: number;
  lat: number;
  /** Rumbo de la ruta ahí (la marca va perpendicular). */
  rumbo: number;
  /** Segundos desde ahora: 30, 60… */
  s: number;
}

/** Marcas cada `cada_s` sobre la ruta, desde donde va el auto (`desde`), hasta `max` marcas. */
export function marcasTiempo(linea: readonly LngLat[], kmh: number, desde: LngLat | null, cada_s = 30, max = 6): MarcaTiempo[] {
  if (linea.length < 2 || kmh <= 0) return [];
  const inicio = desde ? proyectar(linea, desde).metros : 0;
  const total = largo(linea);
  const paso = (kmh / 3.6) * cada_s;
  const marcas: MarcaTiempo[] = [];
  for (let k = 1; k <= max; k++) {
    const m = inicio + paso * k;
    if (m > total) break;
    const p = puntoEn(linea, m);
    if (p) marcas.push({ lng: p.punto[0], lat: p.punto[1], rumbo: p.rumbo, s: cada_s * k });
  }
  return marcas;
}

/** «+1:30». */
export function textoMarca(s: number): string {
  return `+${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

export interface MisionCaso {
  unidad: string;
  central: CentralId;
  rol: PropuestaCaso["rol"];
  destino: LngLat;
  nombre: string | null;
  margen_s: number | null;
  /** Se sumó de apoyo detrás de la que lo sigue. */
  apoyo: boolean;
}

/**
 * La misión ejecutada de cada unidad (propuesta confirmada o cambiada; la decidida más tarde manda),
 * con el cambio de unidad o punto si lo hubo. Nada pendiente ni frenado.
 */
export function misionesDelCaso(c: Pick<VistaCaso, "propuestas" | "decisiones">): Map<string, MisionCaso> {
  const decisiones = new Map(c.decisiones.map((d) => [d.propuesta_id, d]));
  const hora = (id: string) => Date.parse(decisiones.get(id)?.hora ?? "") || 0;
  const m = new Map<string, MisionCaso>();
  for (const p of [...c.propuestas].sort((a, b) => hora(a.id) - hora(b.id))) {
    if (!p.unidad || p.accion === "aviso.enviar") continue;
    if (p.estado !== "confirmada" && p.estado !== "cambiada") continue;
    const d = decisiones.get(p.id);
    if (d && (d.resultado === "frenada" || d.resultado === "rechazada")) continue;
    const cambio = d?.cambio_a ?? null;
    const unidad = cambio?.unidad ?? p.unidad;
    const destino = cambio?.destino ?? p.destino;
    if (cambio && cambio.unidad !== p.unidad) m.delete(p.unidad);
    m.set(unidad, {
      unidad,
      central: p.central,
      rol: p.rol,
      destino: [destino.lon, destino.lat],
      nombre: destino.nombre,
      margen_s: cambio ? cambio.margen_s : p.margen_s,
      apoyo: /de apoyo/i.test(p.motivo),
    });
  }
  return m;
}

export interface CorteMapa {
  id: string;
  /** La primera unidad del punto (por id); `unidades` trae todas las que cortan ahí. */
  unidad: string;
  unidades: string[];
  central: CentralId;
  ruta: string | null;
  lng: number;
  lat: number;
  /** Segundos que llega antes que el auto (null: no se sabe). */
  margen_s: number | null;
  /** Rumbo de la ruta en el punto (la barrera va perpendicular). */
  rumbo: number | null;
  en_posicion: boolean;
}

/** La ruta del punto: la del punto de la vista más cercano, la que dice el nombre o la más cercana. */
function rutaDe(c: Pick<VistaCaso, "puntos" | "rutas">, destino: LngLat, nombre: string | null): { ruta: string | null; margen_s: number | null } {
  const cerca = c.puntos
    .map((p) => ({ p, d: metros([p.lon, p.lat], destino) }))
    .filter((x) => x.d <= MISMO_PUNTO_M)
    .sort((a, b) => a.d - b.d)[0];
  if (cerca) return { ruta: cerca.p.ruta, margen_s: cerca.p.margen_s };
  const dicho = nombre ? /ruta (R\d+)/i.exec(nombre)?.[1] ?? null : null;
  if (dicho && c.rutas.some((r) => r.id === dicho)) return { ruta: dicho, margen_s: null };
  const mejor = c.rutas
    .filter((r) => r.polilinea.length > 1)
    .map((r) => ({ id: r.id, d: proyectar(r.polilinea as LngLat[], destino).distancia }))
    .sort((a, b) => a.d - b.d)[0];
  return { ruta: mejor && mejor.d <= MISMO_PUNTO_M ? mejor.id : null, margen_s: null };
}

/**
 * Los cortes del caso: unidades con misión de cortar que siguen en ella (yendo o esperando en su
 * punto). Con el caso resuelto, ninguno.
 */
export function cortesDelCaso(c: VistaCaso): CorteMapa[] {
  const final = (c as VistaCaso & { final?: unknown }).final;
  if (c.resultado != null || final != null || c.incidente.estado === "cerrado") return [];
  const unidades = new Map(c.unidades.map((u) => [u.id, u]));
  const cortes: CorteMapa[] = [];
  for (const m of misionesDelCaso(c).values()) {
    if (!ROLES_CORTE.has(m.rol)) continue;
    const u = unidades.get(m.unidad);
    if (!u || u.siguiendo || (u.estado !== "en_ruta" && u.estado !== "asignada" && u.estado !== "ocupada")) continue;
    const { ruta, margen_s } = rutaDe(c, m.destino, m.nombre);
    const linea = ruta ? (c.rutas.find((r) => r.id === ruta)?.polilinea as LngLat[] | undefined) : undefined;
    let rumbo: number | null = null;
    if (linea && linea.length > 1) {
      const pr = proyectar(linea, m.destino);
      rumbo = rumboEntre(linea[pr.tramo], linea[pr.tramo + 1]);
    }
    cortes.push({
      id: `corte-${m.unidad}`,
      unidad: m.unidad,
      unidades: [m.unidad],
      central: m.central,
      ruta,
      lng: m.destino[0],
      lat: m.destino[1],
      margen_s: m.margen_s ?? margen_s,
      rumbo,
      en_posicion: u.estado === "ocupada" || metros([u.lon, u.lat], m.destino) <= EN_POSICION_M,
    });
  }
  return cortes.sort((a, b) => a.unidad.localeCompare(b.unidad));
}

/**
 * Un corte por punto: las unidades que cortan en el mismo lugar (a menos de 60 m) van juntas en
 * una sola barrera, con el mejor margen. En posición si alguna ya llegó.
 */
export function cortesPorPunto(cortes: readonly CorteMapa[]): CorteMapa[] {
  const grupos: CorteMapa[] = [];
  for (const x of cortes) {
    const g = grupos.find((y) => y.ruta === x.ruta && metros([y.lng, y.lat], [x.lng, x.lat]) <= EN_POSICION_M);
    if (!g) {
      grupos.push({ ...x, unidades: [...x.unidades] });
      continue;
    }
    g.unidades.push(...x.unidades);
    g.en_posicion ||= x.en_posicion;
    if (x.margen_s != null && (g.margen_s == null || x.margen_s > g.margen_s)) g.margen_s = x.margen_s;
  }
  return grupos;
}

export interface FilaCarrera {
  ruta: string;
  probabilidad: number;
  favorita: boolean;
  /** Segundos del auto: al punto de corte si hay; si no, el viaje entero de la ruta. */
  auto_s: number | null;
  corte: { unidad: string; central: CentralId; en_posicion: boolean } | null;
  margen_s: number | null;
}

/** Por cada ruta (≥ 5 %, la más probable primero): quién la corta, cuándo llega el auto y el margen. */
export function carreraPorRuta(c: VistaCaso, cortes: readonly CorteMapa[] = cortesDelCaso(c)): FilaCarrera[] {
  const rutas = c.rutas.filter((r) => r.polilinea.length > 1 && r.probabilidad >= 0.05).sort((a, b) => b.probabilidad - a.probabilidad);
  const fav = rutas[0]?.id ?? null;
  const desde: LngLat | null = c.ultimo_avistamiento ? [c.ultimo_avistamiento.lon, c.ultimo_avistamiento.lat] : null;
  return rutas.map((r) => {
    const suyos = cortes.filter((x) => x.ruta === r.id).sort((a, b) => (b.margen_s ?? -Infinity) - (a.margen_s ?? -Infinity));
    const mejor = suyos[0] ?? null;
    // Cuándo llega el auto: por la ruta, desde lo último visto hasta el corte (o hasta el final).
    const linea = r.polilinea as LngLat[];
    const kmh = kmhRuta(r, c.zona?.velocidad_kmh);
    const inicio = desde ? proyectar(linea, desde).metros : 0;
    const hasta = mejor ? proyectar(linea, [mejor.lng, mejor.lat]).metros : largo(linea);
    const auto_s = hasta > inicio ? (hasta - inicio) / (kmh / 3.6) : null;
    return {
      ruta: r.id,
      probabilidad: r.probabilidad,
      favorita: r.id === fav,
      auto_s,
      corte: mejor ? { unidad: mejor.unidad, central: mejor.central, en_posicion: mejor.en_posicion } : null,
      margen_s: mejor?.margen_s ?? null,
    };
  });
}

/** Unidades que lo siguen: la de contacto y las que van detrás de apoyo. */
export function loSiguen(c: VistaCaso): UnidadCaso[] {
  const misiones = misionesDelCaso(c);
  // Primero la que lo sigue de cerca; después las de apoyo.
  return c.unidades.filter((u) => u.siguiendo).sort((a, b) => Number(misiones.get(a.id)?.apoyo ?? false) - Number(misiones.get(b.id)?.apoyo ?? false));
}

export interface Hueco {
  ruta: string;
  lng: number;
  lat: number;
  /** «R1 · SIN CORTE». */
  titulo: string;
  /** «LO SIGUEN LCO 2 Y VIT 7», o null si nadie lo sigue. */
  detalle: string | null;
}

/** «LCO 2», «LCO 2 Y VIT 7», «LCO 2, VIT 7 Y CAR 1». */
function lista(ids: readonly string[]): string {
  const s = ids.map(siglaUnidad);
  return s.length <= 1 ? (s[0] ?? "") : `${s.slice(0, -1).join(", ")} Y ${s[s.length - 1]}`;
}

/** La ruta más probable sin corte (si el caso sigue): dónde marcarla y quién lo sigue. */
export function huecoPrincipal(c: VistaCaso, filas: readonly FilaCarrera[] = carreraPorRuta(c)): Hueco | null {
  const final = (c as VistaCaso & { final?: unknown }).final;
  if (c.resultado != null || final != null || c.incidente.estado === "cerrado") return null;
  const fav = filas.find((f) => f.favorita);
  if (!fav || fav.corte) return null;
  const tramo = c.sin_cobertura.find((s) => s.ruta === fav.ruta && s.tramo.length > 1)?.tramo as LngLat[] | undefined;
  const linea = tramo ?? (c.rutas.find((r) => r.id === fav.ruta)?.polilinea as LngLat[] | undefined);
  if (!linea || linea.length < 2) return null;
  const p = puntoEn(linea, largo(linea) * (tramo ? 0.5 : 0.55));
  if (!p) return null;
  const siguen = loSiguen(c).map((u) => u.id);
  return {
    ruta: fav.ruta,
    lng: p.punto[0],
    lat: p.punto[1],
    titulo: `${fav.ruta} · SIN CORTE`,
    detalle: siguen.length ? `${siguen.length > 1 ? "LO SIGUEN" : "LO SIGUE"} ${lista(siguen)}` : null,
  };
}

/** «Ninguna unidad alcanza a llegar antes por esa ruta. Lo siguen LCO 2 y VIT 7; si dobla a R3, lo espera CAR 6.» */
export function textoHueco(c: VistaCaso, filas: readonly FilaCarrera[]): string | null {
  const fav = filas.find((f) => f.favorita);
  if (!fav || fav.corte) return null;
  const siguen = loSiguen(c).map((u) => siglaUnidad(u.id));
  const y = (s: string[]) => (s.length <= 1 ? (s[0] ?? "") : `${s.slice(0, -1).join(", ")} y ${s[s.length - 1]}`);
  const otra = filas.find((f) => !f.favorita && f.corte);
  const partes = [
    "Ninguna unidad alcanza a llegar antes por esa ruta.",
    siguen.length ? `${siguen.length > 1 ? "Lo siguen" : "Lo sigue"} ${y(siguen)}` : "Nadie lo sigue",
  ];
  return `${partes[0]} ${partes[1]}${otra?.corte ? `; si dobla a ${otra.ruta}, lo espera ${siglaUnidad(otra.corte.unidad)}.` : "."}`;
}

/**
 * Lo que hace la unidad del caso, para su rótulo en el mapa. Los cortes llevan su propio rótulo en
 * el punto: la unidad que va hacia él dice solo «VA A R3».
 */
export function tareaMapa(u: Pick<UnidadCaso, "id" | "estado" | "siguiendo" | "velocidad_kmh">, mision: MisionCaso | undefined, corte: CorteMapa | undefined): string | null {
  const kmh = u.velocidad_kmh != null && u.velocidad_kmh >= 1 ? ` · ${Math.round(u.velocidad_kmh)} km/h` : "";
  if (u.siguiendo) return mision?.apoyo ? `DETRÁS${kmh}` : `SIGUE${kmh}`;
  if (corte) return corte.en_posicion ? null : `VA A ${corte.ruta ?? "SU PUNTO"}`;
  if (mision?.rol === "seguir" && (u.estado === "en_ruta" || u.estado === "asignada")) return "VA A SEGUIRLO";
  if (mision?.rol === "observar") return u.estado === "ocupada" ? "OBSERVA" : `VA A OBSERVAR${kmh}`;
  if (u.estado === "ocupada") return "ESPERA";
  if (u.estado === "en_ruta" || u.estado === "asignada") return `EN CAMINO${kmh}`;
  return null;
}

// ─── Secuencia del caso ─────────────────────────────────────────────────────

export interface PasoSecuencia {
  clave: string;
  /** «00:21», «01:03» desde la llamada; «EN 0:38» para lo que sigue. */
  cuando: string;
  titulo: string;
  detalle: string;
  tipo: "pasado" | "ahora" | "sigue" | "cierre";
}

/** «01:26» desde la llamada. */
export function relojCaso(s: number): string {
  const t = Math.max(0, Math.round(s));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

const SENTIDO: Readonly<Record<string, string>> = { N: "al norte", NE: "al nororiente", E: "al oriente", SE: "al suroriente", S: "al sur", SO: "al surponiente", O: "al poniente", NO: "al norponiente" };

/** La unidad que nombra una señal de terreno («El móvil vi-r7 ve…»). */
function unidadDeSenal(texto: string): string | null {
  return /m[oó]vil ([a-z]{2}-[a-z0-9-]+)/i.exec(texto)?.[1] ?? null;
}

/** Detalle de cada hito, en una frase corta. */
function detalleHito(c: VistaCaso, h: Hito): string {
  switch (h.tipo) {
    case "llamada":
      return `${textoTipo(c.incidente.tipo)}${c.incidente.arma ? " con arma" : ""}`.replace(/^Robo de vehículo con arma$/, "Robo con arma");
    case "despacho": {
      const d = c.decisiones.find((x) => x.hora === h.hora && (x.resultado === "confirmada" || x.resultado === "cambiada"));
      const p = d ? c.propuestas.find((x) => x.id === d.propuesta_id) : null;
      const u = d?.cambio_a?.unidad ?? p?.unidad ?? null;
      return u ? `Argos manda a ${siglaUnidad(u)}` : "Argos despacha";
    }
    case "vista": {
      const s = c.senales.find((x) => x.hora === h.hora && x.fuente === "terreno");
      const u = s ? unidadDeSenal(s.texto) : null;
      return u ? `${siglaUnidad(u)} ve el auto` : "Una patrulla lo ve";
    }
    case "camara":
      return "Lo ve una cámara";
    case "cruce":
      return h.texto.replace(/^Cruza a/, "Pasa a");
    case "atrapado": {
      const u = (c as VistaCaso & { final?: { unidad: string | null } | null }).final?.unidad;
      return u ? `${siglaUnidad(u)} lo detiene` : "Lo detienen";
    }
    case "escapo":
      return "Se perdió el rastro";
    default:
      return h.texto;
  }
}

const TITULO_HITO: Readonly<Record<string, string>> = {
  llamada: "Llamada",
  despacho: "Despacho",
  vista: "A la vista",
  camara: "Cámara",
  cruce: "Cruce",
  atrapado: "Atrapado",
  escapo: "Escapó",
};

/**
 * Los pasos del caso para la barra de abajo: lo que pasó (sin los intentos fallidos, que van a la
 * bitácora), lo que pasa ahora y lo próximo que va a pasar (la próxima unidad que llega a su corte).
 * `hitos` permite pasar hitos recordados (los cruces que ya salieron de la ventana del razonamiento).
 */
export function pasosSecuencia(c: VistaCaso, hitos: readonly Hito[] = hitosDelCaso(c), max = 6): PasoSecuencia[] {
  const t0 = Date.parse(c.incidente.abierto_en);
  const ahora_ms = Date.parse(c.generado_en);
  const ahora_s = Number.isFinite(t0) && Number.isFinite(ahora_ms) ? Math.max(0, (ahora_ms - t0) / 1000) : 0;
  const pasados: PasoSecuencia[] = hitos
    .filter((h) => h.tipo !== "intento")
    .map((h, i) => ({
      clave: `${h.tipo}-${h.hora}-${i}`,
      cuando: relojCaso(h.s),
      titulo: TITULO_HITO[h.tipo] ?? h.texto,
      detalle: detalleHito(c, h),
      tipo: h.tipo === "atrapado" || h.tipo === "escapo" ? ("cierre" as const) : ("pasado" as const),
    }));
  // Las cámaras seguidas cuentan una vez en la barra.
  const sinRepetir = pasados.filter((p, i) => !(p.titulo === "Cámara" && pasados[i - 1]?.titulo === "Cámara"));
  if (sinRepetir.some((p) => p.tipo === "cierre")) return sinRepetir.slice(-max);

  const pasos = [...sinRepetir];
  const sigue = c.unidades.find((u) => u.siguiendo);
  const r = rumboDelSospechoso(c);
  const sentido = r != null ? ` ${SENTIDO[cardinal(r)]}` : "";
  pasos.push({
    clave: "ahora",
    cuando: relojCaso(ahora_s),
    titulo: "Ahora",
    detalle: sigue ? `${siglaUnidad(sigue.id)} lo sigue${sentido}` : c.ultimo_avistamiento ? `Visto por última vez${sentido ? ` yendo${sentido}` : ""}` : "Se busca el auto",
    tipo: "ahora",
  });

  // Lo próximo: la unidad que llega antes a su corte.
  const llegadas = cortesDelCaso(c)
    .filter((x) => !x.en_posicion)
    .map((x) => {
      const p = c.propuestas.find((q) => q.unidad === x.unidad && (q.estado === "confirmada" || q.estado === "cambiada") && ROLES_CORTE.has(q.rol));
      const d = p ? c.decisiones.find((q) => q.propuesta_id === p.id && q.resultado === "confirmada") : undefined;
      const llega = d && p?.eta_s != null ? (Date.parse(d.hora) + p.eta_s * 1000 - ahora_ms) / 1000 : null;
      return { x, llega };
    })
    .filter((y): y is { x: CorteMapa; llega: number } => y.llega != null && y.llega > 0)
    .sort((a, b) => a.llega - b.llega);
  const proxima = llegadas[0];
  if (proxima) {
    pasos.push({
      clave: "sigue",
      cuando: `En ${Math.floor(proxima.llega / 60)}:${String(Math.round(proxima.llega % 60)).padStart(2, "0")}`,
      titulo: "Sigue",
      detalle: `${siglaUnidad(proxima.x.unidad)} en posición${proxima.x.ruta ? ` en ${proxima.x.ruta}` : ""}`,
      tipo: "sigue",
    });
  }
  const fijos = pasos.filter((p) => p.tipo !== "pasado");
  return [...pasos.filter((p) => p.tipo === "pasado").slice(-(max - fijos.length)), ...fijos];
}

/** Rumbo del auto: el del recorrido visto (los dos últimos puntos distintos). */
function rumboDelSospechoso(c: VistaCaso): number | null {
  for (let i = c.recorrido.length - 1; i > 0; i--) {
    const r = rumbo(c.recorrido[i - 1], c.recorrido[i]);
    if (r != null) return r;
  }
  return null;
}

