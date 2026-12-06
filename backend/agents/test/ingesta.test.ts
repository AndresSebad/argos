// Pruebas de la ingesta: consultas por ronda, páginas, claves, Jev con reglas, Señal, D1 y la
// ronda completa con puertos falsos. Dueño: ingesta. Todo sin red.

import { describe, expect, it } from "vitest";
import type { RespuestaBusquedaSocial, SalidaFuente, SolicitudBusquedaSocial } from "../src/clientes/hackapi";
import { limpiarSalida } from "../src/clientes/hackapi";
import { CONFIG, COMUNAS_ETAPA } from "../src/config";
import { senalSchema, type ClasificacionJev, type Senal } from "../src/contrato";
import { planCron, rondaDeCron } from "../src/cron";
import { clasificarItem, esHechoDelictual, interpretarClasificacion, reglasJev } from "../src/ingesta/clasificar";
import { claveItem, urlCanonica } from "../src/ingesta/claves";
import { consultaDirigida, consultasDeRonda, unirConOr, LARGO_MAXIMO_QUERY } from "../src/ingesta/consultas";
import { clavesVistas, filaSenal, guardar, type BaseD1, type FilaVista } from "../src/ingesta/d1";
import { hastaSiguiente, pedirOtraPagina } from "../src/ingesta/paginas";
import { encolar } from "../src/ingesta/puertos";
import { correrRonda, origenGeneral, pasoDirecto, type Puertos } from "../src/ingesta/ronda";
import { armarSenal, confianzaInicial, limpiarExtracto } from "../src/ingesta/senal";
import { Reconocedor } from "../src/perfiles/reconocer";
import { aliasLugar, aliasVia, claveVia } from "../src/perfiles/normalizar";
import type { PerfilZona } from "../src/perfiles/tipos";

const T = "2026-12-06T00:10:00.000Z";
const replay = { MODO: "replay" as const };

// ─── Datos de prueba ─────────────────────────────────────────────────────────

const PERFIL_LC: PerfilZona = {
  version: 1,
  codigo: "13114",
  nombre: "Las Condes",
  generado_en: T,
  fuentes: ["prueba"],
  bbox: [-70.6, -33.45, -70.45, -33.36],
  poligonos: [[[[-70.6, -33.45], [-70.45, -33.45], [-70.45, -33.36], [-70.6, -33.36], [-70.6, -33.45]]]],
  hitos: [
    {
      clave: claveVia("Avenida Presidente Kennedy"),
      nombre: "Avenida Presidente Kennedy",
      tipo: "via",
      alias: aliasVia("Avenida Presidente Kennedy", new Set()),
      coord: [-70.57, -33.4],
      tramo: null,
    },
    {
      clave: claveVia("Avenida Padre Hurtado Norte"),
      nombre: "Avenida Padre Hurtado Norte",
      tipo: "via",
      alias: aliasVia("Avenida Padre Hurtado Norte", new Set()),
      coord: [-70.55, -33.39],
      tramo: null,
    },
    { clave: "mall parque arauco", nombre: "Mall Parque Arauco", tipo: "mall", alias: aliasLugar("Mall Parque Arauco", "mall"), coord: [-70.578, -33.402], tramo: null },
    { clave: "escuela militar", nombre: "Escuela Militar", tipo: "metro", alias: aliasLugar("Escuela Militar", "metro"), coord: [-70.575, -33.413], tramo: null },
  ],
  cruces: [{ a: "padre hurtado", b: "presidente kennedy", coord: [-70.552, -33.392] }],
  cuentas: [
    { usuario: "muni_lascondes", tipo: "municipio", estado: "verificada", evidencia: "sitio oficial" },
    { usuario: "SeguridadLC", tipo: "seguridad", estado: "por_verificar", evidencia: "candidata" },
  ],
};
const PERFILES = [PERFIL_LC];

function post(id: string, texto: string, minutos = 5, extra: Partial<SalidaFuente> = {}): SalidaFuente {
  return {
    source: "x",
    title: texto.slice(0, 80),
    content: texto,
    retrieved_at: T,
    external_id: id,
    url: `https://x.com/vecino_demo/status/${id}?s=20`,
    category: "post",
    occurred_at: null,
    published_at: new Date(Date.parse(T) - minutos * 60_000).toISOString(),
    commune: null,
    address: null,
    latitude: null,
    longitude: null,
    plates: [],
    media_urls: [],
    metadata: {},
    ...extra,
  };
}

const CLASIF_DELITO: ClasificacionJev = {
  es_delito: 0.9,
  tipo: "robo_vehiculo",
  tipo_p: 0.8,
  gravedad: 4,
  gravedad_p: 0.6,
  arma_p: 0.8,
  origen: "fallback",
};

/** D1 en memoria: solo lo que usa src/ingesta/d1.ts. */
function d1Falsa() {
  const vistas = new Map<string, unknown[]>();
  const senales = new Map<string, unknown[]>();
  const db = {
    prepare(sql: string) {
      return {
        bind(...valores: unknown[]) {
          return {
            sql,
            valores,
            async all<T>() {
              const results = valores.filter((v) => vistas.has(String(v))).map((v) => ({ clave: String(v) }));
              return { results: results as T[] };
            },
          };
        },
      };
    },
    async batch(sentencias: { sql: string; valores: unknown[] }[]) {
      for (const s of sentencias) {
        const tabla = s.sql.includes("INTO senales") ? senales : vistas;
        if (!tabla.has(String(s.valores[0]))) tabla.set(String(s.valores[0]), s.valores);
      }
      return [];
    },
  };
  return { db: db as unknown as BaseD1, vistas, senales };
}

function puertosFalsos(respuestas: Record<string, SalidaFuente[][]>, d1 = d1Falsa()) {
  const llamadas: SolicitudBusquedaSocial[] = [];
  const encoladas: Senal[] = [];
  const paginas = new Map<string, number>();
  const puertos: Puertos = {
    async buscarX(solicitud) {
      llamadas.push(solicitud);
      const clave = solicitud.query ?? `@${solicitud.username}`;
      const n = paginas.get(clave) ?? 0;
      paginas.set(clave, n + 1);
      const results = respuestas[clave]?.[n] ?? [];
      return { valor: { results, sources: [] } satisfies RespuestaBusquedaSocial, origen: "cache" };
    },
    async buscarFuente(fuente) {
      return { valor: respuestas[fuente]?.[0] ?? [], origen: "fallback" };
    },
    vistas: (claves) => clavesVistas(d1.db, claves),
    clasificar: (item, t) => clasificarItem(replay, item, t),
    guardar: (senales, vistas, t) => guardar(d1.db, senales, vistas, "ciudad", t),
    async encolar(senales) {
      encoladas.push(...senales);
    },
  };
  return { puertos, llamadas, encoladas, d1 };
}

// ─── Consultas ───────────────────────────────────────────────────────────────

describe("consultas de cada ronda", () => {
  it("ciudad: términos con OR sin lugar, solo X, más Fiscalía y Transporte", () => {
    const [x, ...fuentes] = consultasDeRonda({ ronda: "ciudad" }, PERFILES, T);
    expect(x.tipo).toBe("x");
    if (x.tipo !== "x") return;
    expect(x.solicitud.query).toBe(unirConOr(CONFIG.terminos_ciudad));
    expect(x.solicitud.query).toContain('portonazo OR encerrona');
    expect(x.solicitud.query).toContain('"robo con violencia"');
    expect(x.solicitud.commune).toBeUndefined();
    expect(x.solicitud.sources).toEqual(["x"]);
    expect(fuentes.map((f) => (f.tipo === "fuente" ? f.fuente : null))).toEqual(["fiscalia", "transporte"]);
  });

  it("local: solo cuentas verificadas de las comunas de la etapa", () => {
    const consultas = consultasDeRonda({ ronda: "local" }, PERFILES, T);
    expect(consultas).toHaveLength(1);
    const [c] = consultas;
    expect(c).toMatchObject({ tipo: "x", comuna: "13114", oficial: true, solicitud: { username: "muni_lascondes", sources: ["x"] } });
    // Sin perfil no hay cuentas: las demás comunas de la etapa no consultan nada.
    expect(COMUNAS_ETAPA.length).toBeGreaterThan(1);
  });

  it("dirigida: texto con los hitos de la comuna unidos con OR, desde la hora del incidente", () => {
    const [c] = consultasDeRonda(
      { ronda: "dirigida", dirigida: { incidente_id: "inc_1", especialista: "especialista:huida", texto: "auto gris", comuna: "13114", desde: T } },
      PERFILES,
      T,
    );
    if (c.tipo !== "x") throw new Error("se esperaba X");
    expect(c.solicitud.query?.startsWith("auto gris (")).toBe(true);
    expect(c.solicitud.query).toContain('"parque arauco"');
    expect(c.solicitud.query).toContain(" OR ");
    expect(c.solicitud.since).toBe(T);
    expect(c.id).toBe("dirigida-especialista-huida");
  });

  it("la consulta nunca pasa el largo de hack-api", () => {
    const muchos = Array.from({ length: 80 }, (_, i) => `termino largo ${i}`);
    expect(unirConOr(muchos).length).toBeLessThanOrEqual(LARGO_MAXIMO_QUERY);
    expect(consultaDirigida("auto gris", PERFIL_LC, 30).length).toBeLessThanOrEqual(30);
  });
});

describe("páginas a pedido (D15)", () => {
  it("pide otra solo si vino llena de posts nuevos, hasta el máximo", () => {
    const n = CONFIG.ingesta.por_pagina;
    expect(pedirOtraPagina(1, n, n)).toBe(true);
    expect(pedirOtraPagina(1, n, n - 1)).toBe(false);
    expect(pedirOtraPagina(1, n - 1, n - 1)).toBe(false);
    expect(pedirOtraPagina(CONFIG.ingesta.paginas_max, n, n)).toBe(false);
  });

  it("la página siguiente parte un segundo antes del post más antiguo", () => {
    expect(hastaSiguiente([{ published_at: "2026-12-06T00:05:00Z" }, { published_at: "2026-12-06T00:01:00Z" }])).toBe("2026-12-06T00:00:59.000Z");
    expect(hastaSiguiente([{ published_at: null }])).toBeNull();
  });
});

describe("claves de lo ya visto", () => {
  it("un post de X queda sin usuario y sin parámetros", async () => {
    expect(urlCanonica("https://twitter.com/alguien/status/123?s=20")).toBe("https://x.com/i/status/123");
    expect(urlCanonica("https://www.fiscaliadechile.cl/noticia/abc?utm=1#x")).toBe("https://fiscaliadechile.cl/noticia/abc");
    expect(await claveItem(post("9", "hola"))).toBe("https://x.com/i/status/9");
    expect(await claveItem({ ...post("9", "hola"), url: null })).toBe("x:9");
    expect(await claveItem({ ...post("9", "hola"), url: null, external_id: null })).toMatch(/^x:h:[0-9a-f]{32}$/);
  });
});

// ─── Jev ─────────────────────────────────────────────────────────────────────

describe("Jev (reglas de respaldo en replay)", () => {
  it("un portonazo con pistola es un hecho delictual de robo de vehículo, con arma", async () => {
    const c = await clasificarItem(replay, post("1", "Portonazo en Kennedy, uno andaba con pistola"), T);
    expect(c).toMatchObject({ tipo: "robo_vehiculo", origen: "fallback" });
    expect(esHechoDelictual(c)).toBe(true);
    expect(c.arma_p).toBeGreaterThan(0.5);
    expect(c.gravedad).toBe(4);
  });

  it("una estadística no pasa el filtro", async () => {
    const c = await clasificarItem(replay, post("2", "Cifras de seguridad del trimestre: bajan los portonazos"), T);
    expect(esHechoDelictual(c)).toBe(false);
  });

  it("interpreta la respuesta de Jev con las cuatro preguntas", () => {
    const c = interpretarClasificacion(
      {
        answers: {
          delito: { noul: 0.93 },
          tipo: { choice: "disparos", probabilities: { disparos: 0.88 } },
          gravedad: { score: "5: riesgo vital, homicidio o evento masivo" },
          arma: { noul: 0.97 },
        },
      },
      "red",
    );
    expect(c).toMatchObject({ es_delito: 0.93, tipo: "disparos", tipo_p: 0.88, gravedad: 5, arma_p: 0.97, origen: "red" });
  });

  it("las reglas tienen el mismo formato que Jev", () => {
    const r = reglasJev({ title: "", content: "secuestro en la plaza" });
    expect(Object.keys(r.answers).sort()).toEqual(["arma", "delito", "gravedad", "tipo"]);
  });
});

// ─── Señal ───────────────────────────────────────────────────────────────────

describe("Señal", () => {
  it("el extracto no lleva RUT, teléfonos, correos ni usuarios de privados", () => {
    const texto = "Me robaron, soy 12.345.678-9, llamen al +56 9 1234 5678 o a juan@correo.cl. @vecino_x @Muni_LasCondes";
    const limpio = limpiarExtracto(texto, new Set(["muni_lascondes"]));
    expect(limpio).not.toMatch(/12\.345|1234 5678|juan@|vecino_x/);
    expect(limpio).toContain("@usuario");
    expect(limpio).toContain("@Muni_LasCondes");
  });

  it("la confianza combina la fuente y la P de Jev", () => {
    expect(confianzaInicial("fiscalia", false, 0.9)).toBe(0.9);
    expect(confianzaInicial("x", true, 0.9)).toBeGreaterThan(confianzaInicial("x", false, 0.9));
  });

  it("arma una Señal válida del contrato, con ID determinista", async () => {
    const r = new Reconocedor(PERFILES);
    const item = post("77", "Portonazo en Kennedy con Padre Hurtado");
    const datos = {
      item,
      clave: await claveItem(item),
      clasificacion: CLASIF_DELITO,
      reconocimiento: r.reconocer(item.content),
      t: T,
      oficial: false,
    };
    const a = await armarSenal(datos);
    const b = await armarSenal(datos);
    expect(senalSchema.parse(a)).toEqual(a);
    expect(a.id).toBe(b.id);
    expect(a).toMatchObject({
      puerta: "monitoreo",
      fuente: "x",
      url: "https://x.com/i/status/77",
      comuna: "13114",
      comunas_posibles: [],
      lat: -33.392,
      lon: -70.552,
      ocurrio_en: null,
      recibida_en: T,
      fuente_raiz: a.id,
      simulada: false,
    });
  });
});

// ─── D1 y Queue ──────────────────────────────────────────────────────────────

describe("D1 y Queue", () => {
  it("guarda señales y vistas sin duplicar, y lee lo visto", async () => {
    const { db, vistas, senales } = d1Falsa();
    const s = await armarSenal({
      item: post("5", "encerrona"),
      clave: "https://x.com/i/status/5",
      clasificacion: CLASIF_DELITO,
      reconocimiento: { comuna: null, comunas_posibles: ["13114", "13132"], coord: null, evidencia: [] },
      t: T,
      oficial: false,
    });
    const filas: FilaVista[] = [
      { clave: "https://x.com/i/status/5", fuente: "x", senal_id: s.id },
      { clave: "https://x.com/i/status/6", fuente: "x", senal_id: null },
    ];
    await guardar(db, [s], filas, "ciudad", T);
    await guardar(db, [s], filas, "ciudad", T);
    expect(senales.size).toBe(1);
    expect(vistas.size).toBe(2);
    expect(await clavesVistas(db, ["https://x.com/i/status/6", "otra"])).toEqual(["https://x.com/i/status/6"]);
    const fila = filaSenal(s, "ciudad", T);
    expect(fila).toHaveLength(19);
    expect(JSON.parse(String(fila[5]))).toEqual(["13114", "13132"]);
  });

  it("encola en lotes con origen ingesta", async () => {
    const enviados: unknown[][] = [];
    const s = await armarSenal({
      item: post("8", "balazos"),
      clave: "k",
      clasificacion: CLASIF_DELITO,
      reconocimiento: { comuna: "13114", comunas_posibles: [], coord: null, evidencia: [] },
      t: T,
      oficial: false,
    });
    await encolar(
      {
        sendBatch: async (m) => {
          enviados.push([...m]);
          return {} as QueueSendBatchResponse;
        },
      },
      Array.from({ length: 30 }, () => s),
    );
    expect(enviados.map((l) => l.length)).toEqual([25, 5]);
    expect(enviados[0][0]).toEqual({ body: { senal: s, origen: "ingesta" } });
  });
});

// ─── Ronda completa ──────────────────────────────────────────────────────────

describe("ronda completa", () => {
  const QUERY = unirConOr(CONFIG.terminos_ciudad);

  it("ciudad: descarta lo visto, filtra con Jev, reconoce la comuna, guarda y encola", async () => {
    const f = puertosFalsos({
      [QUERY]: [
        [
          post("1", "Portonazo en Kennedy con Padre Hurtado, andaban armados"),
          post("2", "Balazos en Parque Arauco recién"),
          post("3", "Cifras de seguridad: campaña contra los portonazos"),
          post("1", "Portonazo en Kennedy con Padre Hurtado, andaban armados"),
        ],
      ],
      fiscalia: [[{ ...post("f1", "Asalto con arma en la comuna de Santiago"), source: "fiscalia", url: "https://www.fiscaliadechile.cl/n/1" }]],
    });
    const pasos: string[] = [];
    const r = await correrRonda(
      { ronda: "ciudad" },
      { t: T, perfiles: PERFILES, reconocedor: new Reconocedor(PERFILES) },
      f.puertos,
      (nombre, fn) => {
        pasos.push(nombre);
        return fn();
      },
    );
    expect(r).toMatchObject({ ronda: "ciudad", llamadas: 3, items: 5, nuevos: 4, origen: "cache" });
    expect(r.senales).toHaveLength(3);
    expect(f.encoladas.map((s) => s.comuna)).toEqual(["13114", "13114", "13101"]);
    expect(f.encoladas.every((s) => s.puerta === "monitoreo")).toBe(true);
    // La estadística quedó vista (no vuelve a Jev) pero sin Señal.
    expect(f.d1.vistas.size).toBe(4);
    expect(f.d1.senales.size).toBe(3);
    expect(pasos).toEqual(["buscar:ciudad-x:p1", "buscar:ciudad-fiscalia:p1", "buscar:ciudad-transporte:p1", "jev:1", "guardar", "encolar"]);

    // La ronda siguiente no repite nada.
    const otra = puertosFalsos({ [QUERY]: [[post("1", "Portonazo en Kennedy con Padre Hurtado")]] }, f.d1);
    const r2 = await correrRonda({ ronda: "ciudad" }, { t: T, perfiles: PERFILES, reconocedor: new Reconocedor(PERFILES) }, otra.puertos, pasoDirecto);
    expect(r2).toMatchObject({ nuevos: 0, senales: [] });
    expect(otra.encoladas).toHaveLength(0);
  });

  it("pide la página 2 solo si la 1 vino llena de posts nuevos, con until", async () => {
    const n = CONFIG.ingesta.por_pagina;
    const pagina1 = Array.from({ length: n }, (_, i) => post(`a${i}`, `encerrona número ${i}`, i + 1));
    const pagina2 = [post("b1", "otra encerrona", 60)];
    const f = puertosFalsos({ [QUERY]: [pagina1, pagina2] });
    const r = await correrRonda({ ronda: "ciudad" }, { t: T, perfiles: PERFILES, reconocedor: new Reconocedor(PERFILES) }, f.puertos, pasoDirecto);
    const llamadasX = f.llamadas.filter((s) => s.query === QUERY);
    expect(llamadasX).toHaveLength(2);
    expect(llamadasX[1].until).toBe(hastaSiguiente(pagina1));
    expect(r.items).toBe(n + 1);
  });

  it("local: una cuenta oficial decide la comuna si el texto no la nombra", async () => {
    const f = puertosFalsos({ "@muni_lascondes": [[post("m1", "Detenidos tras robo con violencia esta tarde")]] });
    const r = await correrRonda({ ronda: "local" }, { t: T, perfiles: PERFILES, reconocedor: new Reconocedor(PERFILES) }, f.puertos, pasoDirecto);
    expect(r.senales).toHaveLength(1);
    expect(f.encoladas[0]).toMatchObject({ comuna: "13114", comunas_posibles: [] });
  });

  it("origen general de la ronda", () => {
    expect(origenGeneral(["fallback", "cache"])).toBe("cache");
    expect(origenGeneral(["fallback", "red"])).toBe("red");
    expect(origenGeneral([])).toBe("fallback");
  });
});

// ─── Cron ────────────────────────────────────────────────────────────────────

describe("cron", () => {
  it("cada cron tiene su ronda", () => {
    expect(rondaDeCron("*/5 * * * *")).toBe("ciudad");
    expect(rondaDeCron("0 * * * *")).toBe("local");
    expect(rondaDeCron("* * * * *")).toBeNull();
  });

  it("en replay no crea nada; en vivo crea la ronda con ID por minuto", () => {
    const momento = Date.parse("2026-12-06T13:00:00Z");
    expect(planCron("*/5 * * * *", momento, "replay")).toMatchObject({ crear: false });
    expect(planCron("0 * * * *", momento, "vivo")).toEqual({
      crear: true,
      id: "ronda-local-202612061300",
      params: { ronda: "local", t: "2026-12-06T13:00:00.000Z" },
    });
  });
});

describe("limpieza de hack-api antes de la caché", () => {
  it("quita el autor de la URL, del título y de metadata (salida real de x.py)", () => {
    const item = {
      source: "x",
      title: "Post de X de @juanperez123",
      content: "Portonazo en Kennedy",
      retrieved_at: "2026-12-06T21:00:00Z",
      external_id: "1867000000000000000",
      url: "https://x.com/juanperez123/status/1867000000000000000",
      category: "post",
      occurred_at: null,
      published_at: null,
      commune: null,
      address: null,
      latitude: null,
      longitude: null,
      plates: [],
      media_urls: [],
      author: "juanperez123",
      metadata: { author_name: "Juan Pérez", likes: 3, reposts: 1, replies: 0, views: 40, conversation_id: "1867", served_by: "treg" },
    } as SalidaFuente & { author: string };
    const limpio = limpiarSalida(item);
    expect(JSON.stringify(limpio)).not.toMatch(/juanperez|Juan Pérez/);
    expect(limpio.url).toBe("https://x.com/i/status/1867000000000000000");
    expect(limpio.title).toBe("Post de X");
    expect(limpio.metadata).toEqual({ likes: 3, reposts: 1, replies: 0, views: 40, conversation_id: "1867", served_by: "treg" });
  });
});
