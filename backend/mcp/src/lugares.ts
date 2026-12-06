// Ubica un lugar escrito por la persona ("Dublé Almeyda con Pedro de Valdivia", "Plaza Ñuñoa")
// y dice en qué comuna cae. Todo con Mapbox:
// - Lugares sueltos: Geocoding API v6.
// - Esquinas: Mapbox no resuelve intersecciones en Chile (probado; las devuelve como calles
//   sueltas), así que se calcula: se geocodifica cada calle, se bajan los vector tiles de
//   Mapbox Streets alrededor y se cruzan las líneas de las dos calles.
// Los resultados de geocodificación no se guardan (uso temporal, como piden los términos de
// Mapbox) y solo se muestran sobre un mapa de Mapbox.
import { VectorTile } from "@mapbox/vector-tile";
// Fijados en vector-tile 2.0.5 + pbf 3.3.0: con vector-tile 3 + pbf 5 algunos tiles de
// Mapbox Streets fallan al decodificar ("Unimplemented type: 3").
import Pbf from "pbf";
import limites from "../ui/geo/comunas.json";
import { DatoNoEncontrado, normalizar } from "./datos";

export const FUENTE_LUGAR = {
  nombre: "Mapbox (geocodificación y calles de Mapbox Streets / OpenStreetMap)",
  nota:
    "Ubicación aproximada para centrar el mapa. Carabineros no publica datos por calle: lo más fino " +
    "es la comuna completa.",
} as const;

/** Región Metropolitana [oeste, sur, este, norte]: los límites comunales cargados son de la RM. */
const BBOX_RM = [-71.75, -34.3, -69.75, -32.9] as const;
const API = "https://api.mapbox.com";
const Z_CALLES = 14;
/** Dos cruces a menos de esto son la misma esquina (avenidas con dos calzadas, rotondas). */
const MISMA_ESQUINA_M = 150;

/** Lugar que no se pudo ubicar: el mensaje vuelve al modelo tal cual (ver `seguro`). */
export class LugarNoEncontrado extends DatoNoEncontrado {}

export interface Punto {
  lng: number;
  lat: number;
}
export interface Lugar extends Punto {
  nombre: string;
  /** "esquina" = cruce calculado de dos calles; "calle"/"direccion"/"zona" = geocodificación. */
  precision: "esquina" | "direccion" | "calle" | "zona" | "coordenadas";
  comuna_id: number | null;
  comuna: string | null;
}

// ---------- texto ----------

/** "Dublé Almeyda con Pedro de Valdivia" -> ["Dublé Almeyda", "Pedro de Valdivia"]. */
export function parsearEsquina(texto: string): [string, string] | null {
  const limpio = texto.replace(/^\s*(esquina\s+(de\s+)?)/i, "").trim();
  for (const sep of [/\s+con\s+/i, /\s+esquina\s+(con\s+)?/i, /\s*&\s*/, /\s*\/\s*/, /\s+y\s+/i]) {
    const partes = limpio.split(sep).filter((p) => p && !/^con$/i.test(p.trim()));
    if (partes.length === 2 && partes.every((p) => p.trim().length >= 3)) {
      return [partes[0].trim(), partes[1].trim()];
    }
  }
  return null;
}

/** Nombre de calle comparable: sin tildes ni prefijos ("Avenida", "Av.", "Calle", "Pasaje"). */
function nombreCalle(texto: string): string {
  return normalizar(texto)
    .replace(/^(AVENIDA|AVDA\.?|AV\.?|CALLE|PASAJE|PJE\.?)\s+/, "")
    .replace(/[.,]/g, "")
    .trim();
}

const PALABRAS_VACIAS = new Set(["DE", "DEL", "LA", "LAS", "LOS", "EL", "Y", "BARRIO", "SECTOR"]);

function palabras(texto: string): string[] {
  return nombreCalle(texto)
    .split(/[\s-]+/)
    .filter((p) => p && !PALABRAS_VACIAS.has(p));
}

/** Distancia de edición ≤ 1 (un error de tipeo). */
function casiIgual(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
}

/**
 * El geocodificador es tolerante de más ("Calle Inventada Falsa" -> "Pasaje de Falla"): se
 * exige que al menos 2/3 de las palabras pedidas aparezcan en el resultado.
 */
function seParece(pedido: string, encontrado: string): boolean {
  const q = palabras(pedido);
  const r = palabras(encontrado);
  if (!q.length) return false;
  const coinciden = q.filter((p) => r.some((x) => casiIgual(p, x))).length;
  return coinciden / q.length >= 2 / 3;
}

// ---------- comuna ----------

type Anillo = number[][];
const comunas = limites as unknown as {
  features: {
    properties: { id: number; nombre: string };
    geometry: { type: "Polygon"; coordinates: Anillo[] } | { type: "MultiPolygon"; coordinates: Anillo[][] };
  }[];
};

function dentroDeAnillo(p: Punto, anillo: Anillo): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Comuna (de las cargadas en ui/geo) que contiene el punto. */
export function comunaEn(p: Punto): { id: number; nombre: string } | null {
  for (const f of comunas.features) {
    const poligonos = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const [exterior, ...huecos] of poligonos) {
      if (dentroDeAnillo(p, exterior) && !huecos.some((h) => dentroDeAnillo(p, h))) return f.properties;
    }
  }
  return null;
}

// ---------- geocodificación ----------

interface Candidato extends Punto {
  nombre: string;
  tipo: string;
  lugar: string;
}

/** Candidatos de Mapbox cuyo nombre se parece de verdad a lo pedido. */
async function geocodificar(q: string, token: string, tipos?: string): Promise<Candidato[]> {
  return (await geocodificarCrudo(q, token, tipos)).filter((c) => seParece(q, c.nombre));
}

async function geocodificarCrudo(q: string, token: string, tipos?: string): Promise<Candidato[]> {
  const url = new URL(`${API}/search/geocode/v6/forward`);
  url.searchParams.set("q", q);
  url.searchParams.set("country", "cl");
  url.searchParams.set("language", "es");
  url.searchParams.set("bbox", BBOX_RM.join(","));
  url.searchParams.set("proximity", "-70.65,-33.45");
  // autocomplete tolera errores de tipeo ("Pdro de Valdivia"); seParece filtra lo que se pase.
  url.searchParams.set("autocomplete", "true");
  url.searchParams.set("limit", "5");
  if (tipos) url.searchParams.set("types", tipos);
  url.searchParams.set("access_token", token);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Mapbox geocoding: HTTP ${res.status}`);
  const json = (await res.json()) as {
    features: {
      geometry: { coordinates: [number, number] };
      properties: { name: string; full_address?: string; place_formatted?: string; feature_type: string };
    }[];
  };
  return json.features.map((f) => ({
    lng: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    nombre: f.properties.name,
    tipo: f.properties.feature_type,
    lugar: f.properties.full_address ?? `${f.properties.name}, ${f.properties.place_formatted ?? ""}`,
  }));
}

// ---------- calles (vector tiles) ----------

function aTile(p: Punto, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const lat = (p.lat * Math.PI) / 180;
  return {
    x: Math.floor(((p.lng + 180) / 360) * n),
    y: Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n),
  };
}

function distanciaM(a: Punto, b: Punto): number {
  const r = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

type Segmento = [Punto, Punto];

/** Segmentos de las calles A y B en un tile de Mapbox Streets v8 (capa `road`). */
async function segmentosEnTile(
  x: number,
  y: number,
  calles: [string, string],
  token: string,
): Promise<[Segmento[], Segmento[]]> {
  const res = await fetch(`${API}/v4/mapbox.mapbox-streets-v8/${Z_CALLES}/${x}/${y}.vector.pbf?access_token=${token}`);
  const salida: [Segmento[], Segmento[]] = [[], []];
  if (!res.ok) return salida;
  let capa;
  try {
    // `as never`: los tipos de @types/pbf no calzan con la copia de pbf que trae vector-tile.
    capa = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())) as never).layers.road;
  } catch (error) {
    console.error(`tile ${Z_CALLES}/${x}/${y}:`, error); // un tile malo no debe tumbar la búsqueda
    return salida;
  }
  if (!capa) return salida;
  for (let i = 0; i < capa.length; i++) {
    const f = capa.feature(i);
    const nombre = f.properties.name;
    if (typeof nombre !== "string" || f.type !== 2) continue;
    const clave = nombreCalle(nombre);
    const cual = clave === calles[0] ? 0 : clave === calles[1] ? 1 : null;
    if (cual === null) continue;
    const geo = f.toGeoJSON(x, y, Z_CALLES).geometry;
    const lineas = geo.type === "LineString" ? [geo.coordinates] : geo.type === "MultiLineString" ? geo.coordinates : [];
    for (const l of lineas) {
      for (let k = 1; k < l.length; k++) {
        salida[cual].push([
          { lng: l[k - 1][0], lat: l[k - 1][1] },
          { lng: l[k][0], lat: l[k][1] },
        ]);
      }
    }
  }
  return salida;
}

function cruce([a, b]: Segmento, [c, d]: Segmento): Punto | null {
  const den = (b.lng - a.lng) * (d.lat - c.lat) - (b.lat - a.lat) * (d.lng - c.lng);
  if (den === 0) return null;
  const t = ((c.lng - a.lng) * (d.lat - c.lat) - (c.lat - a.lat) * (d.lng - c.lng)) / den;
  const u = ((c.lng - a.lng) * (b.lat - a.lat) - (c.lat - a.lat) * (b.lng - a.lng)) / den;
  // Un poco de holgura: en los tiles las calles a veces se cortan justo antes del cruce.
  if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) return null;
  return { lng: a.lng + t * (b.lng - a.lng), lat: a.lat + t * (b.lat - a.lat) };
}

/** Puntos donde se cruzan las dos calles cerca de `centro` (bloque de 3×3 tiles, ~6 km). */
async function cruces(centro: Punto, calles: [string, string], token: string): Promise<Punto[]> {
  const { x, y } = aTile(centro, Z_CALLES);
  const pedidos = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) pedidos.push(segmentosEnTile(x + dx, y + dy, calles, token));
  const tiles = await Promise.all(pedidos);
  const a = tiles.flatMap((t) => t[0]);
  const b = tiles.flatMap((t) => t[1]);
  const puntos: Punto[] = [];
  for (const sa of a) for (const sb of b) {
    const p = cruce(sa, sb);
    if (p) puntos.push(p);
  }
  // Agrupar cruces de la misma esquina (dos calzadas) y promediar.
  const grupos: Punto[][] = [];
  for (const p of puntos) {
    const g = grupos.find((g) => distanciaM(g[0], p) < MISMA_ESQUINA_M);
    if (g) g.push(p);
    else grupos.push([p]);
  }
  return grupos.map((g) => ({
    lng: g.reduce((s, p) => s + p.lng, 0) / g.length,
    lat: g.reduce((s, p) => s + p.lat, 0) / g.length,
  }));
}

function conComuna(p: Punto, nombre: string, precision: Lugar["precision"]): Lugar {
  const c = comunaEn(p);
  return {
    nombre,
    lng: Math.round(p.lng * 1e5) / 1e5,
    lat: Math.round(p.lat * 1e5) / 1e5,
    precision,
    comuna_id: c?.id ?? null,
    comuna: c?.nombre ?? null,
  };
}

async function ubicarEsquina(calles: [string, string], token: string): Promise<Lugar[]> {
  const [ca, cb] = await Promise.all(calles.map((c) => geocodificar(c, token, "street")));
  if (!ca.length || !cb.length) {
    const falta = !ca.length ? calles[0] : calles[1];
    throw new LugarNoEncontrado(`No encontré la calle "${falta}" en la Región Metropolitana.`);
  }
  const claves: [string, string] = [nombreCalle(ca[0].nombre), nombreCalle(cb[0].nombre)];
  const nombre = `${ca[0].nombre} con ${cb[0].nombre}`;
  // El geocodificador da un punto cualquiera de cada calle, que puede quedar a km del cruce.
  // Se busca primero entre los dos puntos (si están cerca), luego alrededor de cada tramo de la
  // primera calle (puede haber homónimas en otras comunas) y al final de la segunda.
  const centros: Punto[] = [];
  if (distanciaM(ca[0], cb[0]) < 10_000) {
    centros.push({ lng: (ca[0].lng + cb[0].lng) / 2, lat: (ca[0].lat + cb[0].lat) / 2 });
  }
  centros.push(...ca.slice(0, 3), ...cb.slice(0, 2));
  const encontrados: Lugar[] = [];
  for (const centro of centros) {
    for (const p of await cruces(centro, claves, token)) {
      if (!encontrados.some((e) => distanciaM(e, p) < MISMA_ESQUINA_M)) encontrados.push(conComuna(p, nombre, "esquina"));
    }
    if (encontrados.length) break;
  }
  if (encontrados.length) return encontrados;
  // Sin cruce: las calles no se tocan (o el nombre difiere). Se usa la primera calle como referencia.
  // Pasa cuando una calle cambia de nombre antes de llegar a la otra (p. ej. Macul al norte).
  return [
    conComuna(
      ca[0],
      `${ca[0].lugar} (no encontré el cruce con ${cb[0].nombre}: puede que no se crucen o que una ` +
        "cambie de nombre antes; pide otra referencia si importa la esquina exacta)",
      "calle",
    ),
  ];
}

/**
 * Ubica `texto` en la RM. Devuelve una o más opciones (más de una si es ambiguo, por ejemplo
 * dos calles que se cruzan en dos puntos lejanos).
 */
export async function ubicarLugar(texto: string, token: string | undefined): Promise<Lugar[]> {
  // "lng,lat" (lo usa el panel en vivo para no geocodificar en cada actualización).
  const coords = texto.match(/^\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,2}\.\d+)\s*$/);
  if (coords) {
    const p = { lng: Number(coords[1]), lat: Number(coords[2]) };
    return [conComuna(p, `${p.lng}, ${p.lat}`, "coordenadas")];
  }
  if (!token) throw new LugarNoEncontrado("El servidor no tiene MAPBOX_TOKEN: no puedo ubicar lugares.");
  const esquina = parsearEsquina(texto);
  if (esquina) return ubicarEsquina(esquina, token);
  const candidatos = await geocodificar(texto, token, "address,street,neighborhood,locality,place");
  if (!candidatos.length) throw new LugarNoEncontrado(`No encontré "${texto}" en la Región Metropolitana.`);
  const precision = (t: string): Lugar["precision"] => (t === "address" ? "direccion" : t === "street" ? "calle" : "zona");
  const opciones = candidatos.map((c) => conComuna(c, c.lugar, precision(c.tipo)));
  // Solo se ofrecen alternativas si el mismo nombre existe en otra comuna (ambigüedad real).
  const primero = opciones[0];
  const mismas = opciones.filter(
    (o, i) =>
      i === 0 ||
      (nombreCalle(candidatos[i].nombre) === nombreCalle(candidatos[0].nombre) && o.comuna_id !== primero.comuna_id),
  );
  return mismas;
}
