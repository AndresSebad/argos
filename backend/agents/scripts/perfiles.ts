// Genera los perfiles de zona: un JSON por comuna en data/perfiles/<codigo>.json.
// Dueño: ingesta. Diseño: docs/architecture/orquestador.md, flujo 2 ("Perfil de zona").
//
// Uso (desde backend/agents):
//   bun scripts/perfiles.ts                 # comunas de la etapa (COMUNAS_ETAPA)
//   bun scripts/perfiles.ts 13114 13120     # comunas elegidas (cualquiera de Santiago)
//   bun scripts/perfiles.ts --semilla       # sin red: hitos de backend/mcp/src/escenario.ts
//
// Pasos:
// 1. Límites: el polígono DPA de cada comuna (backend/mcp/ui/geo/comunas.json).
// 2. Hitos: OpenStreetMap vía Overpass, en la caja de todas las comunas pedidas: vías con
//    nombre, malls, estaciones de metro, parques, plazas y barrios. Cada hito cae en una
//    comuna por punto en polígono. Una vía larga tiene un tramo por comuna.
// 3. Cruces: nodos compartidos entre vías de distinto nombre (al menos una principal).
// 4. Tramos: la numeración de cada vía en la comuna, de las direcciones de OSM.
// 5. Cuentas: data/perfiles/cuentas.json (revisión manual).
// 6. Salida: data/perfiles/<codigo>.json y data/perfiles/index.ts (los importa el Worker).
//
// Datos de OpenStreetMap © colaboradores de OSM, licencia ODbL.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMUNAS_ETAPA, COMUNAS_SANTIAGO } from "../src/config";
import type { Coordenada, Poligono } from "../src/contrato";
import { cajaDe, distanciaM, enCaja, enPoligonos, redondear } from "../src/perfiles/geo";
import { aliasLugar, aliasVia, claveLugar, claveVia, normalizar } from "../src/perfiles/normalizar";
import type { Cruce, CuentaX, Hito, PerfilZona, TipoHito, TramoVia } from "../src/perfiles/tipos";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, "..");
const SALIDA = join(RAIZ, "data", "perfiles");
const LIMITES = join(RAIZ, "..", "mcp", "ui", "geo", "comunas.json");

const OVERPASS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
/** Lado de cada celda de consulta, en grados (~7 km): una caja grande da 504 en Overpass. */
const CELDA_GRADOS = 0.06;
const PRINCIPALES = new Set(["motorway", "trunk", "primary", "secondary", "tertiary"]);
const MENORES = ["residential", "unclassified", "living_street"];
/** Dos cruces del mismo par a menos de esto son el mismo (calzadas dobles, rotondas). */
const MISMO_CRUCE_M = 300;

// ─── Tipos de Overpass ───────────────────────────────────────────────────────

interface ElementoOsm {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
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

// ─── Entrada ─────────────────────────────────────────────────────────────────

function leerLimites(): Map<string, Limite> {
  const geo = JSON.parse(readFileSync(LIMITES, "utf8")) as {
    features: { id: number; properties: { nombre: string }; geometry: { type: string; coordinates: unknown } }[];
  };
  const salida = new Map<string, Limite>();
  for (const f of geo.features) {
    const poligonos =
      f.geometry.type === "Polygon" ? [f.geometry.coordinates as Poligono] : (f.geometry.coordinates as Poligono[]);
    salida.set(String(f.id), { codigo: String(f.id), nombre: f.properties.nombre, poligonos, caja: cajaDe(poligonos) });
  }
  return salida;
}

function leerCuentas(): Record<string, CuentaX[]> {
  const ruta = join(SALIDA, "cuentas.json");
  if (!existsSync(ruta)) return {};
  const datos = JSON.parse(readFileSync(ruta, "utf8")) as { comunas: Record<string, CuentaX[]> };
  return datos.comunas ?? {};
}

/** Caché local de respuestas de Overpass: correr el script de nuevo no repite consultas. */
const CACHE_OSM = join(tmpdir(), "argos-agents-osm");

async function overpassUna(consulta: string): Promise<ElementoOsm[]> {
  mkdirSync(CACHE_OSM, { recursive: true });
  const archivo = join(CACHE_OSM, `${createHash("sha256").update(consulta).digest("hex")}.json`);
  if (existsSync(archivo)) return JSON.parse(readFileSync(archivo, "utf8")) as ElementoOsm[];
  const elementos = await overpassRed(consulta);
  writeFileSync(archivo, JSON.stringify(elementos));
  return elementos;
}

async function overpassRed(consulta: string): Promise<ElementoOsm[]> {
  let ultimo: unknown;
  for (const [k, url] of OVERPASS.entries()) {
    // El primer servidor responde 504 cuando está cargado: se insiste más con él.
    const intentos = k === 0 ? 6 : 1;
    for (let intento = 0; intento < intentos; intento++) {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "argos-agents-perfiles/1" },
          body: `data=${encodeURIComponent(consulta)}`,
          signal: AbortSignal.timeout(180_000),
        });
        if (!r.ok) throw new Error(`${url} respondió ${r.status}`);
        const texto = await r.text();
        if (!texto.trimStart().startsWith("{")) throw new Error(`${url} no devolvió JSON`);
        await new Promise((ok) => setTimeout(ok, 1500));
        return (JSON.parse(texto) as { elements: ElementoOsm[] }).elements;
      } catch (error) {
        ultimo = error;
        if (intento + 1 < intentos) await new Promise((ok) => setTimeout(ok, 10_000 * (intento + 1)));
      }
    }
    console.warn(`  ${url} falló: ${String(ultimo)}`);
  }
  throw new Error(`Overpass no respondió: ${String(ultimo)}`);
}

/**
 * Corre la consulta en celdas que tocan alguna comuna y junta el resultado sin repetidos.
 * `armar` recibe la caja "sur,oeste,norte,este".
 */
async function overpass(armar: (bb: string) => string, limites: Limite[]): Promise<ElementoOsm[]> {
  const caja = cajaDe(limites.flatMap((l) => l.poligonos));
  const vistos = new Map<string, ElementoOsm>();
  const celdas: number[][] = [];
  for (let o = caja[0]; o < caja[2]; o += CELDA_GRADOS) {
    for (let s = caja[1]; s < caja[3]; s += CELDA_GRADOS) {
      const celda = [o, s, Math.min(o + CELDA_GRADOS, caja[2]), Math.min(s + CELDA_GRADOS, caja[3])];
      if (limites.some((l) => cajasSeTocan(celda, l.caja) && celdaTocaComuna(celda, l))) celdas.push(celda);
    }
  }
  for (const [i, c] of celdas.entries()) {
    const elementos = await celdaOverpass(armar, c, 0);
    for (const e of elementos) vistos.set(`${e.type}/${e.id}`, e);
    process.stdout.write(`  celda ${i + 1}/${celdas.length}: ${elementos.length}\n`);
  }
  return [...vistos.values()];
}

/** Si una celda falla (504 por tamaño), se parte en 4 y se intenta de nuevo, hasta 2 veces. */
async function celdaOverpass(armar: (bb: string) => string, c: number[], profundidad: number): Promise<ElementoOsm[]> {
  try {
    return await overpassUna(armar(`${c[1]},${c[0]},${c[3]},${c[2]}`));
  } catch (error) {
    if (profundidad >= 2) throw error;
    console.warn(`  celda partida en 4 (nivel ${profundidad + 1})`);
    const [o, s, e, n] = c;
    const [mo, ms] = [(o + e) / 2, (s + n) / 2];
    const partes = [
      [o, s, mo, ms],
      [mo, s, e, ms],
      [o, ms, mo, n],
      [mo, ms, e, n],
    ];
    const salida: ElementoOsm[] = [];
    for (const p of partes) salida.push(...(await celdaOverpass(armar, p, profundidad + 1)));
    return salida;
  }
}

function cajasSeTocan(a: number[], b: number[]): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/** Aproximado: algún vértice de la comuna en la celda, o algún punto de una grilla 3x3 en la comuna. */
function celdaTocaComuna(celda: number[], l: Limite): boolean {
  for (const pol of l.poligonos) for (const p of pol[0] ?? []) if (enCaja(p, celda)) return true;
  for (let i = 0; i <= 2; i++) {
    for (let j = 0; j <= 2; j++) {
      const p: Coordenada = [celda[0] + ((celda[2] - celda[0]) * i) / 2, celda[1] + ((celda[3] - celda[1]) * j) / 2];
      if (enPoligonos(p, l.poligonos)) return true;
    }
  }
  return false;
}

// ─── Proceso ─────────────────────────────────────────────────────────────────

function comunaDe(p: Coordenada, limites: Limite[]): string | null {
  for (const l of limites) if (enCaja(p, l.caja) && enPoligonos(p, l.poligonos)) return l.codigo;
  return null;
}

/** Punto de la lista más cercano al promedio: cae sobre la vía, no fuera de ella. */
function puntoCentral(puntos: Coordenada[]): Coordenada {
  const m: Coordenada = [
    puntos.reduce((s, p) => s + p[0], 0) / puntos.length,
    puntos.reduce((s, p) => s + p[1], 0) / puntos.length,
  ];
  let mejor = puntos[0];
  let d = Infinity;
  for (const p of puntos) {
    const dp = distanciaM(p, m);
    if (dp < d) [mejor, d] = [p, dp];
  }
  return redondear(mejor);
}

function tramoDe(numeros: number[]): TramoVia | null {
  if (!numeros.length) return null;
  const orden = [...numeros].sort((a, b) => a - b);
  // Sin los extremos (2 %) si hay muestras de sobra: una dirección mal escrita no estira el tramo.
  const corte = orden.length >= 50 ? Math.floor(orden.length * 0.02) : 0;
  const util = orden.slice(corte, orden.length - corte);
  const pares = numeros.filter((n) => n % 2 === 0).length;
  const paridad =
    numeros.length >= 5 && pares / numeros.length >= 0.9
      ? "par"
      : numeros.length >= 5 && pares / numeros.length <= 0.1
        ? "impar"
        : null;
  return { desde: util[0], hasta: util[util.length - 1], paridad, muestras: numeros.length };
}

function tipoLugar(tags: Record<string, string>): TipoHito | null {
  const nombre = normalizar(tags.name ?? "");
  if (tags.shop === "mall") return "mall";
  if (tags.station === "subway" || tags.subway === "yes" || /metro/i.test(tags.network ?? "")) {
    if (tags.railway === "station" || tags.public_transport === "station") return "metro";
  }
  if (tags.place === "square" || nombre.startsWith("plaza ")) return "plaza";
  if (tags.leisure === "park") return "parque";
  if (tags.place && ["neighbourhood", "suburb", "quarter"].includes(tags.place)) return "barrio";
  return null;
}

interface Acumulado {
  nombres: Map<string, number>;
  puntos: Coordenada[];
  principal: boolean;
  numeros: number[];
}

function generar(
  limites: Limite[],
  vias: ElementoOsm[],
  lugares: ElementoOsm[],
  direcciones: ElementoOsm[],
  cuentas: Record<string, CuentaX[]>,
  nombresComuna: ReadonlySet<string>,
  fuentes: string[],
): PerfilZona[] {
  const viasPorComuna = new Map<string, Map<string, Acumulado>>();
  const nodos = new Map<number, { coord: Coordenada; claves: Set<string>; principal: Set<string> }>();

  for (const w of vias) {
    const nombre = w.tags?.name;
    if (!nombre || !w.geometry || !w.nodes) continue;
    const clave = claveVia(nombre);
    if (!clave) continue;
    const principal = PRINCIPALES.has(w.tags?.highway ?? "");
    w.geometry.forEach((g, i) => {
      const coord: Coordenada = [g.lon, g.lat];
      const comuna = comunaDe(coord, limites);
      if (!comuna) return;
      const porClave = viasPorComuna.get(comuna) ?? new Map<string, Acumulado>();
      viasPorComuna.set(comuna, porClave);
      const acc: Acumulado = porClave.get(clave) ?? { nombres: new Map(), puntos: [], principal: false, numeros: [] };
      porClave.set(clave, acc);
      acc.nombres.set(nombre, (acc.nombres.get(nombre) ?? 0) + 1);
      acc.puntos.push(coord);
      acc.principal ||= principal;
      const id = w.nodes?.[i];
      if (id === undefined) return;
      const nodo = nodos.get(id) ?? { coord, claves: new Set(), principal: new Set() };
      nodos.set(id, nodo);
      nodo.claves.add(clave);
      if (principal) nodo.principal.add(clave);
    });
  }

  // Tramos: direcciones de OSM cuyo addr:street calza con una vía de la comuna.
  for (const d of direcciones) {
    const calle = d.tags?.["addr:street"];
    const numero = Number.parseInt(d.tags?.["addr:housenumber"] ?? "", 10);
    const lat = d.lat ?? d.center?.lat;
    const lon = d.lon ?? d.center?.lon;
    if (!calle || !Number.isFinite(numero) || numero <= 0 || lat === undefined || lon === undefined) continue;
    const comuna = comunaDe([lon, lat], limites);
    const acc = comuna ? viasPorComuna.get(comuna)?.get(claveVia(calle)) : undefined;
    if (acc) acc.numeros.push(numero);
  }

  // Cruces por comuna: nodos con dos o más claves, al menos una principal.
  const crucesPorComuna = new Map<string, Cruce[]>();
  const calleEnCruce = new Map<string, Set<string>>();
  for (const nodo of nodos.values()) {
    if (nodo.claves.size < 2 || nodo.principal.size === 0) continue;
    const comuna = comunaDe(nodo.coord, limites);
    if (!comuna) continue;
    const claves = [...nodo.claves].sort();
    const lista = crucesPorComuna.get(comuna) ?? [];
    crucesPorComuna.set(comuna, lista);
    for (let i = 0; i < claves.length; i++) {
      for (let j = i + 1; j < claves.length; j++) {
        const [a, b] = [claves[i], claves[j]];
        if (!nodo.principal.has(a) && !nodo.principal.has(b)) continue;
        const coord = redondear(nodo.coord);
        if (lista.some((c) => c.a === a && c.b === b && distanciaM(c.coord, coord) < MISMO_CRUCE_M)) continue;
        lista.push({ a, b, coord });
        const usadas = calleEnCruce.get(comuna) ?? new Set();
        calleEnCruce.set(comuna, usadas);
        usadas.add(a).add(b);
      }
    }
  }

  // Lugares con nombre.
  const lugaresPorComuna = new Map<string, Hito[]>();
  for (const l of lugares) {
    const tags = l.tags ?? {};
    const tipo = tags.name ? tipoLugar(tags) : null;
    const lat = l.lat ?? l.center?.lat;
    const lon = l.lon ?? l.center?.lon;
    if (!tipo || lat === undefined || lon === undefined) continue;
    const coord = redondear([lon, lat]);
    const comuna = comunaDe(coord, limites);
    if (!comuna) continue;
    const clave = claveLugar(tags.name);
    const lista = lugaresPorComuna.get(comuna) ?? [];
    lugaresPorComuna.set(comuna, lista);
    if (lista.some((h) => h.tipo === tipo && h.clave === clave)) continue;
    const alias = aliasLugar(tags.name, tipo);
    if (!alias.length) continue;
    lista.push({ clave, nombre: tags.name, tipo, alias, coord, tramo: null });
  }

  const ahora = new Date().toISOString();
  return limites.map((l) => {
    const hitos: Hito[] = [];
    const usadas = calleEnCruce.get(l.codigo) ?? new Set<string>();
    for (const [clave, acc] of viasPorComuna.get(l.codigo) ?? []) {
      // Las calles menores solo entran si forman un cruce con una principal.
      if (!acc.principal && !usadas.has(clave)) continue;
      const nombre = [...acc.nombres.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const alias = aliasVia(nombre, nombresComuna);
      if (!alias.length) continue;
      hitos.push({
        clave,
        nombre,
        tipo: acc.principal ? "via" : "calle",
        alias,
        coord: puntoCentral(acc.puntos),
        tramo: acc.principal ? tramoDe(acc.numeros) : null,
      });
    }
    hitos.push(...(lugaresPorComuna.get(l.codigo) ?? []));
    hitos.sort((a, b) => a.tipo.localeCompare(b.tipo) || a.clave.localeCompare(b.clave));
    const cruces = (crucesPorComuna.get(l.codigo) ?? []).sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
    return {
      version: 1,
      codigo: l.codigo,
      nombre: l.nombre,
      generado_en: ahora,
      fuentes,
      bbox: l.caja,
      poligonos: l.poligonos,
      hitos,
      cruces,
      cuentas: cuentas[l.codigo] ?? [],
    } satisfies PerfilZona;
  });
}

// ─── Semilla sin red ─────────────────────────────────────────────────────────

async function desdeSemilla(limites: Limite[], cuentas: Record<string, CuentaX[]>, nombresComuna: ReadonlySet<string>): Promise<PerfilZona[]> {
  const { LUGARES } = await import("../../mcp/src/escenario");
  const elementos: ElementoOsm[] = [];
  const lugares: ElementoOsm[] = [];
  let id = 1;
  for (const lugar of LUGARES) {
    const partes = lugar.nombre.split(/\s+con\s+/i);
    if (partes.length === 2) {
      // Un cruce: dos "vías" de un punto que comparten el nodo.
      const nodo = id++;
      for (const parte of partes) {
        elementos.push({
          type: "way",
          id: id++,
          nodes: [nodo],
          geometry: [{ lat: lugar.lat, lon: lugar.lng }],
          tags: { highway: "primary", name: parte.trim() },
        });
      }
    } else if (/parque arauco/i.test(lugar.nombre)) {
      lugares.push({ type: "node", id: id++, lat: lugar.lat, lon: lugar.lng, tags: { shop: "mall", name: "Parque Arauco" } });
    }
  }
  return generar(limites, elementos, lugares, [], cuentas, nombresComuna, [
    `Límites comunales: DPA/BCN (backend/mcp/ui/geo/comunas.json)`,
    `Hitos: semilla de backend/mcp/src/escenario.ts (sin OpenStreetMap)`,
    `Cuentas: data/perfiles/cuentas.json (revisión manual)`,
  ]);
}

// ─── Principal ───────────────────────────────────────────────────────────────

function escribirIndice(): void {
  const archivos = readdirSync(SALIDA)
    .filter((a) => /^\d{5}\.json$/.test(a))
    .sort();
  const lineas = [
    "// Generado por scripts/perfiles.ts. No editar a mano.",
    "// Perfiles de zona empaquetados en el Worker (replay sin red).",
    "",
    'import type { PerfilZona } from "../../src/perfiles/tipos";',
    ...archivos.map((a) => `import p${a.slice(0, 5)} from "./${a}";`),
    "",
    "export const PERFILES_EMPAQUETADOS: readonly PerfilZona[] = [",
    ...archivos.map((a) => `  p${a.slice(0, 5)} as unknown as PerfilZona,`),
    "];",
    "",
  ];
  writeFileSync(join(SALIDA, "index.ts"), lineas.join("\n"));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const semilla = args.includes("--semilla");
  const codigos = args.filter((a) => /^\d{5}$/.test(a));
  const pedidas = codigos.length ? codigos : [...COMUNAS_ETAPA];

  const todos = leerLimites();
  const limites = pedidas.map((c) => {
    const l = todos.get(c);
    if (!l) throw new Error(`No hay límite DPA para la comuna ${c}`);
    return l;
  });
  // Solo las comunas del Gran Santiago: "Padre Hurtado" es comuna de la región, pero aquí es
  // sobre todo una avenida de Las Condes y Vitacura.
  const nombresComuna = new Set(COMUNAS_SANTIAGO.map((c) => normalizar(c.nombre)));
  const cuentas = leerCuentas();

  let perfiles: PerfilZona[];
  if (semilla) {
    perfiles = await desdeSemilla(limites, cuentas, nombresComuna);
  } else {
    const tipos = [...PRINCIPALES, ...MENORES].join("|");
    console.log("Overpass: vías");
    const vias = await overpass((bb) => `[out:json][timeout:120];way["highway"~"^(${tipos})$"]["name"](${bb});out body geom;`, limites);
    console.log("Overpass: lugares");
    const lugares = await overpass(
      (bb) =>
      `[out:json][timeout:120];(` +
        `nwr["shop"="mall"]["name"](${bb});` +
        `nwr["railway"="station"]["station"="subway"]["name"](${bb});` +
        `nwr["public_transport"="station"]["subway"="yes"]["name"](${bb});` +
        `nwr["leisure"="park"]["name"](${bb});` +
        `nwr["place"="square"]["name"](${bb});` +
        `nwr["place"~"^(neighbourhood|suburb|quarter)$"]["name"](${bb});` +
        `);out center tags;`,
      limites,
    );
    // SIN_DIRECCIONES=1 salta la pasada más lenta. Sin ella no hay tramos por numeración.
    const sinDirecciones = process.env.SIN_DIRECCIONES === "1";
    if (!sinDirecciones) console.log("Overpass: direcciones");
    const direcciones = sinDirecciones ? [] : await overpass(
      (bb) => `[out:json][timeout:120];nwr["addr:street"]["addr:housenumber"](${bb});out center tags;`,
      limites,
    );
    const fecha = new Date().toISOString().slice(0, 10);
    perfiles = generar(limites, vias, lugares, direcciones, cuentas, nombresComuna, [
      `Límites comunales: DPA/BCN (backend/mcp/ui/geo/comunas.json)`,
      `Hitos, cruces y numeración: OpenStreetMap vía Overpass, ${fecha} (© colaboradores de OSM, ODbL)`,
      `Cuentas: data/perfiles/cuentas.json (revisión manual)`,
    ]);
  }

  for (const p of perfiles) {
    writeFileSync(join(SALIDA, `${p.codigo}.json`), `${JSON.stringify(p)}\n`);
    const cuenta = (t: TipoHito) => p.hitos.filter((h) => h.tipo === t).length;
    console.log(
      `${p.codigo} ${p.nombre}: ${cuenta("via")} vías, ${cuenta("calle")} calles, ${cuenta("mall")} malls, ` +
        `${cuenta("metro")} metro, ${cuenta("parque")} parques, ${cuenta("plaza")} plazas, ` +
        `${cuenta("barrio")} barrios, ${p.cruces.length} cruces, ${p.cuentas.length} cuentas`,
    );
  }
  escribirIndice();
}

await main();
