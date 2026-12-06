// Puerta de voz (D29, #36): webhooks que llama el agente de ElevenLabs.
//
//   POST /voz/inicio   ElevenLabs avisa que entra una llamada (conversation initiation webhook).
//                      Si el número está en la lista blanca, la llamada recibe un token; si no, el
//                      agente dice que no está autorizado y corta. Autenticación: ?clave=VOZ_SECRETO.
//   POST /voz/crimen   Webhook tool `registrar_crimen`: el agente registra (o corrige) el crimen en
//                      plena llamada. Autenticación: Authorization: Bearer VOZ_SECRETO + token.
//   GET  /voz/crimenes Últimos crímenes registrados, para probar sin hack-agents. Mismo Bearer.
//
// Es la única forma de meter un crimen al mundo vivo. Sin VOZ_SECRETO ni VOZ_NUMEROS configurados,
// todo responde 503: por defecto no entra nada.
//
// Privacidad (Ley 21.719): el número que llama solo se compara con la lista y no se guarda. Tampoco
// el audio. El vehículo y la descripción pasan por `sinDatosPersonales` antes de guardarse.

import { normalizar } from "./datos";
import { LUGARES, type Lugar } from "./escenario";
import { GRAVEDAD } from "./prevencion";
import { distanciaM } from "./geo";
import type { Gravedad, Incidente } from "./incidentes";
import comunasGeo from "../ui/geo/comunas.json";
import esquinasOSM from "./esquinas.json";
import {
  EntradaLlamada,
  type CrimenLlamada,
  type Precision,
  type RespuestaAlAgente,
} from "./voz-contrato";

export interface VozEnv {
  DB: D1Database;
  MAPBOX_TOKEN?: string;
  /** Secreto compartido con ElevenLabs (header de la tool y ?clave= del webhook de inicio). */
  VOZ_SECRETO?: string;
  /** Lista blanca: números separados por coma, en cualquier formato ("+56 9 1234 5678, ..."). */
  VOZ_NUMEROS?: string;
  /** Service binding a hack-agents (D28). Si no está, el crimen solo se guarda aquí. */
  AGENTS?: Fetcher;
}

// ---- Lista blanca y token de la llamada ----

/** Solo dígitos: "+56 9 1234-5678" → "56912345678". */
export function soloDigitos(numero: string): string {
  return numero.replace(/\D/g, "");
}

export function numerosPermitidos(lista: string | undefined): Set<string> {
  return new Set((lista ?? "").split(",").map(soloDigitos).filter((n) => n.length >= 8));
}

async function hmac(secreto: string, mensaje: string): Promise<string> {
  const clave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const firma = await crypto.subtle.sign("HMAC", clave, new TextEncoder().encode(mensaje));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Token de una llamada autorizada: solo nuestro servidor puede generarlo. */
export function tokenLlamada(secreto: string, conversationId: string): Promise<string> {
  return hmac(secreto, `llamada:${conversationId}`);
}

function igualesSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---- Datos personales ----

const PATRONES_PRIVADOS: [RegExp, string][] = [
  // Patentes chilenas: BBBB12 / BB·BB·12 / AB1234 / AB-12-34
  [/\b[a-z]{2}[\s.·-]?[a-z]{2}[\s.·-]?\d{2}\b/gi, "[patente]"],
  [/\b[a-z]{2}[\s.·-]?\d{2}[\s.·-]?\d{2}\b/gi, "[patente]"],
  // RUT: 12.345.678-9 / 12345678-K
  [/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g, "[rut]"],
  // Teléfonos: +56 9 1234 5678 / 912345678
  [/(\+?56[\s-]?)?9[\s-]?\d{4}[\s-]?\d{4}\b/g, "[teléfono]"],
];

/** Quita patentes, RUT y teléfonos de un texto libre. */
export function sinDatosPersonales(texto: string | null | undefined): string | null {
  if (!texto) return null;
  let t = texto;
  for (const [re, reemplazo] of PATRONES_PRIVADOS) t = t.replace(re, reemplazo);
  return t.trim() || null;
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

function dentroAnillo(lon: number, lat: number, anillo: Anillo): boolean {
  let c = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Comuna (límites BCN de ui/geo/comunas.json) que contiene el punto, o null. */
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

/**
 * Lugar conocido del escenario solo si coincide completo (nombre o alias de esquina). A diferencia de
 * resolverLugar, no acepta coincidencias parciales: "Apoquindo con Tobalaba" no es "Apoquindo con
 * Manquehue", y en una llamada un punto equivocado manda patrullas a otro lado.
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
  if (g && comuna) {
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

// ---- Almacén ----

export interface Almacen {
  obtener(id: string): Promise<CrimenLlamada | null>;
  guardar(c: CrimenLlamada): Promise<void>;
  recientes(n: number): Promise<CrimenLlamada[]>;
}

const ESQUEMA = `CREATE TABLE IF NOT EXISTS crimenes_llamada (
  id TEXT PRIMARY KEY,
  recibido_en TEXT NOT NULL,
  actualizado_en TEXT NOT NULL,
  datos TEXT NOT NULL
)`;

export function almacenD1(db: D1Database): Almacen {
  let listo: Promise<unknown> | null = null;
  const preparar = () => (listo ??= db.prepare(ESQUEMA).run());
  return {
    async obtener(id) {
      await preparar();
      const f = await db.prepare("SELECT datos FROM crimenes_llamada WHERE id = ?").bind(id).first<{ datos: string }>();
      return f ? (JSON.parse(f.datos) as CrimenLlamada) : null;
    },
    async guardar(c) {
      await preparar();
      await db
        .prepare(
          `INSERT INTO crimenes_llamada (id, recibido_en, actualizado_en, datos) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET actualizado_en = excluded.actualizado_en, datos = excluded.datos`,
        )
        .bind(c.id, c.recibido_en, c.actualizado_en, JSON.stringify(c))
        .run();
    },
    async recientes(n) {
      await preparar();
      const { results } = await db
        .prepare("SELECT datos FROM crimenes_llamada ORDER BY actualizado_en DESC LIMIT ?")
        .bind(n)
        .all<{ datos: string }>();
      return results.map((r) => JSON.parse(r.datos) as CrimenLlamada);
    },
  };
}

// ---- Armar el crimen ----

export function faltantes(c: CrimenLlamada): string[] {
  const f: string[] = [];
  if (c.lugar.opciones?.length) f.push(`la comuna: hay varias esquinas con ese nombre (${c.lugar.opciones.join("; ")})`);
  else if (c.lugar.precision === "sin_ubicar" || c.lugar.precision === "comuna") f.push("una esquina o un punto de referencia del lugar");
  if (!c.huida) f.push("hacia dónde huyeron");
  if (!c.vehiculo) f.push("en qué vehículo, sin patente");
  if (c.arma === "no_se_sabe") f.push("si vio un arma");
  return f;
}

export async function armarCrimen(
  e: EntradaLlamada,
  previo: CrimenLlamada | null,
  ahora: Date,
  geocodificar?: Geocodificador,
  fuente: CrimenLlamada["fuente"] = "Llamada a la central (agente de voz ElevenLabs)",
  /** Categoría Ley STOP ya decidida (por ejemplo, por el LLM). Sin esto, por reglas sobre el tipo. */
  categoriaDada?: string | null,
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
    simulado: true, // contrato con hack-agents (voz-contrato.ts)
  };
}

function mensajeAlAgente(c: CrimenLlamada): string {
  const donde = c.lugar.nombre ? `${c.lugar.nombre}${c.lugar.comuna ? ` (${c.lugar.comuna})` : ""}` : c.lugar.texto;
  const verbo = c.version > 1 ? "Actualizado" : "Registrado";
  const ubicado = c.lugar.precision === "sin_ubicar" ? " Todavía no lo ubico en el mapa." : c.lugar.precision === "comuna" ? " Quedó en el mapa al centro de la comuna, aproximado." : " Las centrales ya lo ven en el mapa.";
  return `${verbo}: ${c.tipo} en ${donde}.${ubicado}`;
}

// ---- Handler ----

export interface DepsVoz {
  almacen: Almacen;
  geocodificar?: Geocodificador;
  reenviar?: (c: CrimenLlamada) => Promise<void>;
  ahora?: () => Date;
}

const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status });

export function depsDesdeEnv(env: VozEnv): DepsVoz {
  return {
    almacen: almacenD1(env.DB),
    geocodificar: env.MAPBOX_TOKEN ? geocodificadorMapbox(env.MAPBOX_TOKEN) : undefined,
    reenviar: env.AGENTS
      ? async (c) => {
          const r = await env.AGENTS!.fetch("https://agents/voz/crimen", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(c),
          });
          if (!r.ok) throw new Error(`hack-agents respondió ${r.status}`);
        }
      : undefined,
  };
}

export async function manejarVoz(request: Request, env: VozEnv, deps: DepsVoz = depsDesdeEnv(env)): Promise<Response> {
  const url = new URL(request.url);
  const secreto = env.VOZ_SECRETO;
  const permitidos = numerosPermitidos(env.VOZ_NUMEROS);
  if (!secreto || permitidos.size === 0) {
    return json({ error: "La puerta de voz no está configurada (VOZ_SECRETO y VOZ_NUMEROS)." }, 503);
  }
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";

  if (url.pathname === "/voz/inicio" && request.method === "POST") {
    if (!igualesSeguro(url.searchParams.get("clave") ?? "", secreto)) return json({ error: "No autorizado." }, 401);
    const cuerpo = (await request.json().catch(() => ({}))) as { caller_id?: string; conversation_id?: string };
    const autorizado = !!cuerpo.caller_id && permitidos.has(soloDigitos(cuerpo.caller_id)) && !!cuerpo.conversation_id;
    // El número que llama no se guarda ni se registra en logs.
    return json({
      type: "conversation_initiation_client_data",
      dynamic_variables: {
        autorizado: autorizado ? "si" : "no",
        token_llamada: autorizado ? await tokenLlamada(secreto, cuerpo.conversation_id!) : "",
      },
    });
  }

  if (!igualesSeguro(bearer, secreto)) return json({ error: "No autorizado." }, 401);

  if (url.pathname === "/voz/crimen" && request.method === "POST") {
    const parsed = EntradaLlamada.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const r: RespuestaAlAgente = {
        registrado: false,
        mensaje: "No pude registrar el crimen: faltan datos. Pregunta qué pasó y dónde.",
        faltan: parsed.error.issues.map((i) => i.path.join(".")),
      };
      return json(r, 400);
    }
    const e = parsed.data;
    if (!igualesSeguro(e.token_llamada, await tokenLlamada(secreto, e.conversation_id))) {
      return json({ registrado: false, mensaje: "Esta llamada no está autorizada para registrar crímenes.", faltan: [] }, 401);
    }
    const id = `LLA-${e.conversation_id}`;
    const crimen = await armarCrimen(e, await deps.almacen.obtener(id), deps.ahora?.() ?? new Date(), deps.geocodificar);
    await deps.almacen.guardar(crimen);
    if (deps.reenviar) {
      try {
        await deps.reenviar(crimen);
      } catch (err) {
        console.error("voz: no se pudo reenviar a hack-agents", crimen.id, String(err));
      }
    }
    const r: RespuestaAlAgente = { registrado: true, crimen_id: crimen.id, mensaje: mensajeAlAgente(crimen), faltan: faltantes(crimen) };
    return json(r);
  }

  if (url.pathname === "/voz/crimenes" && request.method === "GET") {
    return json({ crimenes: await deps.almacen.recientes(20), demo: true });
  }

  return json({ error: "Ruta de voz desconocida." }, 404);
}

// ---- Llamadas en el mapa (ver_ciudad, mostrar_incidentes) ----

/** Escala D11 (10/6/3/1) → gravedad del mapa. Sin categoría: media, para que se vea y se revise. */
export function gravedadMapa(g: number | null): Gravedad {
  if (g === null) return "media";
  return g >= 10 ? "critica" : g >= 6 ? "alta" : g >= 3 ? "media" : "baja";
}

/**
 * Las llamadas con punto, actualizadas desde `desde`, como incidentes del mapa. Estas NO son
 * simuladas por el mapa: vienen de una llamada (que en la demo es de prueba, `simulado: true`).
 */
export function incidentesDeLlamadas(
  crimenes: CrimenLlamada[],
  desde: number,
  cerca?: { lng: number; lat: number },
): (Incidente & { fuente: string; precision: Precision })[] {
  return crimenes
    .filter((c) => c.lugar.lat !== null && c.lugar.lon !== null && Date.parse(c.actualizado_en) >= desde)
    .map((c) => {
      const punto = { lng: c.lugar.lon!, lat: c.lugar.lat! };
      return {
        id: c.id,
        tipo: c.tipo,
        gravedad: gravedadMapa(c.gravedad),
        comuna: c.lugar.comuna ?? "",
        ...punto,
        reportado_en: c.recibido_en,
        reportado_por: "Llamada a la central",
        estado: "nuevo" as const,
        fuente: c.fuente,
        precision: c.lugar.precision,
        ...(cerca ? { distancia_m: Math.round(distanciaM(punto, cerca)) } : {}),
      };
    });
}
