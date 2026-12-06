// Consultas a D1 (tablas que arma `leystop export-d1`). Todo es de solo lectura.

export const FUENTE = {
  nombre: "Carabineros de Chile",
  url: "https://leystop.carabineros.cl/estadistica/registros",
  nota:
    "Casos policiales registrados por Carabineros en la semana. " +
    "casos_anno_anterior es la misma semana del año anterior.",
} as const;

export interface Semana {
  id: number;
  anno: number;
  numero: number;
  nombre: string;
  fecha_desde: string;
  fecha_hasta: string;
}

export interface Comuna {
  id: number;
  nombre: string;
  provincia: string;
  region_id: number;
  region: string;
}

/** "Maipú " -> "MAIPU". Igual que `normalizar_nombre` del recolector. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Variación porcentual respecto del año anterior, con un decimal. */
export function variacion(actual: number | null, anterior: number | null): number | null {
  if (actual == null || anterior == null || anterior === 0) return null;
  return Math.round(((actual - anterior) / anterior) * 1000) / 10;
}

export class DatoNoEncontrado extends Error {}

/** Fila de `hechos` con punto (ver hechosConPunto). Se define acá para no importar hechos.ts. */
export interface FilaHecho {
  item_id: string;
  comuna: string;
  tipo: string;
  fuentes: string | null;
  fecha: string;
  titulo: string | null;
  url: string | null;
  lat: number;
  lon: number;
  lugar: string | null;
  precision: string | null;
  menciones: number | null;
}

export const FUENTE_HECHOS = {
  nombre: "Publicaciones recolectadas por ingest (prensa, fuentes web y redes sociales)",
  nota:
    "Son publicaciones sin verificar, no delitos confirmados. Ingest junta las que hablan del " +
    "mismo suceso (misma comuna y tipo, días cercanos, títulos parecidos), pero puede equivocarse. " +
    "gravedad_maxima viene vacía (null) hasta que se integre el clasificador; " +
    "cuando exista irá de 1 a 5 y no es la escala del daño esperado. " +
    "No sumar con las cifras de Carabineros. `texto` es el contenido (post o bajada) para entender " +
    "qué pasó. Títulos y textos van sin @usuarios, RUT, teléfonos ni " +
    "patentes, y las publicaciones de redes sociales no llevan enlace. Ubicaciones: lugar " +
    "extraído de la nota y geocodificado con © OpenStreetMap (Nominatim), redondeado a ~100 m.",
} as const;

const COLS_COMUNA = "id, nombre, provincia, region_id, region";

export class Datos {
  constructor(private readonly db: D1Database) {}

  async semanas(): Promise<Semana[]> {
    const { results } = await this.db
      .prepare("SELECT id, anno, numero, nombre, fecha_desde, fecha_hasta FROM semanas ORDER BY id")
      .all<Semana>();
    return results;
  }

  async ultimaSemana(): Promise<Semana> {
    const s = await this.db
      .prepare(
        "SELECT id, anno, numero, nombre, fecha_desde, fecha_hasta FROM semanas ORDER BY id DESC LIMIT 1",
      )
      .first<Semana>();
    if (!s) throw new DatoNoEncontrado("La base no tiene semanas cargadas.");
    return s;
  }

  async semana(id: number): Promise<Semana> {
    const s = await this.db
      .prepare("SELECT id, anno, numero, nombre, fecha_desde, fecha_hasta FROM semanas WHERE id = ?")
      .bind(id)
      .first<Semana>();
    if (!s) {
      throw new DatoNoEncontrado(
        `No hay datos para la semana ${id}. Usa catalogo_datos para ver las semanas disponibles.`,
      );
    }
    return s;
  }

  /** Conteos y ejemplos de la tabla `hechos` (la escribe ingest), sin datos personales. */
  /**
   * Resumen acotado de la tabla `hechos`: la respuesta llega entera al contexto del agente, así
   * que se limita a `limite` grupos y `ejemplos` por grupo (sin filtro eran 240 a 440 KB).
   */
  async hechosRecientes(dias: number, comuna?: string, limite = 15, nEjemplos = 1, tipos?: string[]) {
    const vacio = { grupos_totales: 0, hechos_totales: 0, menciones_totales: 0, por_comuna: [], hechos: [] };
    const existe = await this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hechos'")
      .first();
    if (!existe) return vacio;
    const desde = new Date(Date.now() - dias * 86_400_000).toISOString().slice(0, 10);
    const filtro = [
      comuna ? "AND comuna_busqueda LIKE ?" : "",
      tipos?.length ? `AND tipo IN (${tipos.map(() => "?").join(", ")})` : "",
    ].join(" ");
    const params = [...(comuna ? [`%${normalizar(comuna)}%`] : []), ...(tipos ?? [])];
    const { results } = await this.db
      .prepare(
        `SELECT comuna, tipo, fuente, COUNT(*) AS hechos_distintos,
                SUM(COALESCE(menciones, 1)) AS menciones,
                MAX(gravedad) AS gravedad_maxima, MAX(substr(fecha, 1, 10)) AS ultima_fecha
         FROM hechos WHERE substr(fecha, 1, 10) >= ? ${filtro}
         GROUP BY comuna, tipo, fuente ORDER BY gravedad_maxima DESC, hechos_distintos DESC LIMIT 500`,
      )
      .bind(desde, ...params)
      .all<{
        comuna: string;
        tipo: string;
        fuente: string;
        hechos_distintos: number;
        menciones: number;
        gravedad_maxima: number | null;
        ultima_fecha: string;
      }>();
    // Hasta 3 ejemplos por grupo (lo más reciente). Una base sin las columnas nuevas no los tiene
    // (sin titulo/url) o los trae sin ubicación (sin lat/lon/lugar/precision).
    type Ejemplo = {
      titulo: string;
      texto: string | null;
      url: string | null;
      fecha: string;
      ubicacion?: { lat: number; lon: number; lugar: string | null; precision: string } | null;
    };
    type Fila = Omit<Ejemplo, "ubicacion"> & {
      comuna: string;
      tipo: string;
      fuente: string;
      lat?: number | null;
      lon?: number | null;
      lugar?: string | null;
      precision?: string | null;
    };
    const ejemplos = new Map<string, Ejemplo[]>();
    const consulta = (geo: string) =>
      this.db
        .prepare(
          `SELECT comuna, tipo, fuente, titulo, texto, url, substr(fecha, 1, 16) AS fecha${geo}
           FROM hechos WHERE substr(fecha, 1, 10) >= ? ${filtro} AND titulo IS NOT NULL
           GROUP BY item_id, comuna, tipo ORDER BY fecha DESC LIMIT 600`,
        )
        .bind(desde, ...params)
        .all<Fila>();
    let filas: Fila[] = [];
    try {
      filas = (await consulta(", lat, lon, lugar, precision")).results;
    } catch {
      try {
        filas = (await consulta("")).results;
      } catch {
        // sin columnas titulo/url todavía
      }
    }
    for (const f of filas) {
      const clave = `${f.comuna}|${f.tipo}|${f.fuente}`;
      const lista = ejemplos.get(clave) ?? [];
      if (lista.length < nEjemplos) {
        lista.push({
          titulo: f.titulo,
          texto: f.texto && f.texto.length > 250 ? `${f.texto.slice(0, 249)}…` : f.texto,
          url: f.url,
          fecha: f.fecha,
          ubicacion:
            f.lat != null && f.lon != null
              ? { lat: f.lat, lon: f.lon, lugar: f.lugar ?? null, precision: f.precision ?? "comuna" }
              : null,
        });
      }
      ejemplos.set(clave, lista);
    }
    const porComuna = new Map<string, { hechos: number; menciones: number }>();
    for (const r of results) {
      const t = porComuna.get(r.comuna) ?? { hechos: 0, menciones: 0 };
      t.hechos += r.hechos_distintos;
      t.menciones += r.menciones;
      porComuna.set(r.comuna, t);
    }
    const totales = [...porComuna.values()];
    return {
      grupos_totales: results.length,
      hechos_totales: totales.reduce((a, t) => a + t.hechos, 0),
      menciones_totales: totales.reduce((a, t) => a + t.menciones, 0),
      por_comuna: [...porComuna.entries()]
        .sort((a, b) => b[1].hechos - a[1].hechos)
        .slice(0, 15)
        .map(([nombre, t]) => ({ comuna: nombre, hechos: t.hechos, menciones: t.menciones })),
      hechos: results
        .slice(0, limite)
        .map((r) => ({ ...r, ejemplos: ejemplos.get(`${r.comuna}|${r.tipo}|${r.fuente}`) ?? [] })),
    };
  }

  /**
   * Hechos con punto de los últimos `dias`, uno por suceso (item_id), del más reciente al más
   * antiguo. `comunas` son nombres ("Ñuñoa"); `precisos` deja fuera los que solo tienen el centro
   * de la comuna. `excluir`: tipos que no son delitos. Una base sin la tabla o sin las columnas de
   * ubicación devuelve [].
   */
  async hechosConPunto(opciones: {
    dias: number;
    comunas?: string[];
    tipos?: string[];
    excluir?: string[];
    precisos?: boolean;
    limite?: number;
  }): Promise<FilaHecho[]> {
    const { dias, comunas, tipos, excluir, precisos, limite = 300 } = opciones;
    const desde = new Date(Date.now() - dias * 86_400_000).toISOString().slice(0, 10);
    const marcas = (n: number) => Array.from({ length: n }, () => "?").join(", ");
    const donde = [
      "substr(fecha, 1, 10) >= ?",
      "lat IS NOT NULL AND lon IS NOT NULL",
      comunas?.length ? `comuna_busqueda IN (${marcas(comunas.length)})` : "",
      tipos?.length ? `tipo IN (${marcas(tipos.length)})` : "",
      excluir?.length ? `tipo NOT IN (${marcas(excluir.length)})` : "",
      precisos ? "COALESCE(precision, 'comuna') != 'comuna'" : "",
    ].filter(Boolean);
    try {
      const { results } = await this.db
        .prepare(
          `SELECT item_id, comuna, tipo, fuentes, fecha, titulo, url, lat, lon, lugar, precision, menciones
           FROM hechos WHERE ${donde.join(" AND ")} ORDER BY fecha DESC LIMIT ?`,
        )
        .bind(desde, ...(comunas ?? []).map(normalizar), ...(tipos ?? []), ...(excluir ?? []), limite * 2)
        .all<FilaHecho>();
      // Un suceso puede estar en varias comunas o tipos: se deja la primera fila (la más reciente).
      const vistos = new Set<string>();
      return results.filter((f) => !vistos.has(f.item_id) && vistos.add(f.item_id)).slice(0, limite);
    } catch (error) {
      console.error("hechos con punto:", error); // sin tabla o sin columnas de ubicación
      return [];
    }
  }

  async delitos(): Promise<string[]> {
    const { results } = await this.db
      .prepare("SELECT DISTINCT delito FROM delitos_semana ORDER BY delito")
      .all<{ delito: string }>();
    return results.map((r) => r.delito);
  }

  async regiones(): Promise<{ id: number; nombre: string; comunas: number; con_datos: number }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT c.region_id AS id, c.region AS nombre, COUNT(*) AS comunas,
                SUM(EXISTS (SELECT 1 FROM casos_semana cs WHERE cs.comuna_id = c.id)) AS con_datos
         FROM comunas c GROUP BY c.region_id, c.region ORDER BY c.region_id`,
      )
      .all<{ id: number; nombre: string; comunas: number; con_datos: number }>();
    return results;
  }

  async buscarComunas(texto?: string, regionId?: number, limite = 50): Promise<Comuna[]> {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    if (texto) {
      condiciones.push("nombre_busqueda LIKE ?");
      valores.push(`%${normalizar(texto)}%`);
    }
    if (regionId != null) {
      condiciones.push("region_id = ?");
      valores.push(regionId);
    }
    const where = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";
    const { results } = await this.db
      .prepare(`SELECT ${COLS_COMUNA} FROM comunas ${where} ORDER BY nombre LIMIT ?`)
      .bind(...valores, limite)
      .all<Comuna>();
    return results;
  }

  /** Acepta id ("13119") o nombre ("maipu"). Exacto primero; si no, un único parcial. */
  async resolverComuna(entrada: string): Promise<Comuna> {
    const limpio = entrada.trim();
    if (/^\d+$/.test(limpio)) {
      const c = await this.db
        .prepare(`SELECT ${COLS_COMUNA} FROM comunas WHERE id = ?`)
        .bind(Number(limpio))
        .first<Comuna>();
      if (c) return c;
    }
    const clave = normalizar(limpio);
    const exacta = await this.db
      .prepare(`SELECT ${COLS_COMUNA} FROM comunas WHERE nombre_busqueda = ?`)
      .bind(clave)
      .first<Comuna>();
    if (exacta) return exacta;
    const parecidas = await this.buscarComunas(limpio, undefined, 6);
    if (parecidas.length === 1) return parecidas[0];
    const sugerencias = parecidas.map((c) => `${c.nombre} (${c.id})`).join(", ");
    throw new DatoNoEncontrado(
      parecidas.length
        ? `"${entrada}" coincide con varias comunas: ${sugerencias}. Indica cuál.`
        : `No encontré la comuna "${entrada}". Usa buscar_comunas para ver los nombres.`,
    );
  }

  /** Acepta el nombre exacto o una parte ("sorpresa" -> "ROBOS POR SORPRESA"). */
  async resolverDelito(entrada: string): Promise<string> {
    const delitos = await this.delitos();
    const clave = normalizar(entrada);
    const exacto = delitos.find((d) => normalizar(d) === clave);
    if (exacto) return exacto;
    const parciales = delitos.filter((d) => normalizar(d).includes(clave));
    if (parciales.length === 1) return parciales[0];
    throw new DatoNoEncontrado(
      parciales.length
        ? `"${entrada}" coincide con varios delitos: ${parciales.join("; ")}. Indica cuál.`
        : `No encontré el delito "${entrada}". Categorías: ${delitos.join("; ")}.`,
    );
  }

  /** Serie semanal de una comuna: total o un delito. Semanas en orden ascendente. */
  async serie(
    comunaId: number,
    opciones: { delito?: string; desde?: number; hasta?: number; ultimas?: number },
  ): Promise<{ semana_id: number; semana: string; fecha_desde: string; casos: number | null; casos_anno_anterior: number | null }[]> {
    const tabla = opciones.delito ? "delitos_semana" : "casos_semana";
    const condiciones = ["t.comuna_id = ?"];
    const valores: unknown[] = [comunaId];
    if (opciones.delito) {
      condiciones.push("t.delito = ?");
      valores.push(opciones.delito);
    }
    if (opciones.desde != null) {
      condiciones.push("t.semana_id >= ?");
      valores.push(opciones.desde);
    }
    if (opciones.hasta != null) {
      condiciones.push("t.semana_id <= ?");
      valores.push(opciones.hasta);
    }
    const limite = opciones.ultimas ?? 260;
    const { results } = await this.db
      .prepare(
        `SELECT * FROM (
           SELECT t.semana_id, s.nombre AS semana, s.fecha_desde, t.casos, t.casos_anno_anterior
           FROM ${tabla} t JOIN semanas s ON s.id = t.semana_id
           WHERE ${condiciones.join(" AND ")}
           ORDER BY t.semana_id DESC LIMIT ?
         ) ORDER BY semana_id`,
      )
      .bind(...valores, limite)
      .all<{ semana_id: number; semana: string; fecha_desde: string; casos: number | null; casos_anno_anterior: number | null }>();
    return results;
  }

  async ranking(opciones: {
    semanaId: number;
    delito?: string;
    regionId?: number;
    limite: number;
    orden: "casos" | "variacion";
  }): Promise<{ comuna_id: number; comuna: string; region: string; casos: number; casos_anno_anterior: number | null }[]> {
    const tabla = opciones.delito ? "delitos_semana" : "casos_semana";
    const condiciones = ["t.semana_id = ?"];
    const valores: unknown[] = [opciones.semanaId];
    if (opciones.delito) {
      condiciones.push("t.delito = ?");
      valores.push(opciones.delito);
    }
    if (opciones.regionId != null) {
      condiciones.push("c.region_id = ?");
      valores.push(opciones.regionId);
    }
    // Para ordenar por variación se exige una base mínima, si no 1 -> 3 casos lidera con +200 %.
    const orden =
      opciones.orden === "variacion"
        ? "AND t.casos_anno_anterior >= 5 ORDER BY (t.casos - t.casos_anno_anterior) * 1.0 / t.casos_anno_anterior DESC"
        : "ORDER BY t.casos DESC";
    const { results } = await this.db
      .prepare(
        `SELECT t.comuna_id, c.nombre AS comuna, c.region, t.casos, t.casos_anno_anterior
         FROM ${tabla} t JOIN comunas c ON c.id = t.comuna_id
         WHERE ${condiciones.join(" AND ")} ${orden} LIMIT ?`,
      )
      .bind(...valores, opciones.limite)
      .all<{ comuna_id: number; comuna: string; region: string; casos: number; casos_anno_anterior: number | null }>();
    return results;
  }

  /** Casos por delito y semana de una comuna, en orden ascendente. */
  async desglosePorSemana(
    comunaId: number,
    desde?: number,
    hasta?: number,
  ): Promise<{ semana_id: number; delito: string; casos: number }[]> {
    const condiciones = ["comuna_id = ?"];
    const valores: unknown[] = [comunaId];
    if (desde != null) {
      condiciones.push("semana_id >= ?");
      valores.push(desde);
    }
    if (hasta != null) {
      condiciones.push("semana_id <= ?");
      valores.push(hasta);
    }
    const { results } = await this.db
      .prepare(
        `SELECT semana_id, delito, casos FROM delitos_semana
         WHERE ${condiciones.join(" AND ")} ORDER BY semana_id, delito`,
      )
      .bind(...valores)
      .all<{ semana_id: number; delito: string; casos: number | null }>();
    return results.map((r) => ({ semana_id: r.semana_id, delito: r.delito, casos: r.casos ?? 0 }));
  }

  /**
   * Casos de cada comuna de una región sumados en un rango de semanas, con la misma ventana del
   * año anterior. Sumar semanas es válido: cada fila es una semana distinta (lunes a domingo).
   */
  async ventanaRegion(opciones: {
    regionId: number;
    desde: number;
    hasta: number;
    delito?: string;
  }): Promise<{ comuna_id: number; comuna: string; semanas: number; casos: number; casos_anno_anterior: number | null }[]> {
    const tabla = opciones.delito ? "delitos_semana" : "casos_semana";
    const filtroDelito = opciones.delito ? "AND t.delito = ?" : "";
    const valores: unknown[] = [opciones.desde, opciones.hasta];
    if (opciones.delito) valores.push(opciones.delito);
    valores.push(opciones.regionId);
    // LEFT JOIN: una comuna sin filas en la ventana aparece con 0 semanas (sin datos).
    const { results } = await this.db
      .prepare(
        `SELECT c.id AS comuna_id, c.nombre AS comuna,
                COUNT(t.semana_id) AS semanas,
                COALESCE(SUM(t.casos), 0) AS casos,
                SUM(t.casos_anno_anterior) AS casos_anno_anterior
         FROM comunas c
         LEFT JOIN ${tabla} t
           ON t.comuna_id = c.id AND t.semana_id BETWEEN ? AND ? ${filtroDelito}
         WHERE c.region_id = ?
         GROUP BY c.id, c.nombre ORDER BY c.nombre`,
      )
      .bind(...valores)
      .all<{ comuna_id: number; comuna: string; semanas: number; casos: number; casos_anno_anterior: number | null }>();
    return results;
  }

  /** Las últimas `n` semanas cargadas, en orden ascendente. */
  async ultimasSemanas(n: number): Promise<Semana[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM (SELECT id, anno, numero, nombre, fecha_desde, fecha_hasta FROM semanas
         ORDER BY id DESC LIMIT ?) ORDER BY id`,
      )
      .bind(n)
      .all<Semana>();
    if (!results.length) throw new DatoNoEncontrado("La base no tiene semanas cargadas.");
    return results;
  }

  async desglose(
    comunaId: number,
    semanaId: number,
  ): Promise<{ delito: string; casos: number; casos_anno_anterior: number | null }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT delito, casos, casos_anno_anterior FROM delitos_semana
         WHERE comuna_id = ? AND semana_id = ? ORDER BY casos DESC, delito`,
      )
      .bind(comunaId, semanaId)
      .all<{ delito: string; casos: number; casos_anno_anterior: number | null }>();
    return results;
  }
}
