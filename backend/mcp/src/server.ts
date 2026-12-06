import { McpServer } from "@modelcontextprotocol/server";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
// Lo genera `bun run build:ui` (vite + singlefile).
import mapaHtml from "../dist-ui/mapa.html";
import incidentesHtml from "../dist-ui/incidentes.html";
import {
  DatoNoEncontrado,
  Datos,
  FUENTE,
  FUENTE_HECHOS,
  type Semana,
  variacion,
} from "./datos";
import { dañoEsperado, planDespliegue } from "./prevencion";
import {
  asignarRecursos,
  asignarSector,
  unidadesPorTurno,
  TIPOS_RECURSO,
  type TipoRecurso,
  type Fuerza,
} from "./recursos";
import { FUENTE_SIMULADA, incidentesSimulados } from "./simulado";
import { FUENTE_LUGAR, type Lugar, LugarNoEncontrado, ubicarLugar } from "./lugares";

export interface Env {
  DB: D1Database;
  /** Token público de Mapbox (pk.*) para el mapa. Restringirlo por URL en la cuenta de Mapbox. */
  MAPBOX_TOKEN?: string;
}

export const MAPA_URI = "ui://leystop/mapa.html";
export const INCIDENTES_URI = "ui://leystop/incidentes.html";

/** "Cerca" de un lugar pedido, para la lista y el círculo del mapa en vivo. */
const RADIO_CERCA_M = 500;

/** Hoy el mapa solo trae límites comunales de la RM (ui/geo/comunas.json). */
const REGION_MAPA = 13;
/** Umbral por defecto del semáforo, en %. Provisorio: ajustable con `umbral_pct`. */
const UMBRAL_PCT = 10;
/** Bajo esta cantidad de casos el año anterior la variación es ruido (1 → 3 = +200 %). */
const BASE_MINIMA = 10;

/** Orígenes que necesita Mapbox GL dentro del iframe del host. */
const MAPBOX_CSP = {
  connectDomains: ["https://api.mapbox.com", "https://events.mapbox.com", "https://*.tiles.mapbox.com"],
  resourceDomains: ["https://api.mapbox.com", "https://*.tiles.mapbox.com"],
};

type Estado = "rojo" | "amarillo" | "verde" | "sin_datos";

function estadoSemaforo(
  fila: { semanas: number; casos_anno_anterior: number | null },
  variacionPct: number | null,
  umbral: number,
): Estado {
  if (!fila.semanas || variacionPct == null || (fila.casos_anno_anterior ?? 0) < BASE_MINIMA) {
    return "sin_datos";
  }
  if (variacionPct > umbral) return "rojo";
  if (variacionPct < -umbral) return "verde";
  return "amarillo";
}

const INSTRUCCIONES = `Datos semanales de seguridad por comuna de Chile, de Ley STOP (Carabineros).
- Cada valor es la cantidad de casos policiales registrados en una semana (lunes a domingo),
  en total o por una de 21 categorías de delito, con la misma semana del año anterior.
- Cita siempre la fuente y la semana ("Ley STOP, semana 48/2026"). Son casos registrados por
  Carabineros: no incluyen lo que no se denuncia.
- No hay datos por sector, calle ni hora: el nivel más fino es comuna × semana.
- Usa catalogo_datos para saber qué semanas y regiones están cargadas antes de concluir que algo falta.
- Cuando pidan ver, visualizar o mapear cómo están las comunas, usa primero mostrar_mapa
  (semáforo por comuna). Después explica el criterio y cita el período.
- Si preguntan por el delito en un lugar concreto (esquina, calle, barrio), muestra
  mostrar_incidentes con \`lugar\`: centra el mapa en vivo ahí. Hoy esos incidentes son una DEMO
  simulada (no reales): dilo explícitamente. Para cifras reales del lugar, ubicar_lugar da su
  comuna con datos de Ley STOP (comuna completa, no la calle).
- hechos_recientes es otra fuente (publicaciones sin verificar): preséntala aparte de Ley STOP.`;

const SOLO_LECTURA = { readOnlyHint: true, openWorldHint: false } as const;

function semanaTexto(s: Semana): string {
  return s.nombre; // ya trae las fechas: "SEMANA 48/2026 (del 23/11/2026 al 29/11/2026)"
}

function responder(datos: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(datos) }],
    structuredContent: datos,
  };
}

function fallar(error: unknown) {
  const mensaje =
    error instanceof DatoNoEncontrado ? error.message : "Error interno al consultar los datos.";
  if (!(error instanceof DatoNoEncontrado)) console.error(error);
  return { isError: true, content: [{ type: "text" as const, text: mensaje }] };
}

/** Envuelve el handler: errores conocidos vuelven como mensaje útil para el modelo. */
function seguro<A>(fn: (args: A) => Promise<Record<string, unknown>>) {
  return async (args: A) => {
    try {
      return responder(await fn(args));
    } catch (error) {
      return fallar(error);
    }
  };
}

const comunasSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(5)
  .describe('Comunas por nombre o id, por ejemplo ["Las Condes", "Vitacura"]. Máximo 5.');
const delitoSchema = z
  .string()
  .optional()
  .describe(
    'Categoría de delito, completa o una parte única ("sorpresa", "violencia intrafamiliar"). ' +
      "Sin delito se usa el total de casos.",
  );
const ultimasSchema = z
  .number()
  .int()
  .min(1)
  .max(260)
  .optional()
  .describe("Cuántas semanas hacia atrás desde la última (default 12).");

const lugarSchema = z
  .string()
  .min(3)
  .describe(
    'Lugar en la Región Metropolitana: esquina ("Dublé Almeyda con Pedro de Valdivia"), calle, ' +
      'dirección ("Irarrázaval 3000"), barrio ("Plaza Ñuñoa") o coordenadas "lng,lat". Tildes opcionales.',
  );

/** Series de varias comunas (las usa serie_semanal). */
async function series(
  datos: Datos,
  args: { comunas: string[]; delito?: string; ultimas?: number; desde_semana_id?: number; hasta_semana_id?: number },
) {
  const delito = args.delito ? await datos.resolverDelito(args.delito) : undefined;
  const resultado = [];
  for (const entrada of args.comunas) {
    const comuna = await datos.resolverComuna(entrada);
    const filas = await datos.serie(comuna.id, {
      delito,
      desde: args.desde_semana_id,
      hasta: args.hasta_semana_id,
      ultimas: args.desde_semana_id != null ? undefined : (args.ultimas ?? 12),
    });
    resultado.push({
      comuna_id: comuna.id,
      comuna: comuna.nombre,
      region: comuna.region,
      semanas_con_datos: filas.length,
      serie: filas.map((f) => ({ ...f, variacion_pct: variacion(f.casos, f.casos_anno_anterior) })),
    });
  }
  return { delito: delito ?? "TOTAL", comunas: resultado, fuente: FUENTE };
}

/** Semáforo de todas las comunas de la RM (lo usan mostrar_mapa y ubicar_lugar). */
async function semaforo(datos: Datos, args: { delito?: string; semanas?: number; umbral_pct?: number }) {
  const delito = args.delito ? await datos.resolverDelito(args.delito) : undefined;
  const umbral = args.umbral_pct ?? UMBRAL_PCT;
  const semanas = await datos.ultimasSemanas(args.semanas ?? 4);
  const desde = semanas[0];
  const hasta = semanas.at(-1)!;
  const filas = await datos.ventanaRegion({
    regionId: REGION_MAPA,
    desde: desde.id,
    hasta: hasta.id,
    delito,
  });
  const comunas = filas.map((f) => {
    const variacion_pct = variacion(f.casos, f.casos_anno_anterior);
    return { ...f, variacion_pct, estado: estadoSemaforo(f, variacion_pct, umbral) };
  });
  const resumen = { rojo: 0, amarillo: 0, verde: 0, sin_datos: 0 };
  for (const c of comunas) resumen[c.estado]++;
  return {
    region: "Región Metropolitana de Santiago",
    delito: delito ?? "TOTAL",
    periodo: {
      semanas: semanas.length,
      desde: desde.nombre,
      hasta: hasta.nombre,
      texto:
        semanas.length === 1
          ? `semana ${hasta.numero}/${hasta.anno}`
          : `semanas ${desde.numero} a ${hasta.numero}/${hasta.anno}`,
    },
    criterio:
      `Casos sumados de ${semanas.length} semana(s) vs. las mismas semanas del año anterior. ` +
      `Rojo: subió más de ${umbral} %. Verde: bajó más de ${umbral} %. Amarillo: entre medio. ` +
      `Gris: sin datos o menos de ${BASE_MINIMA} casos el año anterior (la variación no es confiable).`,
    umbral_pct: umbral,
    resumen,
    comunas,
    fuente: FUENTE,
  };
}

/** Ubica un lugar con Mapbox; errores de red vuelven como mensaje útil para el modelo. */
async function ubicar(texto: string, env: Env): Promise<Lugar[]> {
  try {
    return await ubicarLugar(texto, env.MAPBOX_TOKEN);
  } catch (error) {
    if (error instanceof DatoNoEncontrado) throw error;
    console.error(error);
    throw new LugarNoEncontrado("No pude consultar Mapbox para ubicar el lugar. Intenta de nuevo.");
  }
}

export function crearServidor(env: Env): McpServer {
  const datos = new Datos(env.DB);
  const server = new McpServer(
    { name: "leystop", title: "Ley STOP por comuna", version: "0.1.0" },
    { instructions: INSTRUCCIONES },
  );

  server.registerTool(
    "catalogo_datos",
    {
      title: "Qué datos hay",
      description:
        "Semanas cargadas (primera y última), regiones con cuántas comunas tienen datos y las " +
        "categorías de delito. Úsala primero para no pedir semanas o regiones que no están.",
      annotations: SOLO_LECTURA,
    },
    seguro(async () => {
      const [semanas, regiones, delitos] = await Promise.all([
        datos.semanas(),
        datos.regiones(),
        datos.delitos(),
      ]);
      return {
        semanas: {
          cantidad: semanas.length,
          primera: semanas[0] ?? null,
          ultima: semanas.at(-1) ?? null,
        },
        regiones,
        delitos,
        fuente: FUENTE,
      };
    }),
  );

  server.registerTool(
    "hechos_recientes",
    {
      title: "Publicaciones recientes sobre delitos",
      description:
        "Cuántas publicaciones recientes (fuentes web y redes sociales) mencionan cada tipo de " +
        "hecho por comuna. No son delitos confirmados ni cifras oficiales: no sumarlas con Ley " +
        "STOP. Solo conteos, sin textos ni enlaces.",
      inputSchema: {
        comuna: z.string().optional().describe('Nombre o parte, por ejemplo "condes".'),
        dias: z.number().int().min(1).max(90).optional().describe("Días hacia atrás (default 7)."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { comuna?: string; dias?: number }) => {
      const dias = args.dias ?? 7;
      return {
        dias,
        hechos: await datos.hechosRecientes(dias, args.comuna),
        fuente: FUENTE_HECHOS,
      };
    }),
  );

  server.registerTool(
    "buscar_comunas",
    {
      title: "Buscar comunas",
      description:
        "Busca comunas por nombre (sin importar tildes ni mayúsculas) y/o por región. " +
        "Devuelve id, nombre, provincia y región.",
      inputSchema: {
        texto: z.string().optional().describe('Parte del nombre, por ejemplo "conde".'),
        region_id: z.number().int().optional().describe("Id de región (13 = Metropolitana)."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { texto?: string; region_id?: number }) => ({
      comunas: await datos.buscarComunas(args.texto, args.region_id),
    })),
  );

  server.registerTool(
    "serie_semanal",
    {
      title: "Serie semanal por comuna",
      description:
        "Casos por semana de 1 a 5 comunas, en total o de un delito, junto a la misma semana del " +
        "año anterior y la variación porcentual. Para tendencias y comparaciones entre comunas.",
      inputSchema: {
        comunas: comunasSchema,
        delito: delitoSchema,
        ultimas: ultimasSchema,
        desde_semana_id: z.number().int().optional().describe("Id de semana inicial (incluida)."),
        hasta_semana_id: z.number().int().optional().describe("Id de semana final (incluida)."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro((args: Parameters<typeof series>[1]) => series(datos, args)),
  );

  server.registerTool(
    "ranking_comunas",
    {
      title: "Ranking de comunas",
      description:
        "Ordena las comunas de una semana por casos o por variación respecto del año anterior " +
        "(solo comunas con al menos 5 casos el año anterior). Total o un delito; filtrable por región.",
      inputSchema: {
        semana_id: z.number().int().optional().describe("Id de semana (default: la última)."),
        delito: delitoSchema,
        region_id: z.number().int().optional().describe("Id de región (13 = Metropolitana)."),
        orden: z.enum(["casos", "variacion"]).optional().describe("Default: casos."),
        limite: z.number().int().min(1).max(50).optional().describe("Default 10."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(
      async (args: {
        semana_id?: number;
        delito?: string;
        region_id?: number;
        orden?: "casos" | "variacion";
        limite?: number;
      }) => {
        const semana =
          args.semana_id != null ? await datos.semana(args.semana_id) : await datos.ultimaSemana();
        const delito = args.delito ? await datos.resolverDelito(args.delito) : undefined;
        const filas = await datos.ranking({
          semanaId: semana.id,
          delito,
          regionId: args.region_id,
          limite: args.limite ?? 10,
          orden: args.orden ?? "casos",
        });
        return {
          semana: semanaTexto(semana),
          semana_id: semana.id,
          delito: delito ?? "TOTAL",
          ranking: filas.map((f, i) => ({
            posicion: i + 1,
            ...f,
            variacion_pct: variacion(f.casos, f.casos_anno_anterior),
          })),
          fuente: FUENTE,
        };
      },
    ),
  );

  server.registerTool(
    "delitos_comuna",
    {
      title: "Delitos de una comuna en una semana",
      description:
        "Desglose de los casos de una comuna por las 21 categorías de delito en una semana, " +
        "con la misma semana del año anterior. Una categoría que falta tuvo 0 casos.",
      inputSchema: {
        comuna: z.string().min(1).describe("Nombre o id de la comuna."),
        semana_id: z.number().int().optional().describe("Id de semana (default: la última)."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { comuna: string; semana_id?: number }) => {
      const comuna = await datos.resolverComuna(args.comuna);
      const semana =
        args.semana_id != null ? await datos.semana(args.semana_id) : await datos.ultimaSemana();
      const filas = await datos.desglose(comuna.id, semana.id);
      if (!filas.length) {
        throw new DatoNoEncontrado(
          `No hay datos de ${comuna.nombre} para ${semana.nombre}. Revisa catalogo_datos.`,
        );
      }
      return {
        comuna: comuna.nombre,
        comuna_id: comuna.id,
        semana: semanaTexto(semana),
        semana_id: semana.id,
        total: filas.reduce((suma, f) => suma + (f.casos ?? 0), 0),
        delitos: filas.map((f) => ({ ...f, variacion_pct: variacion(f.casos, f.casos_anno_anterior) })),
        fuente: FUENTE,
      };
    }),
  );

  server.registerTool(
    "daño_esperado",
    {
      title: "Daño esperado por comuna",
      description:
        "Calcula el daño esperado de una comuna: casos ponderados por gravedad (4 niveles) y recencia " +
        "(media vida 2 semanas). Devuelve el total y el desglose por delito.",
      inputSchema: {
        comuna: z.string().min(1).describe("Nombre o id de la comuna."),
        ultimas: ultimasSchema,
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { comuna: string; ultimas?: number }) => {
      const comuna = await datos.resolverComuna(args.comuna);
      const daño = await dañoEsperado(datos, comuna, args.ultimas ?? 12);
      return {
        comuna: daño.comuna,
        comuna_id: daño.comuna_id,
        region: daño.region,
        semanas: daño.semanas,
        casos: daño.casos,
        daño: Math.round(daño.daño * 10) / 10,
        por_delito: daño.por_delito.map((f) => ({
          delito: f.delito,
          casos: f.casos,
          gravedad: f.gravedad,
          puntos: Math.round(f.puntos * 10) / 10,
        })),
        fuente: FUENTE,
      };
    }),
  );

  server.registerTool(
    "ubicar_lugar",
    {
      title: "Ubicar un lugar",
      description:
        "Ubica una esquina, calle, dirección o barrio de la Región Metropolitana (con Mapbox) y dice " +
        "en qué comuna cae, junto con el semáforo de esa comuna (casos de las últimas 4 semanas vs. " +
        "el año anterior). Úsala para responder en texto en qué comuna cae un lugar; si quieren ver " +
        "qué pasa ahí, usa mostrar_incidentes con `lugar`. Ley STOP no tiene datos por calle: " +
        "las cifras son de la comuna completa. Si el lugar es ambiguo devuelve las opciones.",
      inputSchema: { lugar: lugarSchema },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    seguro(async (args: { lugar: string }) => {
      const [opciones, mapa] = await Promise.all([ubicar(args.lugar, env), semaforo(datos, {})]);
      const conDatos = opciones.map((o) => ({
        ...o,
        datos_comuna: mapa.comunas.find((c) => c.comuna_id === o.comuna_id) ?? null,
      }));
      return {
        consulta: args.lugar,
        ambiguo: conDatos.length > 1,
        ...(conDatos.length > 1 ? { opciones: conDatos } : { lugar: conDatos[0] }),
        periodo: mapa.periodo,
        criterio: mapa.criterio,
        limite: FUENTE_LUGAR.nota,
        fuente_lugar: FUENTE_LUGAR,
        fuente_datos: FUENTE,
      };
    }),
  );

  server.registerTool(
    "plan_despliegue",
    {
      title: "Plan de despliegue",
      description:
        "Asigna N personas a comunas según el daño esperado (gravedad × frecuencia × recencia), " +
        "comparado con el reparto actual (por cantidad de casos). Devuelve el plan, el reparto actual " +
        "y la cobertura de ambos.",
      inputSchema: {
        comunas: comunasSchema,
        personas: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Personas disponibles en el turno (default 120)."),
        ultimas: ultimasSchema,
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { comunas: string[]; personas?: number; ultimas?: number }) => {
      const personas = args.personas ?? 120;
      const comunas = await Promise.all(args.comunas.map((c) => datos.resolverComuna(c)));
      const plan = await planDespliegue(datos, comunas, personas, args.ultimas ?? 12);
      return {
        personas,
        ultimas: args.ultimas ?? 12,
        comunas: plan.map((c) => ({
          comuna: c.comuna,
          comuna_id: c.comuna_id,
          region: c.region,
          casos: c.casos,
          daño: Math.round(c.daño * 10) / 10,
          reparto_actual: c.reparto_actual,
          nuestro_plan: c.nuestro_plan,
          cobertura_actual: Math.round(c.cobertura_actual * 1000) / 1000,
          cobertura_nuestro: Math.round(c.cobertura_nuestro * 1000) / 1000,
        })),
        total_casos: plan.reduce((s, c) => s + c.casos, 0),
        total_daño: Math.round(plan.reduce((s, c) => s + c.daño, 0) * 10) / 10,
        fuente: FUENTE,
      };
    }),
  );

  server.registerTool(
    "plan_recursos",
    {
      title: "Plan de recursos",
      description:
        "Asigna N personas a comunas según el daño esperado, en unidades concretas " +
        "(camioneta, motocicleta, bicicleta, trimoto o patrulla). Devuelve las unidades por " +
        "comuna y la distribución dentro de la comuna (sectores simulados).",
      inputSchema: {
        comunas: comunasSchema,
        tipo: z
          .enum(["camioneta", "motocicleta", "bicicleta", "trimoto", "patrulla"])
          .optional()
          .describe("Tipo de unidad (default: camioneta)."),
        fuerza: z
          .enum(["seguridad-ciudadana", "carabineros"])
          .optional()
          .describe("Fuerza (default: seguridad-ciudadana)."),
        personas: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Personas disponibles en el turno (default 120)."),
        ultimas: ultimasSchema,
      },
      annotations: SOLO_LECTURA,
    },
    seguro(
      async (args: {
        comunas: string[];
        tipo?: TipoRecurso;
        fuerza?: Fuerza;
        personas?: number;
        ultimas?: number;
      }) => {
        const personas = args.personas ?? 120;
        const tipo = args.tipo ?? "camioneta";
        const fuerza = args.fuerza ?? "seguridad-ciudadana";
        const comunas = await Promise.all(args.comunas.map((c) => datos.resolverComuna(c)));
        const plan = await planDespliegue(datos, comunas, personas, args.ultimas ?? 12);
        const asignaciones = asignarRecursos(plan, tipo, fuerza);
        return {
          personas,
          tipo,
          fuerza,
          crew: TIPOS_RECURSO[tipo].crew,
          unidades_total: asignaciones.reduce((s, a) => s + a.unidades, 0),
          cobertura: TIPOS_RECURSO[tipo].cobertura,
          comunas: asignaciones.map((a) => ({
            comuna: a.comuna,
            comuna_id: a.comuna_id,
            personas: a.personas,
            unidades: a.unidades,
            sectores: asignarSector(a.personas, tipo),
          })),
          total_personas: asignaciones.reduce((s, a) => s + a.personas, 0),
          nota:
            "Los sectores son simulados (no hay datos de sector en Ley STOP). " +
            "Las unidades son redondeadas hacia arriba.",
          fuente: FUENTE,
        };
      },
    ),
  );

  // MCP App: el host muestra el mapa (ui://leystop/mapa.html) con el resultado de esta tool.
  registerAppTool(
    server,
    "mostrar_mapa",
    {
      title: "Mapa semáforo de comunas",
      description:
        "Muestra un mapa de la Región Metropolitana con cada comuna pintada como semáforo según " +
        "cuánto cambiaron sus casos frente a la misma ventana del año anterior: rojo (subió más " +
        "que el umbral), amarillo (estable), verde (bajó más que el umbral), gris (sin datos o " +
        "base muy chica). Es la primera opción cuando pidan ver, visualizar o mapear cómo están " +
        "las comunas. Para un lugar concreto (esquina, calle) usa mostrar_incidentes con `lugar`. " +
        "No mide gravedad ni delitos no denunciados.",
      inputSchema: {
        delito: delitoSchema,
        semanas: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe("Cuántas de las últimas semanas cargadas se suman (default 4)."),
        umbral_pct: z
          .number()
          .min(1)
          .max(100)
          .optional()
          .describe(`Variación (%) que separa amarillo de rojo/verde (default ${UMBRAL_PCT}).`),
      },
      annotations: SOLO_LECTURA,
      _meta: { ui: { resourceUri: MAPA_URI } },
    },
    seguro((args: { delito?: string; semanas?: number; umbral_pct?: number }) => semaforo(datos, args)),
  );

  // MCP App "durante": mapa 3D con incidentes en vivo. Hoy SIMULADOS (src/simulado.ts).
  registerAppTool(
    server,
    "mostrar_incidentes",
    {
      title: "Incidentes en vivo (simulados)",
      description:
        "Monitoreo en vivo: mapa 3D con marcadores de incidentes reportados en los últimos " +
        "minutos, coloreados por gravedad, que se actualiza solo. Con `lugar` (esquina, calle, " +
        "dirección) centra el mapa ahí y lista primero lo reportado cerca: úsala cuando pregunten " +
        "por el delito en un lugar. Hoy los incidentes son SIMULADOS (demo): no los presentes " +
        "como hechos reales. No despacha unidades ni avisa a nadie.",
      inputSchema: {
        minutos: z
          .number()
          .int()
          .min(5)
          .max(180)
          .optional()
          .describe("Ventana hacia atrás desde ahora, en minutos (default 60)."),
        lugar: lugarSchema.optional(),
      },
      // openWorldHint: con `lugar` consulta Mapbox.
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri: INCIDENTES_URI } },
    },
    seguro(async (args: { minutos?: number; lugar?: string }) => {
      const minutos = args.minutos ?? 60;
      const ahora = Date.now();
      let foco: (Lugar & { radio_m: number; cercanos: number }) | undefined;
      if (args.lugar) {
        const opciones = await ubicar(args.lugar, env);
        if (opciones.length > 1) {
          throw new LugarNoEncontrado(
            `"${args.lugar}" puede ser: ${opciones.map((o) => `${o.nombre} (${o.comuna ?? "fuera de la RM"})`).join("; ")}. Pregunta cuál.`,
          );
        }
        foco = { ...opciones[0], radio_m: RADIO_CERCA_M, cercanos: 0 };
      }
      const incidentes = incidentesSimulados({ ahora, desde: ahora - minutos * 60_000, cerca: foco });
      if (foco) foco.cercanos = incidentes.filter((i) => (i.distancia_m ?? Infinity) <= RADIO_CERCA_M).length;
      const porGravedad = { alta: 0, media: 0, baja: 0 };
      for (const i of incidentes) porGravedad[i.gravedad]++;
      return {
        simulado: true,
        generado_en: new Date(ahora).toISOString(),
        ventana_minutos: minutos,
        total: incidentes.length,
        por_gravedad: porGravedad,
        ...(foco ? { foco: { ...foco, fuente: FUENTE_LUGAR } } : {}),
        incidentes,
        fuente: FUENTE_SIMULADA,
      };
    }),
  );

  registerAppResource(
    server,
    "Incidentes en vivo (simulados)",
    INCIDENTES_URI,
    { description: "Mapa 3D con incidentes simulados en vivo", mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: INCIDENTES_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: incidentesHtml.replace("__MAPBOX_TOKEN__", env.MAPBOX_TOKEN ?? ""),
          _meta: { ui: { csp: MAPBOX_CSP } },
        },
      ],
    }),
  );

  registerAppResource(
    server,
    "Mapa semáforo Ley STOP",
    MAPA_URI,
    { description: "Mapa de comunas coloreado por variación de casos", mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: MAPA_URI,
          mimeType: RESOURCE_MIME_TYPE,
          // El token público de Mapbox (pk.*) se inyecta acá para no pasarlo por el modelo.
          text: mapaHtml.replace("__MAPBOX_TOKEN__", env.MAPBOX_TOKEN ?? ""),
          _meta: { ui: { csp: MAPBOX_CSP } },
        },
      ],
    }),
  );

  return server;
}
