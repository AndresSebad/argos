// El crimen de una llamada: de lo que dijo la persona a un punto en el mapa con categoría y gravedad.
// Lo usa twilio.ts en cada paso de la conversación. Es la única forma de meter un crimen al mundo vivo.
//
// Privacidad (Ley 21.719): el número que llama solo se compara con la lista blanca y no se guarda.
// Tampoco el audio. El vehículo y la descripción se guardan como los dijo la persona, con patente si la dio.

import { normalizar } from "../../shared/texto";
import { GRAVEDAD } from "../../shared/gravedad";
import type { CrimenLlamada, EntradaLlamada, Precision } from "../../shared/voz/contrato";
import escenario from "../../shared/escenarios/las-condes-vitacura.json";
import comunasGeo from "../../shared/tactico/comunas.json";
import esquinasOSM from "./esquinas.json";

// ---- Lista blanca ----

/** Solo dígitos: "+56 9 1234-5678" → "56912345678". */
export function soloDigitos(numero: string): string {
  return numero.replace(/\D/g, "");
}

export function numerosPermitidos(lista: string | undefined): Set<string> {
  return new Set((lista ?? "").split(",").map(soloDigitos).filter((n) => n.length >= 8));
}

// ---- Datos personales ----

/**
 * Normaliza un texto libre de la llamada. Conserva patentes, RUT, nombres y teléfonos: sirven
 * para identificar el delito y a los autores.
 */
export function sinDatosPersonales(texto: string | null | undefined): string | null {
  if (!texto) return null;
  return texto.trim() || null;
}

// ---- Tipo → categoría de Carabineros (para la gravedad, D11) ----

const CATEGORIAS: [string[], string][] = [
  [["homicidio", "asesinato", "femicidio"], "HOMICIDIOS Y FEMICIDIOS"],
  [["disparo", "balacera", "baleo", "arma de fuego"], "LEY DE CONTROL DE ARMAS"],
  [["portonazo", "encerrona", "turbazo", "asalto", "asalta", "asaltar", "abordazo", "robo con violencia", "robo con intimidacion"], "ROBOS CON VIOLENCIA E INTIMIDACIÓN"],
  [["motochorro", "lanzazo", "por sorpresa", "carterazo", "robo de celular", "robo de telefono"], "ROBOS POR SORPRESA"],
  [["robo de auto", "robo de vehiculo", "robo de camioneta", "robo de moto"], "ROBOS DE VEHÍCULOS Y SUS ACCESORIOS"],
  [["robo en casa", "robo en vivienda", "robo en local", "robo a local", "robo en departamento"], "ROBOS EN LUGARES HABITADOS Y NO HABITADOS"],
  [["hurto", "mechero"], "HURTOS"],
  [["amenaza con arma", "amenazo con arma"], "AMENAZAS CON ARMAS"],
  [["pelea", "rina", "amenaza"], "AMENAZAS Y RIÑAS"],
];

export function categoriaDe(tipo: string): string | null {
  const t = normalizar(tipo);
  for (const [palabras, categoria] of CATEGORIAS) {
    if (palabras.some((p) => t.includes(normalizar(p)))) return categoria;
  }
  return null;
}

// ---- Ubicación ----

type Anillo = number[][];
interface ComunaGeo {
  properties: { nombre: string };
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: Anillo[] | Anillo[][] };
}
const COMUNAS = (comunasGeo as unknown as { features: ComunaGeo[] }).features;

/** Nombres de las comunas (límites BCN), para reconocerlas en lo que dijo la persona. */
export const NOMBRES_COMUNAS = COMUNAS.map((f) => f.properties.nombre);

function dentroAnillo(lon: number, lat: number, anillo: Anillo): boolean {
  let c = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Comuna (límites BCN de shared/tactico/comunas.json) que contiene el punto, o null. */
export function comunaDe(lon: number, lat: number): string | null {
  for (const f of COMUNAS) {
    const poligonos = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as Anillo[][];
    if (poligonos.some((p) => dentroAnillo(lon, lat, p[0]) && !p.slice(1).some((h) => dentroAnillo(lon, lat, h)))) {
      return f.properties.nombre;
    }
  }
  return null;
}

const redondear3 = (x: number) => Math.round(x * 1000) / 1000;

/** Centro aproximado de una comuna (promedio del anillo exterior de su polígono más grande). */
export function centroComuna(nombre: string): { comuna: string; lon: number; lat: number } | null {
  const f = COMUNAS.find((c) => normalizar(c.properties.nombre) === normalizar(nombre));
  if (!f) return null;
  const poligonos = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as Anillo[][];
  const anillo = poligonos.map((p) => p[0]).sort((a, b) => b.length - a.length)[0];
  if (!anillo?.length) return null;
  const lon = anillo.reduce((s, [x]) => s + x, 0) / anillo.length;
  const lat = anillo.reduce((s, [, y]) => s + y, 0) / anillo.length;
  return { comuna: f.properties.nombre, lon, lat };
}

export type Geocodificador = (consulta: string) => Promise<{ lon: number; lat: number; nombre: string } | null>;

/** Mapbox Geocoding v6, limitado a la RM. Devuelve null si no encuentra o falla. */
export function geocodificadorMapbox(token: string, f: typeof fetch = fetch): Geocodificador {
  return async (consulta) => {
    const url = new URL("https://api.mapbox.com/search/geocode/v6/forward");
    url.searchParams.set("q", `${consulta}, Santiago, Chile`);
    url.searchParams.set("country", "cl");
    url.searchParams.set("bbox", "-70.85,-33.65,-70.45,-33.30");
    url.searchParams.set("language", "es");
    url.searchParams.set("limit", "1");
    url.searchParams.set("access_token", token);
    try {
      const r = await f(url.toString());
      if (!r.ok) return null;
      const j = (await r.json()) as {
        features?: {
          geometry: { coordinates: [number, number] };
          properties: { name?: string; feature_type?: string; place_formatted?: string };
        }[];
      };
      const ft = j.features?.[0];
      // Una calle sola devuelve el centro de la calle, que puede estar a kilómetros: no sirve.
      if (!ft || ["street", "place", "district", "region", "country", "postcode"].includes(ft.properties.feature_type ?? "")) {
        return await puntoDeInteres(consulta);
      }
      const [lon, lat] = ft.geometry.coordinates;
      return { lon, lat, nombre: ft.properties.name ?? consulta };
    } catch {
      return null;
    }
  };

  /** Hitos con nombre ("Universidad del Desarrollo", "Mall Parque Arauco"): Search Box API, solo POI. */
  async function puntoDeInteres(consulta: string) {
    const url = new URL("https://api.mapbox.com/search/searchbox/v1/forward");
    url.searchParams.set("q", consulta);
    url.searchParams.set("country", "cl");
    url.searchParams.set("bbox", "-70.85,-33.65,-70.45,-33.30");
    url.searchParams.set("language", "es");
    url.searchParams.set("types", "poi");
    url.searchParams.set("limit", "1");
    url.searchParams.set("access_token", token);
    const r = await f(url.toString());
    if (!r.ok) return null;
    const j = (await r.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: { name?: string } }[] };
    const ft = j.features?.[0];
    if (!ft) return null;
    const [lon, lat] = ft.geometry.coordinates;
    return { lon, lat, nombre: ft.properties.name ?? consulta };
  }
}

/** Lugar con nombre del escenario de la demo (backend/shared/escenarios). */
export interface Lugar {
  id: string;
  nombre: string;
  comuna: string;
  lng: number;
  lat: number;
  alias: string[];
}
const LUGARES = (escenario as unknown as { lugares: Lugar[] }).lugares;

/**
 * Lugar conocido del escenario solo si coincide completo (nombre o alias de esquina). No acepta
 * coincidencias parciales: "Apoquindo con Tobalaba" no es "Apoquindo con Manquehue", y en una
 * llamada un punto equivocado manda patrullas a otro lado.
 */
export function lugarConocido(texto: string): Lugar | null {
  const t = normalizar(texto).replace(/\b(AV|AVENIDA|CALLE|ESQUINA|ESQ)\.?\s+/g, "").replace(/\s+Y\s+/g, " CON ");
  return (
    LUGARES.find((l) =>
      [l.nombre, ...l.alias.filter((a) => / con /i.test(a))].some((a) => {
        const n = normalizar(a).replace(/\b(AV|AVENIDA|CALLE)\.?\s+/g, "");
        return t === n || t.includes(n);
      }),
    ) ?? null
  );
}

// ---- Esquinas (OSM, precalculadas con scripts/esquinas.ts) ----

type FilaEsquina = [string, string, number, number, string];
const ESQUINAS = (esquinasOSM as unknown as { esquinas: FilaEsquina[] }).esquinas.map(([a, b, lat, lon, comuna]) => ({
  a,
  b,
  na: ` ${normalizar(a)} `,
  nb: ` ${normalizar(b)} `,
  lat,
  lon,
  comuna,
}));

const PREFIJOS = /\b(AV|AVDA|AVENIDA|CALLE|PASAJE|PJE)\.?\s+/g;

/** Comunas de la etapa (D23): las que cubre la lista de esquinas. */
const COMUNAS_ESQUINAS = new Set(ESQUINAS.map((e) => normalizar(e.comuna)));

const ARTICULOS = new Set(["DE", "DEL", "LA", "LAS", "LO", "LOS", "EL"]);

/**
 * Palabras de un nombre de calle como suenan, para tolerar lo que cambia la transcripción de voz:
 * «Jerónimo Alderete» = «Gerónimo de Alderete», «Gualtatas» = «Las Hualtatas». Sin artículos ni
 * prefijos; h muda, g/j ante e/i, gua/hua/ua, b/v, s/z/c ante e/i, ll/y, qu/k/c ante a/o/u.
 */
export function palabrasFoneticas(nombre: string): string[] {
  return normalizar(nombre)
    .replace(PREFIJOS, "")
    .split(/[^A-Z0-9]+/)
    .filter((p) => p && !ARTICULOS.has(p))
    .map((p) =>
      p
        .replace(/H/g, "")
        .replace(/^GU(?=A)/, "U")
        .replace(/G(?=[EI])/g, "J")
        .replace(/V/g, "B")
        .replace(/Z/g, "S")
        .replace(/C(?=[EI])/g, "S")
        .replace(/LL/g, "Y")
        .replace(/QU(?=[EI])/g, "K")
        .replace(/C(?=[AOU])/g, "K"),
    );
}

const ESQUINAS_FON = ESQUINAS.map((e) => ({ e, fa: new Set(palabrasFoneticas(e.a)), fb: new Set(palabrasFoneticas(e.b)) }));

/** Cada palabra dicha está en el nombre de la calle (como suenan). */
const contiene = (calle: Set<string>, dicho: string[]) => dicho.length > 0 && dicho.every((p) => calle.has(p));

export type ResultadoEsquina =
  | { tipo: "esquina"; nombre: string; lat: number; lon: number; comuna: string }
  | { tipo: "ambigua"; opciones: string[] };

/**
 * "Kennedy con Manquehue", "Apoquindo y Tobalaba", "esquina de Bilbao con Tobalaba". Busca el cruce
 * entre dos calles cuyos nombres contienen cada parte. Si hay varios cruces lejanos entre sí (dos
 * calles que se cruzan en distintos puntos, o nombres repetidos), filtra por la comuna dicha y, si
 * sigue habiendo más de uno, devuelve las opciones en vez de elegir.
 */
export function buscarEsquina(texto: string, comuna?: string | null): ResultadoEsquina | null {
  const t = normalizar(texto).replace(/^(EN LA |LA )?(ESQUINA DE |ESQ\.? )/, "").replace(PREFIJOS, "");
  const partes = t.split(/\s+(?:CON|Y|ESQUINA|ESQ\.?|&)\s+/).map((p) => p.trim()).filter(Boolean);
  if (partes.length !== 2) return null;
  const [x, y] = partes.map((p) => ` ${p} `);
  let cand = ESQUINAS.filter((e) => (e.na.includes(x) && e.nb.includes(y)) || (e.na.includes(y) && e.nb.includes(x)));
  if (!cand.length) {
    // Segunda pasada, como suena: la transcripción cambia letras y se come los artículos.
    const [fx, fy] = partes.map(palabrasFoneticas);
    cand = ESQUINAS_FON.filter(({ fa, fb }) => (contiene(fa, fx) && contiene(fb, fy)) || (contiene(fa, fy) && contiene(fb, fx))).map(
      ({ e }) => e,
    );
  }
  if (!cand.length) return null;
  if (comuna) {
    const enComuna = cand.filter((e) => normalizar(e.comuna) === normalizar(comuna));
    if (enComuna.length) cand = enComuna;
  }
  const lejos = cand.filter((e) => metros(e, cand[0]) > 300);
  if (lejos.length) {
    return { tipo: "ambigua", opciones: [...new Set(cand.map((e) => `${e.a} con ${e.b} (${e.comuna})`))].slice(0, 5) };
  }
  const lat = cand.reduce((s, e) => s + e.lat, 0) / cand.length;
  const lon = cand.reduce((s, e) => s + e.lon, 0) / cand.length;
  return { tipo: "esquina", nombre: `${cand[0].a} con ${cand[0].b}`, lat, lon, comuna: cand[0].comuna };
}

function metros(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));
}

/**
 * Orden: lugar conocido del escenario → esquina (OSM) → geocodificador (direcciones y lugares, no
 * calles sueltas) → sin ubicar. Nunca se inventa un punto más fino que el dato.
 */
export async function ubicar(
  texto: string,
  comunaDicha: string | null | undefined,
  geocodificar?: Geocodificador,
): Promise<CrimenLlamada["lugar"]> {
  const l = lugarConocido(texto);
  if (l) {
    return { texto, nombre: l.nombre, comuna: comunaDe(l.lng, l.lat) ?? l.comuna, lat: redondear3(l.lat), lon: redondear3(l.lng), precision: "lugar_conocido" };
  }
  const esq = buscarEsquina(texto, comunaDicha);
  if (esq?.tipo === "esquina") {
    return { texto, nombre: esq.nombre, comuna: esq.comuna, lat: redondear3(esq.lat), lon: redondear3(esq.lon), precision: "esquina" };
  }
  if (esq?.tipo === "ambigua") {
    return { texto, nombre: null, comuna: comunaDicha ?? null, lat: null, lon: null, precision: "sin_ubicar", opciones: esq.opciones };
  }
  const consulta = comunaDicha ? `${texto}, ${comunaDicha}` : texto;
  const g = geocodificar ? await geocodificar(consulta) : null;
  const comuna = g ? comunaDe(g.lon, g.lat) : null;
  // Sin comuna dicha, un resultado fuera de la etapa (D23) es más probablemente un nombre mal
  // entendido que el lugar real: mejor preguntar la comuna que poner el caso en otra punta.
  const fueraDeEtapa = !comunaDicha && comuna !== null && !COMUNAS_ESQUINAS.has(normalizar(comuna));
  if (g && comuna && !fueraDeEtapa) {
    return { texto, nombre: g.nombre, comuna, lat: redondear3(g.lat), lon: redondear3(g.lon), precision: "geocodificado" };
  }
  // Solo la comuna: el centro de la comuna, marcado como aproximado. Así aparece en el mapa.
  const centro = comunaDicha ? centroComuna(comunaDicha) : null;
  if (centro) {
    return { texto, nombre: null, comuna: centro.comuna, lat: redondear3(centro.lat), lon: redondear3(centro.lon), precision: "comuna" };
  }
  const precision: Precision = "sin_ubicar";
  return { texto, nombre: null, comuna: comunaDicha ?? null, lat: null, lon: null, precision };
}

// ---- Almacén (tabla crimenes_llamada, migrations/voz_0001) ----

export interface Almacen {
  obtener(id: string): Promise<CrimenLlamada | null>;
  guardar(c: CrimenLlamada): Promise<void>;
}

export function almacenD1(db: D1Database): Almacen {
  return {
    async obtener(id) {
      const f = await db.prepare("SELECT datos FROM crimenes_llamada WHERE id = ?").bind(id).first<{ datos: string }>();
      return f ? (JSON.parse(f.datos) as CrimenLlamada) : null;
    },
    async guardar(c) {
      await db
        .prepare(
          `INSERT INTO crimenes_llamada (id, recibido_en, actualizado_en, datos) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET actualizado_en = excluded.actualizado_en, datos = excluded.datos`,
        )
        .bind(c.id, c.recibido_en, c.actualizado_en, JSON.stringify(c))
        .run();
    },
  };
}

// ---- Armar el crimen ----

export const FUENTE = "Llamada a la central (Twilio)" as const;
/** El agente de voz de ElevenLabs (WhatsApp o navegador), ver agente.ts. */
export const FUENTE_AGENTE = "Llamada a la central (agente de voz ElevenLabs)" as const;

export async function armarCrimen(
  e: EntradaLlamada,
  previo: CrimenLlamada | null,
  ahora: Date,
  geocodificar?: Geocodificador,
  /** Categoría Ley STOP ya decidida (por ejemplo, por el LLM). Sin esto, por reglas sobre el tipo. */
  categoriaDada?: string | null,
  fuente: CrimenLlamada["fuente"] = FUENTE,
): Promise<CrimenLlamada> {
  // Si el lugar no cambió, no se vuelve a geocodificar.
  const lugar =
    previo &&
    normalizar(previo.lugar.texto) === normalizar(e.lugar) &&
    previo.lugar.precision !== "sin_ubicar" &&
    previo.lugar.precision !== "comuna"
      ? previo.lugar
      : await ubicar(e.lugar, e.comuna, geocodificar);
  const categoria = categoriaDada ?? categoriaDe(e.tipo) ?? categoriaDe(e.descripcion ?? "");
  const hora = ahora.toISOString();
  return {
    id: `LLA-${e.conversation_id}`,
    conversation_id: e.conversation_id,
    recibido_en: previo?.recibido_en ?? hora,
    actualizado_en: hora,
    version: (previo?.version ?? 0) + 1,
    tipo: sinDatosPersonales(e.tipo) ?? e.tipo,
    categoria,
    gravedad: categoria ? (GRAVEDAD[categoria] ?? null) : null,
    lugar,
    huida: sinDatosPersonales(e.huida),
    vehiculo: sinDatosPersonales(e.vehiculo),
    personas: e.personas ?? null,
    arma: e.arma,
    descripcion: sinDatosPersonales(e.descripcion),
    fuente,
    simulado: true, // contrato con argos-agents (shared/voz/contrato.ts)
  };
}
