// Hechos recientes (prensa y redes, tabla `hechos` que llena ingest) en el mapa en vivo y con
// nombres como los dice la gente: "balazos", "turbazo", "portonazo".
//
// - La columna `gravedad` viene vacía hasta que exista el clasificador: el color del mapa sale del
//   tipo con la escala de 4 niveles de D11 (crítica, alta, media, baja).
// - Accidentes e incendios no son delitos: no van al mapa de delitos ni a los conteos del lugar.
// - Solo se dibuja lo que tiene un punto propio (calle, esquina, sector, hito). Con precisión
//   "comuna" el punto es el centro de la comuna, no dónde pasó: eso va en la lista, no en el mapa,
//   salvo que el texto nombre un lugar conocido de esa comuna ("Están robando en la UDD"): ahí se
//   dibuja en ese lugar (ver ubicarPorMencion).

import { DatoNoEncontrado, type FilaHecho, normalizar } from "./datos";
import { lugarMencionado } from "./barrios";
import { distanciaM } from "./geo";
import { comunaEn } from "./lugares";
import type { Gravedad } from "./incidentes";

interface TipoHecho {
  nombre: string;
  gravedad: Gravedad;
  /** Cómo lo dice la gente, sin tildes. Se busca como palabra o frase dentro del texto pedido. */
  dichos: string[];
}

export const TIPOS_HECHO: Record<string, TipoHecho> = {
  homicidio: { nombre: "Homicidio", gravedad: "critica", dichos: ["homicidio", "asesinato", "asesinado", "asesinan", "mataron", "muerto", "muerte", "crimen", "femicidio"] },
  disparos: { nombre: "Disparos", gravedad: "critica", dichos: ["disparos", "disparo", "balazos", "balazo", "balacera", "balaceras", "baleo", "baleado", "tiroteo", "tiros", "balas", "bala loca"] },
  secuestro: { nombre: "Secuestro", gravedad: "critica", dichos: ["secuestro", "secuestros", "secuestrado", "plagio"] },
  "delito-sexual": { nombre: "Delito sexual", gravedad: "critica", dichos: ["delito sexual", "violacion", "abuso sexual", "acoso sexual"] },
  armas: { nombre: "Armas", gravedad: "critica", dichos: ["armas", "arma", "armamento", "pistola", "escopeta"] },
  explosivos: { nombre: "Explosivos", gravedad: "critica", dichos: ["explosivos", "explosivo", "bomba", "artefacto explosivo"] },
  "robo-violento": { nombre: "Robo violento", gravedad: "alta", dichos: ["robo violento", "robo con violencia", "robo con intimidacion", "asalto", "asaltos", "turbazo", "encerrona", "portonazo", "abordaje", "violento"] },
  lesiones: { nombre: "Lesiones", gravedad: "alta", dichos: ["lesiones", "herido", "heridos", "agresion", "golpiza", "apunalado", "rina", "pelea"] },
  persecucion: { nombre: "Persecución", gravedad: "alta", dichos: ["persecucion", "persecuciones", "fuga"] },
  "violencia-intrafamiliar": { nombre: "Violencia intrafamiliar", gravedad: "alta", dichos: ["violencia intrafamiliar", "vif"] },
  "robo-sorpresa": { nombre: "Robo por sorpresa", gravedad: "alta", dichos: ["robo por sorpresa", "lanzazo", "carterazo"] },
  "robo-fuerza": { nombre: "Robo con fuerza", gravedad: "media", dichos: ["robo con fuerza"] },
  "robo-comercio": { nombre: "Robo a comercio", gravedad: "media", dichos: ["robo a comercio", "robo en local", "saqueo", "saqueos"] },
  "robo-vehiculo": { nombre: "Robo de vehículo", gravedad: "media", dichos: ["robo de vehiculo", "robo de auto", "auto robado", "autos robados", "robo de autos"] },
  "robo-domicilio": { nombre: "Robo en domicilio", gravedad: "media", dichos: ["robo en domicilio", "robo de casa", "robo en casa", "entraron a robar", "escalamiento"] },
  "robo-otros": { nombre: "Otros robos", gravedad: "media", dichos: [] },
  hurto: { nombre: "Hurto", gravedad: "media", dichos: ["hurto", "hurtos", "mechero"] },
  drogas: { nombre: "Drogas", gravedad: "media", dichos: ["drogas", "droga", "narco", "narcotrafico", "microtrafico", "trafico de drogas"] },
  receptacion: { nombre: "Receptación", gravedad: "media", dichos: ["receptacion"] },
  estafa: { nombre: "Estafa", gravedad: "media", dichos: ["estafa", "estafas", "fraude"] },
  amenazas: { nombre: "Amenazas", gravedad: "media", dichos: ["amenazas", "amenaza", "amenazo"] },
  menores: { nombre: "Menores involucrados", gravedad: "media", dichos: ["menores", "menor de edad"] },
  danos: { nombre: "Daños", gravedad: "baja", dichos: ["danos", "vandalismo", "rayados"] },
  desorden: { nombre: "Desórdenes", gravedad: "baja", dichos: ["desorden", "desordenes"] },
  "desorden-publico": { nombre: "Desórdenes públicos", gravedad: "baja", dichos: ["desorden publico", "barricadas", "manifestacion"] },
  incivilidades: { nombre: "Incivilidades", gravedad: "baja", dichos: ["incivilidades", "ruidos molestos"] },
  "consumo-via-publica": { nombre: "Consumo en la vía pública", gravedad: "baja", dichos: ["consumo en la via publica", "beber en la calle"] },
};

/** Tipos que ingest recolecta pero no son delitos: fuera del mapa y de los conteos del lugar. */
export const NO_DELITOS = ["accidente-vial", "accidente-grave", "incendio"];

/** "robo" a secas = todos los robos. */
const ROBOS = Object.keys(TIPOS_HECHO).filter((t) => t.startsWith("robo-"));

/** "Balaceras en Ñuñoa" -> "balacera en nunoa": minúsculas, sin tildes ni plurales, para comparar. */
function singular(texto: string): string {
  return normalizar(texto)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 5 && w.endsWith("es") ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
    .join(" ");
}

/**
 * Tipos de hecho que nombra el texto ("balazos" -> disparos, "robos" -> todos los robos). Si no
 * reconoce nada, el error lista los tipos para que el agente pregunte o reintente.
 */
export function resolverTiposHecho(texto: string): string[] {
  const t = ` ${singular(texto)} `;
  const tipos = new Set<string>();
  for (const [clave, info] of Object.entries(TIPOS_HECHO)) {
    const frases = [clave.replace(/-/g, " "), info.nombre, ...info.dichos].map(singular);
    if (frases.some((f) => f && t.includes(` ${f} `))) tipos.add(clave);
  }
  if (!tipos.size && /\s(robo|robos|roban|robaron)\s/.test(t)) for (const r of ROBOS) tipos.add(r);
  if (!tipos.size) {
    throw new DatoNoEncontrado(
      `No reconozco el tipo "${texto}". Tipos: ${Object.values(TIPOS_HECHO).map((i) => i.nombre.toLowerCase()).join(", ")}.`,
    );
  }
  return [...tipos];
}

export const nombreTipoHecho = (tipo: string) => TIPOS_HECHO[tipo]?.nombre ?? tipo.replace(/-/g, " ");
export const gravedadHecho = (tipo: string): Gravedad => TIPOS_HECHO[tipo]?.gravedad ?? "baja";

/**
 * Un hecho que ingest dejó en el centro de la comuna, pero cuyo texto nombra un lugar conocido de
 * esa misma comuna ("Están robando en la UDD", Las Condes), se ubica en ese lugar. Si no nombra
 * ninguno, o el lugar es de otra comuna, devuelve null (no se inventa un punto).
 */
export function ubicarPorMencion(f: FilaHecho): FilaHecho | null {
  const l = lugarMencionado(`${f.titulo ?? ""} ${f.lugar ?? ""}`);
  if (!l) return null;
  const comunas = l.comunas ?? [comunaEn(l)?.nombre].filter((n): n is string => !!n);
  if (!comunas.some((c) => normalizar(c) === normalizar(f.comuna ?? ""))) return null;
  return { ...f, lat: l.lat, lon: l.lng, lugar: `${l.nombre} (nombrado en el texto)`, precision: l.tipo };
}

/** Hechos para el mapa: los que traen punto propio y los de comuna que nombran un lugar conocido. */
export function hechosDibujables(filas: FilaHecho[]): FilaHecho[] {
  return filas.flatMap((f) => ((f.precision ?? "comuna") !== "comuna" ? [f] : (ubicarPorMencion(f) ?? [])));
}

const REDES = new Set(["x", "x_recientes", "twitter", "instagram", "tiktok", "facebook", "reddit", "redes"]);

/** "Redes sociales (sin verificar)" si solo viene de redes; si no, prensa y redes. */
function reportadoPor(medios: string[]): string {
  return medios.length && medios.every((m) => REDES.has(m.toLowerCase()))
    ? "Redes sociales (sin verificar)"
    : "Prensa y redes (sin verificar)";
}

/** Marcador de un hecho en el mapa en vivo: mismo formato que un incidente, con `origen: "prensa"`. */
export function hechoEnMapa(f: FilaHecho, cerca?: { lng: number; lat: number }) {
  const punto = { lng: f.lon, lat: f.lat };
  const medios = f.fuentes?.split(",").filter(Boolean) ?? [];
  return {
    id: `hecho-${f.item_id}`,
    origen: "prensa" as const,
    tipo: nombreTipoHecho(f.tipo),
    gravedad: gravedadHecho(f.tipo),
    comuna: f.comuna,
    ...punto,
    reportado_en: new Date(f.fecha).toISOString(),
    reportado_por: reportadoPor(medios),
    estado: "en_atencion" as const,
    titulo: f.titulo,
    url: f.url,
    lugar: f.lugar,
    precision: f.precision ?? "comuna",
    menciones: f.menciones ?? 1,
    medios,
    ...(cerca ? { distancia_m: Math.round(distanciaM(punto, cerca)) } : {}),
  };
}
export type HechoEnMapa = ReturnType<typeof hechoEnMapa>;
