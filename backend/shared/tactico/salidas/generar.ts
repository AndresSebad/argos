// Genera salidas.json: los puntos por donde un vehículo deja la zona (issue #17).
// Dos tipos:
// - autopista: accesos a Costanera Norte, Kennedy y Vespucio (Norte, Oriente y Sur). Son los
//   nodos motorway_junction de OSM dentro de la etapa o a menos de 3 km de ella.
// - limite: cruces de una vía trunk, primary o secondary con el límite comunal DPA.
//
// Uso (desde la raíz del repo):
//   bun backend/shared/tactico/salidas/generar.ts
//
// Red: una sola consulta a Overpass (accesos). Las vías salen de la caché local que dejó
// backend/agents/scripts/perfiles.ts en os.tmpdir()/argos-agents-osm. La respuesta de Overpass
// queda en esa misma caché: correr el script de nuevo no repite la consulta.
//
// Datos de OpenStreetMap © colaboradores de OSM, licencia ODbL.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArchivoSalidas, Salida } from "./index";

type Coordenada = [number, number]; // [lon, lat]
type Anillo = Coordenada[];
type Poligono = Anillo[];

const AQUI = dirname(fileURLToPath(import.meta.url));
const LIMITES = join(AQUI, "..", "..", "..", "mcp", "ui", "geo", "comunas.json");
const SALIDA = join(AQUI, "salidas.json");
const CACHE_OSM = join(tmpdir(), "argos-agents-osm");

/** Comunas de la etapa 1: Las Condes, Lo Barnechea, Providencia y Vitacura. */
const ETAPA = ["13114", "13115", "13123", "13132"];
/** Un acceso entra si está en la etapa o a menos de esto de su límite. */
const RADIO_ACCESO_M = 3000;
/** Caja de la consulta de accesos (sur, oeste, norte, este): la etapa más 3 km al poniente y al sur. */
const CAJA_ACCESOS = "-33.50,-70.68,-33.32,-70.47";
/** Dos accesos a la misma autopista por la misma calle, a menos de esto, son uno (ambos sentidos). */
const MISMO_ACCESO_M = 1200;
/** Dos cruces del mismo par de comunas a menos de esto son uno, aunque la vía cambie de nombre. */
const MISMO_PUNTO_M = 300;
/** Dos cruces de la misma vía y el mismo par de comunas, a menos de esto, son uno (calzadas). */
const MISMO_CRUCE_M = 1000;
/** Ángulo mínimo entre la vía y el límite: una vía que corre por el límite no lo cruza. */
const ANGULO_MIN_GRADOS = 30;
/** Topes por tipo, para quedar entre 15 y 40 salidas. */
const MAX_ACCESOS = 22;
const MAX_LIMITES = 18;

const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

/** Autopistas de la issue #17 (más Vespucio Oriente, que cruza Vitacura y Las Condes). */
const AUTOPISTAS: { patron: RegExp; nombre: string }[] = [
  { patron: /costanera norte/i, nombre: "Costanera Norte" },
  { patron: /kennedy/i, nombre: "Kennedy" },
  { patron: /vespucio norte/i, nombre: "Vespucio Norte" },
  { patron: /vespucio oriente/i, nombre: "Vespucio Oriente" },
  { patron: /vespucio sur/i, nombre: "Vespucio Sur" },
];

const VIAS_LIMITE = new Map([
  ["trunk", 0],
  ["primary", 1],
  ["secondary", 2],
]);
const VIAS_NOMBRE = new Set(["trunk", "primary", "secondary", "tertiary"]);

interface ElementoOsm {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string>;
}

interface Limite {
  codigo: string;
  nombre: string;
  poligonos: Poligono[];
  caja: number[];
}

// ─── Geometría ───────────────────────────────────────────────────────────────

function enAnillo(p: Coordenada, anillo: Anillo): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

function enPoligonos(p: Coordenada, poligonos: Poligono[]): boolean {
  return poligonos.some((pol) => enAnillo(p, pol[0]) && !pol.slice(1).some((h) => enAnillo(p, h)));
}

function cajaDe(poligonos: Poligono[]): number[] {
  let [o, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const pol of poligonos) {
    for (const [x, y] of pol[0]) [o, s, e, n] = [Math.min(o, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
  }
  return [o, s, e, n];
}

function enCaja(p: Coordenada, c: number[], margen = 0): boolean {
  return p[0] >= c[0] - margen && p[0] <= c[2] + margen && p[1] >= c[1] - margen && p[1] <= c[3] + margen;
}

/** Metros por grado en Santiago (proyección local equirectangular, error < 0,5 % en la etapa). */
const M_LAT = 110_950;
const M_LON = 110_950 * Math.cos((-33.42 * Math.PI) / 180);

function distanciaM(a: Coordenada, b: Coordenada): number {
  return Math.hypot((a[0] - b[0]) * M_LON, (a[1] - b[1]) * M_LAT);
}

function distanciaSegmentoM(p: Coordenada, a: Coordenada, b: Coordenada): number {
  const [px, py] = [(p[0] - a[0]) * M_LON, (p[1] - a[1]) * M_LAT];
  const [bx, by] = [(b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT];
  const l2 = bx * bx + by * by;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / l2));
  return Math.hypot(px - t * bx, py - t * by);
}

function distanciaALimiteM(p: Coordenada, l: Limite): number {
  let d = Infinity;
  for (const pol of l.poligonos) {
    for (const anillo of pol) {
      for (let i = 1; i < anillo.length; i++) d = Math.min(d, distanciaSegmentoM(p, anillo[i - 1], anillo[i]));
    }
  }
  return d;
}

/** Intersección de los segmentos ab y cd, o null. */
function interseccion(a: Coordenada, b: Coordenada, c: Coordenada, d: Coordenada): Coordenada | null {
  const r = [b[0] - a[0], b[1] - a[1]];
  const s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (den === 0) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [a[0] + t * r[0], a[1] + t * r[1]];
}

/** Ángulo entre dos segmentos, en grados (0 a 90). */
function angulo(a: Coordenada, b: Coordenada, c: Coordenada, d: Coordenada): number {
  const u = [(b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT];
  const v = [(d[0] - c[0]) * M_LON, (d[1] - c[1]) * M_LAT];
  const cos = Math.abs(u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]) || 1);
  return (Math.acos(Math.min(1, cos)) * 180) / Math.PI;
}

function redondear(x: number): number {
  return Math.round(x * 1e5) / 1e5;
}

// ─── Texto ───────────────────────────────────────────────────────────────────

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function slug(texto: string): string {
  return normalizar(texto).replace(/ /g, "-");
}

/** "Avenida Presidente Kennedy" queda "Kennedy"; "Avenida Apoquindo", "Apoquindo". */
function nombreCorto(via: string): string {
  const m = /^(avenida|av\.?|calle|autopista)\s+(.+)$/i.exec(via.trim());
  // "Avenida del Parque" queda igual: el resto empieza en minúscula.
  const resto = m && m[2][0] !== m[2][0].toLowerCase() ? m[2] : via.trim();
  return resto.replace(/^presidente\s+/i, "").trim();
}

// ─── Entrada ─────────────────────────────────────────────────────────────────

function leerLimites(): Limite[] {
  const geo = JSON.parse(readFileSync(LIMITES, "utf8")) as {
    features: { id: number; properties: { nombre: string }; geometry: { type: string; coordinates: unknown } }[];
  };
  return geo.features
    .map((f) => {
      const poligonos =
        f.geometry.type === "Polygon" ? [f.geometry.coordinates as Poligono] : (f.geometry.coordinates as Poligono[]);
      return { codigo: String(f.id), nombre: f.properties.nombre, poligonos, caja: cajaDe(poligonos) };
    })
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
}

function comunaDe(p: Coordenada, limites: Limite[]): Limite | null {
  for (const l of limites) if (enCaja(p, l.caja) && enPoligonos(p, l.poligonos)) return l;
  return null;
}

/** Vías de la caché de perfiles.ts: todas las respuestas de Overpass guardadas, sin repetidos. */
function viasEnCache(): ElementoOsm[] {
  if (!existsSync(CACHE_OSM)) return [];
  const vistas = new Map<number, ElementoOsm>();
  for (const archivo of readdirSync(CACHE_OSM).sort()) {
    if (!archivo.endsWith(".json")) continue;
    let elementos: ElementoOsm[];
    try {
      elementos = JSON.parse(readFileSync(join(CACHE_OSM, archivo), "utf8")) as ElementoOsm[];
    } catch {
      continue;
    }
    if (!Array.isArray(elementos)) continue;
    for (const e of elementos) {
      if (e.type === "way" && e.geometry?.length && e.tags?.highway && e.tags.name) vistas.set(e.id, e);
    }
  }
  return [...vistas.values()].sort((a, b) => a.id - b.id);
}

async function overpass(consulta: string): Promise<ElementoOsm[]> {
  mkdirSync(CACHE_OSM, { recursive: true });
  const archivo = join(CACHE_OSM, `${createHash("sha256").update(consulta).digest("hex")}.json`);
  if (existsSync(archivo)) return JSON.parse(readFileSync(archivo, "utf8")) as ElementoOsm[];
  let ultimo: unknown;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "argos-agents-salidas/1" },
        body: `data=${encodeURIComponent(consulta)}`,
        signal: AbortSignal.timeout(60_000),
      });
      if (!r.ok) throw new Error(`${url} respondió ${r.status}`);
      const texto = await r.text();
      if (!texto.trimStart().startsWith("{")) throw new Error(`${url} no devolvió JSON`);
      const elementos = (JSON.parse(texto) as { elements: ElementoOsm[] }).elements;
      writeFileSync(archivo, JSON.stringify(elementos));
      return elementos;
    } catch (error) {
      ultimo = error;
      console.warn(`  ${url} falló: ${String(error)}`);
    }
  }
  throw new Error(`Overpass no respondió: ${String(ultimo)}`);
}

/**
 * Largo total de cada vía trunk a tertiary, por nombre, en metros. Desempata a favor de las
 * avenidas largas. Devuelve 0 si el nombre no es una vía (un mall, un destino genérico).
 */
function largoDeVia(vias: ElementoOsm[]): (s: Salida) => number {
  const largo = new Map<string, number>();
  for (const w of vias) {
    if (!VIAS_NOMBRE.has(w.tags?.highway ?? "")) continue;
    const g = w.geometry ?? [];
    let m = 0;
    for (let i = 1; i < g.length; i++) m += distanciaM([g[i - 1].lon, g[i - 1].lat], [g[i].lon, g[i].lat]);
    const clave = normalizar(nombreCorto(w.tags?.name ?? ""));
    largo.set(clave, (largo.get(clave) ?? 0) + m);
  }
  return (s) => largo.get(normalizar(nombreCorto(s.via ?? ""))) ?? 0;
}

// ─── Accesos a autopista ─────────────────────────────────────────────────────

/** Calle con nombre (trunk a tertiary, no autopista) más cercana al punto, hasta 400 m. */
function calleCercana(p: Coordenada, vias: ElementoOsm[], excluir: RegExp): string | null {
  let mejor: string | null = null;
  let d = 400;
  for (const w of vias) {
    if (!VIAS_NOMBRE.has(w.tags?.highway ?? "") || excluir.test(w.tags?.name ?? "")) continue;
    const g = w.geometry ?? [];
    for (let i = 1; i < g.length; i++) {
      const dd = distanciaSegmentoM(p, [g[i - 1].lon, g[i - 1].lat], [g[i].lon, g[i].lat]);
      if (dd < d) [mejor, d] = [w.tags?.name ?? null, dd];
    }
  }
  return mejor;
}

/** Primer destino útil de un tag "destination" ("Padre Hurtado;Alto Las Condes"). */
function destino(tags: Record<string, string> | undefined): string | null {
  const valor = tags?.["destination:street"] ?? tags?.destination ?? tags?.name;
  if (!valor) return null;
  const primero = valor
    .split(/[;/]/)
    .map((x) => x.trim())
    .find((x) => x && !/calle local|al poniente|al oriente/i.test(x));
  return primero ?? null;
}

async function accesos(limites: Limite[], etapa: Limite[], vias: ElementoOsm[], fecha: string): Promise<Salida[]> {
  const consulta =
    `[out:json][timeout:60];node["highway"="motorway_junction"](${CAJA_ACCESOS})->.j;` +
    `.j out body;way(bn.j)["highway"~"^motorway"];out geom;`;
  const elementos = await overpass(consulta);
  const nodos = elementos.filter((e) => e.type === "node").sort((a, b) => a.id - b.id);
  const ways = elementos.filter((e) => e.type === "way");

  const candidatos: (Salida & { rango: number })[] = [];
  for (const n of nodos) {
    const p: Coordenada = [n.lon ?? 0, n.lat ?? 0];
    const padres = ways.filter((w) => w.tags?.highway === "motorway" && w.nodes?.includes(n.id));
    const autopista = AUTOPISTAS.find((a) => padres.some((w) => a.patron.test(w.tags?.name ?? "")));
    if (!autopista) continue;
    const local = comunaDe(p, limites);
    const enEtapa = local && ETAPA.includes(local.codigo) ? local : null;
    const cercana = enEtapa ?? etapa.map((l) => ({ l, d: distanciaALimiteM(p, l) })).sort((a, b) => a.d - b.d)[0];
    const comuna = enEtapa ?? ("l" in cercana && cercana.d <= RADIO_ACCESO_M ? cercana.l : null);
    if (!comuna) continue;

    // Nombre de la calle: el destino del nodo, el de la rampa, o la calle cercana al fin de la rampa.
    // Una calle que es otra autopista o un enlace no es una salida a la ciudad.
    const excluir = /vespucio|kennedy$|costanera norte|nororiente|autopista|ruta 5|^central$|enlace/i;
    const rampa = ways.find((w) => w.tags?.highway === "motorway_link" && w.nodes?.[0] === n.id);
    const fin = rampa?.geometry?.at(-1);
    const calle =
      destino(n.tags) ??
      destino(rampa?.tags) ??
      calleCercana(fin ? [fin.lon, fin.lat] : p, vias, excluir) ??
      calleCercana(p, vias, excluir);
    if (!calle || excluir.test(calle) || excluir.test(nombreCorto(calle))) continue;
    if (normalizar(calle).includes(normalizar(autopista.nombre))) continue;

    const nombre = `Acceso ${autopista.nombre} por ${nombreCorto(calle)}`;
    candidatos.push({
      id: `acceso-${slug(autopista.nombre)}-${slug(nombreCorto(calle))}`,
      nombre,
      tipo: "autopista",
      lat: redondear(p[1]),
      lon: redondear(p[0]),
      comuna: (local ?? comuna).nombre,
      codigo_comuna: (local ?? comuna).codigo,
      comuna_etapa: comuna.nombre,
      autopista: autopista.nombre,
      via: calle,
      fuente: `OpenStreetMap vía Overpass, nodo motorway_junction ${n.id}, ${fecha} (© colaboradores de OSM, ODbL)`,
      rango: enEtapa ? 0 : 1,
    });
  }

  // Un acceso por autopista y calle (los dos sentidos quedan juntos).
  const salida: (Salida & { rango: number })[] = [];
  for (const c of candidatos) {
    const iguales = salida.filter((s) => s.id === c.id || s.id.startsWith(`${c.id}-`));
    if (iguales.some((s) => distanciaM([s.lon, s.lat], [c.lon, c.lat]) < MISMO_ACCESO_M)) continue;
    if (iguales.length) c.id = `${c.id}-${iguales.length + 1}`;
    salida.push(c);
  }
  // Reparto: por turnos entre autopistas; en cada una, primero las de la etapa y las avenidas largas.
  const largoDe = largoDeVia(vias);
  return porTurnos(salida, (s) => s.autopista ?? "", (a, b) => a.rango - b.rango || largoDe(b) - largoDe(a) || a.id.localeCompare(b.id))
    .slice(0, MAX_ACCESOS)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ rango: _, ...s }) => s);
}

// ─── Cruces de límite comunal ────────────────────────────────────────────────

function cruces(limites: Limite[], etapa: Limite[], vias: ElementoOsm[]): Salida[] {
  const caja = cajaDe(etapa.flatMap((l) => l.poligonos));
  const largoDe = largoDeVia(vias);
  const candidatos: (Salida & { rango: number; par: string })[] = [];
  for (const w of vias) {
    const rango = VIAS_LIMITE.get(w.tags?.highway ?? "");
    const via = w.tags?.name;
    if (rango === undefined || !via || !w.geometry) continue;
    const g = w.geometry.map((x) => [x.lon, x.lat] as Coordenada);
    for (let i = 1; i < g.length; i++) {
      const [p, q] = [g[i - 1], g[i]];
      if (!enCaja(p, caja, 0.01) && !enCaja(q, caja, 0.01)) continue;
      const cp = comunaDe(p, limites);
      const cq = comunaDe(q, limites);
      if (!cp || !cq || cp.codigo === cq.codigo) continue;
      const propia = ETAPA.includes(cp.codigo) ? cp : ETAPA.includes(cq.codigo) ? cq : null;
      if (!propia) continue;
      const vecina = propia === cp ? cq : cp;
      // Punto de cruce: donde el segmento corta el borde DPA de la comuna propia.
      let punto: Coordenada | null = null;
      let ang = 0;
      for (const pol of propia.poligonos) {
        for (const anillo of pol) {
          for (let k = 1; k < anillo.length && !punto; k++) {
            punto = interseccion(p, q, anillo[k - 1], anillo[k]);
            if (punto) ang = angulo(p, q, anillo[k - 1], anillo[k]);
          }
        }
      }
      if (!punto || ang < ANGULO_MIN_GRADOS) continue;
      const par = [propia.codigo, vecina.codigo].sort().join("-");
      const corto = nombreCorto(via);
      candidatos.push({
        id: `limite-${slug(propia.nombre)}-${slug(vecina.nombre)}-${slug(corto)}`,
        nombre: `${via}, límite ${propia.nombre} y ${vecina.nombre}`,
        tipo: "limite",
        lat: redondear(punto[1]),
        lon: redondear(punto[0]),
        comuna: propia.nombre,
        codigo_comuna: propia.codigo,
        comuna_etapa: propia.nombre,
        comuna_vecina: vecina.nombre,
        via,
        fuente: `Límite DPA/BCN (backend/mcp/ui/geo/comunas.json) cruzado con vía ${w.tags?.highway} de OpenStreetMap, way ${w.id} (© colaboradores de OSM, ODbL)`,
        rango,
        par,
      });
    }
  }

  // Un cruce por vía y par de comunas (las dos calzadas quedan juntas).
  candidatos.sort(
    (a, b) => a.rango - b.rango || largoDe(b) - largoDe(a) || a.id.localeCompare(b.id) || a.lat - b.lat || a.lon - b.lon,
  );
  const unicos: typeof candidatos = [];
  for (const c of candidatos) {
    const clave = `${normalizar(nombreCorto(c.via ?? ""))}|${c.par}`;
    const iguales = unicos.filter((u) => `${normalizar(nombreCorto(u.via ?? ""))}|${u.par}` === clave);
    if (iguales.some((u) => distanciaM([u.lon, u.lat], [c.lon, c.lat]) < MISMO_CRUCE_M)) continue;
    if (unicos.some((u) => u.par === c.par && distanciaM([u.lon, u.lat], [c.lon, c.lat]) < MISMO_PUNTO_M)) continue;
    if (iguales.length) c.id = `${c.id}-${iguales.length + 1}`;
    unicos.push(c);
  }

  // Reparto: por turnos entre pares de comunas; en cada par, primero la vía más importante.
  return porTurnos(unicos, (c) => c.par, (a, b) => a.rango - b.rango || largoDe(b) - largoDe(a) || a.id.localeCompare(b.id))
    .slice(0, MAX_LIMITES)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ rango: _r, par: _p, ...s }) => s);
}

/**
 * Ordena por turnos: el primero de cada grupo, luego el segundo de cada grupo, etc.
 * Los grupos van en orden de clave; dentro de cada grupo manda `orden`.
 */
function porTurnos<T>(lista: T[], grupo: (x: T) => string, orden: (a: T, b: T) => number): T[] {
  const grupos = new Map<string, T[]>();
  for (const x of lista) grupos.set(grupo(x), [...(grupos.get(grupo(x)) ?? []), x]);
  const claves = [...grupos.keys()].sort();
  for (const k of claves) grupos.get(k)?.sort(orden);
  const salida: T[] = [];
  for (let i = 0; salida.length < lista.length; i++) {
    for (const k of claves) {
      const x = grupos.get(k)?.[i];
      if (x) salida.push(x);
    }
  }
  return salida;
}

// ─── Principal ───────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const limites = leerLimites();
  const etapa = limites.filter((l) => ETAPA.includes(l.codigo));
  const vias = viasEnCache();
  if (!vias.length) throw new Error(`No hay vías en ${CACHE_OSM}. Corre antes backend/agents/scripts/perfiles.ts.`);
  const fecha = new Date().toISOString().slice(0, 10);

  const listaAccesos = await accesos(limites, etapa, vias, fecha);
  const listaLimites = cruces(limites, etapa, vias);
  const archivo: ArchivoSalidas = {
    version: 1,
    generado_en: fecha,
    origen: "real",
    fuentes: [
      `Accesos: nodos motorway_junction de OpenStreetMap vía Overpass, ${fecha} (© colaboradores de OSM, ODbL)`,
      "Límites comunales: DPA/BCN (backend/mcp/ui/geo/comunas.json)",
      "Vías: OpenStreetMap, caché de backend/agents/scripts/perfiles.ts (© colaboradores de OSM, ODbL)",
    ],
    limites_de_datos: [
      `Accesos de Costanera Norte, Kennedy y Vespucio dentro de la etapa o a menos de ${RADIO_ACCESO_M / 1000} km.`,
      ...AUTOPISTAS.filter((a) => !listaAccesos.some((s) => s.autopista === a.nombre)).map(
        (a) => `${a.nombre} no tiene accesos a menos de ${RADIO_ACCESO_M / 1000} km de la etapa.`,
      ),
      "comuna es donde está el punto; comuna_etapa, la comuna de la etapa que lo usa como salida.",
      "Un acceso por autopista y calle: los dos sentidos quedan en un punto.",
      "Cruces de límite solo en vías trunk, primary y secondary con nombre en OSM.",
      "Un cruce por vía y par de comunas. No incluye calles menores ni pasos peatonales.",
    ],
    comunas: etapa.map((l) => ({ codigo: l.codigo, nombre: l.nombre })),
    salidas: [...listaAccesos, ...listaLimites],
  };
  writeFileSync(SALIDA, `${JSON.stringify(archivo, null, 2)}\n`);
  console.log(`${listaAccesos.length} accesos a autopista, ${listaLimites.length} cruces de límite`);
  for (const s of archivo.salidas) console.log(`  ${s.tipo.padEnd(9)} ${s.comuna_etapa.padEnd(13)} ${s.comuna.padEnd(13)} ${s.nombre}`);
}

await main();
