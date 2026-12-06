// Reconoce la comuna de un texto con los perfiles de zona. Dueño: ingesta. Puro, sin red.
//
// Un post casi siempre nombra la calle, el mall o la estación, y casi nunca la comuna. Por eso
// se buscan los hitos de todos los perfiles en el texto y cada hito es una evidencia:
//
// | Nivel | Evidencia                                                         |
// |-------|-------------------------------------------------------------------|
// | 4     | Coordenada de la fuente dentro de un límite comunal                |
// | 3     | Cruce "X con Y", dirección con número en el tramo, nombre de comuna |
// | 2     | Lugar con nombre (mall, metro, parque, plaza, barrio)              |
// | 1     | Vía sola (una vía larga cruza varias comunas)                       |
//
// Se parte del nivel más alto con evidencia y se afina con los niveles de abajo. Si al final
// queda una comuna, esa es. Si quedan varias, la señal lleva `comunas_posibles`.

import { COMUNAS_SANTIAGO } from "../config";
import type { CodigoComuna, Comuna, Coordenada } from "../contrato";
import { enCaja, enPoligonos } from "./geo";
import { normalizar, tokens } from "./normalizar";
import type { Hito, PerfilZona, TipoHito } from "./tipos";

export type TipoEvidencia = "coordenada" | "comuna" | "cruce" | "direccion" | "lugar" | "via";

export interface Evidencia {
  tipo: TipoEvidencia;
  /** Lo que se leyó en el texto (normalizado) o la coordenada. */
  texto: string;
  comunas: CodigoComuna[];
  coord: Coordenada | null;
  nivel: number;
}

export interface Reconocimiento {
  /** La comuna, si la evidencia alcanza para decidir. */
  comuna: CodigoComuna | null;
  /** Si `comuna` es null: las comunas posibles. Si no, []. */
  comunas_posibles: CodigoComuna[];
  /** Punto del hito que decidió, si hay uno solo. */
  coord: Coordenada | null;
  evidencia: Evidencia[];
}

export interface DatosExtra {
  lat?: number | null;
  lon?: number | null;
  /** Comuna que trae la fuente, como texto ("Las Condes"). */
  comuna_fuente?: string | null;
}

/** Palabras que unen dos calles en un cruce: "Kennedy con Padre Hurtado". */
const CONECTORES = new Set(["con", "esquina", "y", "e", "esq"]);
/** Palabras entre la vía y el número: "Apoquindo al 3000", "Kennedy número 5413". */
const ANTES_DEL_NUMERO = new Set(["numero", "al", "altura", "a", "la", "del", "de"]);
/** Nombres de comuna que solo cuentan con una palabra delante (son palabras comunes). */
const COMUNA_AMBIGUA: Record<string, string> = { santiago: "13101" };
const PREVIOS_COMUNA = new Set(["en", "comuna", "de"]);

interface Entrada {
  comuna: CodigoComuna;
  hito: Hito;
}

interface Coincidencia {
  inicio: number;
  fin: number;
  texto: string;
  entradas: Entrada[];
  comuna: CodigoComuna | null;
}

const NIVEL_LUGAR: Record<TipoHito, number> = {
  via: 1,
  calle: 0,
  mall: 2,
  metro: 2,
  parque: 2,
  plaza: 2,
  barrio: 2,
};

export class Reconocedor {
  private readonly alias = new Map<string, Entrada[]>();
  private readonly comunas = new Map<string, CodigoComuna>();
  /** "a|b" → comunas y coordenada de cada cruce. */
  private readonly cruces = new Map<string, { comuna: CodigoComuna; coord: Coordenada }[]>();
  private readonly maxTokens: number;

  constructor(
    private readonly perfiles: readonly PerfilZona[],
    comunas: readonly Comuna[] = COMUNAS_SANTIAGO,
  ) {
    for (const c of [...comunas, ...perfiles.map((p) => ({ codigo: p.codigo, nombre: p.nombre }))]) {
      const n = normalizar(c.nombre);
      if (!(n in COMUNA_AMBIGUA)) this.comunas.set(n, c.codigo);
    }
    let max = 3;
    for (const p of perfiles) {
      for (const hito of p.hitos) {
        // La clave de una vía también es alias, salvo que sea el nombre de una comuna que se
        // reconoce como tal ("vitacura"). Así "Padre Hurtado" (vía en Las Condes y comuna
        // fuera del Gran Santiago) se lee como vía.
        const extra = (hito.tipo === "via" || hito.tipo === "calle") && !this.comunas.has(hito.clave) ? [hito.clave] : [];
        for (const a of new Set([...hito.alias, ...extra])) {
          const lista = this.alias.get(a) ?? [];
          lista.push({ comuna: p.codigo, hito });
          this.alias.set(a, lista);
          max = Math.max(max, a.split(" ").length);
        }
      }
      for (const c of p.cruces) {
        const clave = `${c.a}|${c.b}`;
        const lista = this.cruces.get(clave) ?? [];
        lista.push({ comuna: p.codigo, coord: c.coord });
        this.cruces.set(clave, lista);
      }
    }
    this.maxTokens = max;
  }

  /** Comunas con perfil cargado. */
  get conPerfil(): CodigoComuna[] {
    return this.perfiles.map((p) => p.codigo);
  }

  reconocer(texto: string, extra: DatosExtra = {}): Reconocimiento {
    const t = tokens(texto);
    const coincidencias = this.buscar(t);
    const evidencia: Evidencia[] = [];

    // Nivel 4: coordenada de la fuente.
    if (typeof extra.lat === "number" && typeof extra.lon === "number") {
      const p: Coordenada = [extra.lon, extra.lat];
      const dentro = this.perfiles.filter((pf) => enCaja(p, pf.bbox) && enPoligonos(p, pf.poligonos)).map((pf) => pf.codigo);
      if (dentro.length) evidencia.push({ tipo: "coordenada", texto: `${p[1]},${p[0]}`, comunas: dentro, coord: p, nivel: 4 });
    }

    // Nivel 3: la comuna que trae la fuente.
    if (extra.comuna_fuente) {
      const codigo = this.comunas.get(normalizar(extra.comuna_fuente));
      if (codigo) evidencia.push({ tipo: "comuna", texto: normalizar(extra.comuna_fuente), comunas: [codigo], coord: null, nivel: 3 });
    }

    for (let i = 0; i < coincidencias.length; i++) {
      const m = coincidencias[i];
      if (m.comuna) {
        evidencia.push({ tipo: "comuna", texto: m.texto, comunas: [m.comuna], coord: null, nivel: 3 });
        continue;
      }
      // Cruce con la coincidencia siguiente: "X con Y".
      const sig = coincidencias[i + 1];
      if (sig && !sig.comuna && this.esCruce(t, m, sig)) {
        const cruce = this.evidenciaCruce(m, sig);
        if (cruce) {
          evidencia.push(cruce);
          i++;
          continue;
        }
      }
      // Dirección: "Kennedy 5413", "Apoquindo al 3000".
      const direccion = this.evidenciaDireccion(t, m);
      if (direccion) evidencia.push(direccion);
      const simple = this.evidenciaSimple(m);
      if (simple) evidencia.push(simple);
    }

    return decidir(evidencia);
  }

  /** Coincidencias más largas primero, sin solaparse. */
  private buscar(t: string[]): Coincidencia[] {
    const salida: Coincidencia[] = [];
    let i = 0;
    while (i < t.length) {
      let hallada: Coincidencia | null = null;
      for (let largo = Math.min(this.maxTokens, t.length - i); largo >= 1 && !hallada; largo--) {
        const texto = t.slice(i, i + largo).join(" ");
        const comuna = this.comunaEn(t, i, texto);
        if (comuna) hallada = { inicio: i, fin: i + largo, texto, entradas: [], comuna };
        else {
          const entradas = this.alias.get(texto);
          if (entradas) hallada = { inicio: i, fin: i + largo, texto, entradas, comuna: null };
        }
      }
      if (hallada) {
        salida.push(hallada);
        i = hallada.fin;
      } else i++;
    }
    return salida;
  }

  private comunaEn(t: string[], i: number, texto: string): CodigoComuna | null {
    // "av las condes" es una vía, no la comuna: el alias de la vía es más largo y gana antes.
    const directa = this.comunas.get(texto);
    if (directa) return directa;
    const ambigua = COMUNA_AMBIGUA[texto];
    if (ambigua && i > 0 && PREVIOS_COMUNA.has(t[i - 1])) return ambigua;
    return null;
  }

  private esCruce(t: string[], a: Coincidencia, b: Coincidencia): boolean {
    const entre = t.slice(a.fin, b.inicio);
    if (entre.length < 1 || entre.length > 2) return false;
    if (!entre.every((p) => CONECTORES.has(p))) return false;
    return esVia(a) && esVia(b);
  }

  private evidenciaCruce(a: Coincidencia, b: Coincidencia): Evidencia | null {
    const clavesA = clavesVia(a);
    const clavesB = clavesVia(b);
    const hallados: { comuna: CodigoComuna; coord: Coordenada }[] = [];
    for (const x of clavesA) {
      for (const y of clavesB) {
        if (x === y) continue;
        const [p, q] = [x, y].sort();
        hallados.push(...(this.cruces.get(`${p}|${q}`) ?? []));
      }
    }
    const texto = `${a.texto} con ${b.texto}`;
    if (hallados.length) {
      const comunas = unicas(hallados.map((h) => h.comuna));
      return { tipo: "cruce", texto, comunas, coord: comunas.length === 1 ? hallados[0].coord : null, nivel: 3 };
    }
    // Sin el cruce en los perfiles: las comunas que tienen las dos vías.
    const comunasA = new Set(a.entradas.map((e) => e.comuna));
    const comunes = unicas(b.entradas.map((e) => e.comuna).filter((c) => comunasA.has(c)));
    if (!comunes.length) return null;
    return { tipo: "cruce", texto, comunas: comunes, coord: null, nivel: 2 };
  }

  private evidenciaDireccion(t: string[], m: Coincidencia): Evidencia | null {
    const vias = m.entradas.filter((e) => e.hito.tipo === "via" && e.hito.tramo);
    if (!vias.length) return null;
    let j = m.fin;
    while (j < t.length && j < m.fin + 3 && ANTES_DEL_NUMERO.has(t[j])) j++;
    const numero = j < t.length && /^\d{1,5}$/.test(t[j]) ? Number(t[j]) : null;
    if (numero === null || numero === 0) return null;
    const calzan = vias.filter(({ hito }) => {
      const tr = hito.tramo;
      if (!tr || numero < tr.desde || numero > tr.hasta) return false;
      if (tr.paridad === "par" && numero % 2 !== 0) return false;
      if (tr.paridad === "impar" && numero % 2 === 0) return false;
      return true;
    });
    if (!calzan.length) return null;
    const comunas = unicas(calzan.map((e) => e.comuna));
    return { tipo: "direccion", texto: `${m.texto} ${numero}`, comunas, coord: null, nivel: 3 };
  }

  private evidenciaSimple(m: Coincidencia): Evidencia | null {
    // El tipo con más nivel manda: "Parque Arauco" es mall aunque haya una calle con ese nombre.
    let nivel = 0;
    for (const e of m.entradas) nivel = Math.max(nivel, NIVEL_LUGAR[e.hito.tipo]);
    if (nivel === 0) return null;
    const entradas = m.entradas.filter((e) => NIVEL_LUGAR[e.hito.tipo] === nivel);
    const comunas = unicas(entradas.map((e) => e.comuna));
    return {
      tipo: nivel === 1 ? "via" : "lugar",
      texto: m.texto,
      comunas,
      coord: entradas.length === 1 ? entradas[0].hito.coord : null,
      nivel,
    };
  }
}

function esVia(m: Coincidencia): boolean {
  return m.entradas.some((e) => e.hito.tipo === "via" || e.hito.tipo === "calle");
}

function clavesVia(m: Coincidencia): string[] {
  return unicas(m.entradas.filter((e) => e.hito.tipo === "via" || e.hito.tipo === "calle").map((e) => e.hito.clave));
}

function unicas<T>(lista: T[]): T[] {
  return [...new Set(lista)].sort();
}

/** Decide con la evidencia: parte del nivel más alto y afina con los de abajo. Puro. */
export function decidir(evidencia: Evidencia[]): Reconocimiento {
  const niveles = unicas(evidencia.map((e) => e.nivel)).sort((a, b) => b - a);
  let candidatas: Set<CodigoComuna> | null = null;
  for (const nivel of niveles) {
    const conjuntos = evidencia.filter((e) => e.nivel === nivel).map((e) => new Set(e.comunas));
    const union = new Set(conjuntos.flatMap((c) => [...c]));
    if (!candidatas) {
      const inter = [...union].filter((c) => conjuntos.every((s) => s.has(c)));
      candidatas = new Set(inter.length ? inter : union);
    } else {
      const previas: Set<CodigoComuna> = candidatas;
      const afinadas = [...previas].filter((c) => union.has(c));
      if (afinadas.length) candidatas = new Set(afinadas);
    }
    if (candidatas.size === 1) break;
  }
  const lista = candidatas ? [...candidatas].sort() : [];
  const comuna = lista.length === 1 ? lista[0] : null;
  const decisiva = [...evidencia]
    .sort((a, b) => b.nivel - a.nivel)
    .find((e) => e.coord && (comuna ? e.comunas.includes(comuna) : true));
  return {
    comuna,
    comunas_posibles: comuna ? [] : lista,
    coord: decisiva?.coord ?? null,
    evidencia,
  };
}

let porDefecto: { perfiles: readonly PerfilZona[]; reconocedor: Reconocedor } | null = null;

/** Reconoce la comuna con un Reconocedor que se arma una vez por lista de perfiles. */
export function reconocerComuna(texto: string, perfiles: readonly PerfilZona[], extra: DatosExtra = {}): Reconocimiento {
  if (!porDefecto || porDefecto.perfiles !== perfiles) porDefecto = { perfiles, reconocedor: new Reconocedor(perfiles) };
  return porDefecto.reconocedor.reconocer(texto, extra);
}
