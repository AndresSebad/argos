import { McpServer } from "@modelcontextprotocol/server";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
// Lo genera `bun run build:ui` (vite + singlefile).
import panelHtml from "../dist-ui/panel.html";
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

export interface Env {
  DB: D1Database;
}

export const PANEL_URI = "ui://leystop/panel.html";

const INSTRUCCIONES = `Datos semanales de seguridad por comuna de Chile, de Ley STOP (Carabineros).
- Cada valor es la cantidad de casos policiales registrados en una semana (lunes a domingo),
  en total o por una de 21 categorías de delito, con la misma semana del año anterior.
- Cita siempre la fuente y la semana ("Ley STOP, semana 48/2026"). Son casos registrados por
  Carabineros: no incluyen lo que no se denuncia.
- No hay datos por sector, calle ni hora: el nivel más fino es comuna × semana.
- Usa catalogo_datos para saber qué semanas y regiones están cargadas antes de concluir que algo falta.
- Usa mostrar_panel cuando la persona quiera ver gráficos.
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

/** Series de varias comunas (lo usan serie_semanal y mostrar_panel). */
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

  // MCP App: el host muestra el panel (ui://leystop/panel.html) con el resultado de esta tool.
  registerAppTool(
    server,
    "mostrar_panel",
    {
      title: "Panel de comunas",
      description:
        "Muestra un panel interactivo con la serie semanal de 1 a 5 comunas (este año vs. el " +
        "anterior) y el desglose por delito de la última semana. Úsala cuando pidan ver un gráfico.",
      inputSchema: { comunas: comunasSchema, delito: delitoSchema, ultimas: ultimasSchema },
      annotations: SOLO_LECTURA,
      _meta: { ui: { resourceUri: PANEL_URI } },
    },
    seguro(async (args: { comunas: string[]; delito?: string; ultimas?: number }) => {
      const resultado = await series(datos, args);
      const ultima = await datos.ultimaSemana();
      const primera = resultado.comunas[0];
      const desglose = await datos.desglose(primera.comuna_id, ultima.id);
      return {
        ...resultado,
        desglose: {
          comuna: primera.comuna,
          semana: semanaTexto(ultima),
          delitos: desglose.map((f) => ({ ...f, variacion_pct: variacion(f.casos, f.casos_anno_anterior) })),
        },
      };
    }),
  );

  registerAppResource(
    server,
    "Panel Ley STOP",
    PANEL_URI,
    { description: "Gráficos semanales por comuna", mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [{ uri: PANEL_URI, mimeType: RESOURCE_MIME_TYPE, text: panelHtml }],
    }),
  );

  return server;
}
