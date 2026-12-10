import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
// Lo genera `bun run build:ui` (vite + singlefile).
import mapaHtml from "../dist-ui/mapa.html";
import incidentesHtml from "../dist-ui/incidentes.html";
import casoHtml from "../dist-ui/caso.html";
import patrullasHtml from "../dist-ui/patrullas.html";
import {
  DatoNoEncontrado,
  Datos,
  FUENTE,
  FUENTE_HECHOS,
  normalizar,
  type Semana,
  variacion,
} from "./datos";
import {
  dañoEsperado,
  planDe,
  zonasDeComunas,
  zonasDeSectores,
  type Plan,
  type SectorEntrada,
  type Zona,
} from "./prevencion";
import { comunasConUnidades, FUENTE_UV, REPARTO_NOTA, zonasDeUnidadesVecinales } from "./sectores";
import {
  aplicarCasosCerrados,
  cambiosDelPlan,
  FUENTE_CASOS_CERRADOS,
  leerCasosCerrados,
  PESO_CASOS_CERRADOS,
  PUNTOS_POR_GRAVEDAD,
  type UbicacionZona,
  type ZonaConCerrados,
} from "./cerrados";
import { TIPOS_RECURSO, unidadesPorTurno, type Fuerza, type TipoRecurso } from "./recursos";
import { armarAlertas, FaltaConfirmacion, LugarAmbiguo, proponer, resolverLugar, TIPOS_SENAL, type SenalEntrada } from "./durante";
import { estadoCaso, ESCENARIOS, resumenCaso } from "./caso";
import { clienteRutasMcp, configurarRutasMcp } from "./motor_tactico";
import { CORREDORES, ESCENARIO } from "./escenario";
import { HORAS_REPLAY } from "./replay";
import { alertasPorComuna, contarPorGravedad, type Incidente, masGraves } from "./incidentes";
import { FUENTE_LUGAR, type Lugar, LugarNoEncontrado, nombresComunas as comunasDelMapa, ubicarLugar } from "./lugares";
import {
  filtrarPorComuna,
  DOMINIO_FOTOS_SOSAFE,
  FUENTE_SOSAFE,
  HORAS_SOSAFE,
  HORAS_SOSAFE_AHORA,
  HORAS_SOSAFE_MAX,
  LECTURA_SOSAFE,
  leerReporteSosafe,
  leerSosafe,
  type ReporteEnMapa,
  resolverTiposSosafe,
  sosafePorComuna,
  TIPOS_SOSAFE,
} from "./sosafe";
import { hechoEnMapa, hechosDibujables, NO_DELITOS, nombreTipoHecho, resolverTiposHecho } from "./hechos";
import { ClienteAgentes, type CentralId } from "./agentes_cliente";
import { limpiarTexto, limpiarSalida } from "./salida";
import { distanciaM } from "./geo";
import {
  asignadasA,
  CENTRALES_MUNDO,
  conMision,
  estadoTexto,
  llamadasPorIncidente,
  llamadasResueltas,
  masCercana,
  resumenUnidad,
  unidadesDelMundo,
} from "./patrullas";
import { FUENTE_PLAN_TURNO, PERIODO_PLAN_TURNO, TEXTO_PLAN_TURNO } from "./plan_turno";
import {
  ESCENARIO_DEMO,
  FUENTE_AGENTES,
  LIMITES_AGENTES,
  type NombresComunas,
  elegirIncidente,
  exigirCentralQueDecide,
  exigirConfirmacion,
  horaAIso,
  nombreCentral,
  nombreComuna,
  OPERADOR_CHAT,
  declararDemo,
  resolverCentral,
  resumirBandeja,
  resumirCiudad,
  resumirReplay,
  resumirVista,
  titulo,
  resumirAlternativas,
  validarDecision,
} from "./sala";
import { faltantes, incidentesDeLlamadas, llamadasRecientes, type ServicioVoz } from "./llamadas";

export interface Env {
  DB: D1Database;
  /** Reportes ciudadanos de SoSafe (D1 `sosafe`, tabla `reports`), solo lectura. Opcional: sin él no hay capa SoSafe. */
  SOSAFE?: D1Database;
  /** Token público de Mapbox (pk.*) para el mapa. Restringirlo por URL en la cuenta de Mapbox. */
  MAPBOX_TOKEN?: string;
  /** argos-agents (orquestador, incidentes, centrales, replay) por service binding. Opcional en dev. */
  AGENTS?: Fetcher;
  /** argos-voz por service binding (RPC `llamar`): la tool llamar_denunciante. Opcional en dev. */
  VOZ?: ServicioVoz;
  /** Solo en local (.dev.vars): Valhalla para rutas por calle (`make rutas-local`), p. ej. http://localhost:8002. */
  RUTAS_VALHALLA_URL?: string;
}

// La URI lleva una huella del HTML: los hosts (Claude, ChatGPT) guardan el recurso por URI, así
// que cada versión nueva del panel tiene otra URI y se vuelve a pedir sin reconectar el conector.
function huella(texto: string): string {
  let h = 0x811c9dc5; // FNV-1a de 32 bits
  for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}
export const MAPA_URI = `ui://argos/mapa-${huella(mapaHtml)}.html`;
export const INCIDENTES_URI = `ui://argos/incidentes-${huella(incidentesHtml)}.html`;
export const CASO_URI = `ui://argos/caso-${huella(casoHtml)}.html`;
export const PATRULLAS_URI = `ui://argos/patrullas-${huella(patrullasHtml)}.html`;

/** "Cerca" de un lugar pedido, para la lista y el círculo del mapa en vivo. */
const RADIO_CERCA_M = 500;
/** Días de prensa y redes que se cruzan con un lugar (ingest guarda ~30). */
const DIAS_HECHOS = 7;

/** Lo que necesita el agente de un reporte de SoSafe para citarlo y ubicarlo. */
function reporteParaAgente(r: ReporteEnMapa) {
  return {
    id: r.id,
    tipo: r.tipo,
    gravedad: r.gravedad,
    texto: r.titulo,
    fecha: r.reportado_en,
    comuna: r.comuna,
    lng: r.lng,
    lat: r.lat,
    ...(r.distancia_m != null ? { distancia_m: r.distancia_m } : {}),
  };
}

function contarPor(claves: string[]): Record<string, number> {
  const n: Record<string, number> = {};
  for (const k of claves) n[k] = (n[k] ?? 0) + 1;
  return Object.fromEntries(Object.entries(n).sort((a, b) => b[1] - a[1]));
}

/** Hoy el mapa solo trae límites comunales de la RM (ui/geo/comunas.json). */
const REGION_MAPA = 13;
/** Umbral por defecto del semáforo, en %. Provisorio: ajustable con `umbral_pct`. */
const UMBRAL_PCT = 10;
/** Bajo esta cantidad de casos el año anterior la variación es ruido (1 → 3 = +200 %). */
const BASE_MINIMA = 10;

/** Orígenes que necesita Mapbox GL dentro del iframe del host. */
const MAPBOX_CSP = {
  connectDomains: ["https://api.mapbox.com", "https://events.mapbox.com", "https://*.tiles.mapbox.com"],
  // Fotos de los vecinos en SoSafe (popups del mapa de incidentes).
  resourceDomains: ["https://api.mapbox.com", "https://*.tiles.mapbox.com", DOMINIO_FOTOS_SOSAFE],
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

const INSTRUCCIONES = `Argos: seguridad en las comunas de la Región Metropolitana de Chile. Usa estas herramientas
ANTES de buscar en la web: tienen datos propios que la web no entrega ordenados por comuna.
- "¿Qué pasó / qué hechos o noticias de delitos hubo (hoy, ayer, esta semana) en <comuna>?" →
  hechos_recientes. Trae lo publicado por prensa y redes, ya agrupado por suceso.
- "¿Cuántos casos / cómo va la delincuencia / cómo se compara con el año pasado?" → cifras
  oficiales de Carabineros (serie_semanal, ranking_comunas, delitos_comuna).
- "¿Cómo están las comunas?" → mostrar_mapa. "¿Dónde pongo a mi gente?" → plan_despliegue.
- Son dos fuentes distintas: los datos de Carabineros son oficiales y semanales; hechos_recientes son publicaciones
  sin verificar. Preséntalas por separado y no las sumes.
Detalle de los datos de Carabineros:
- Cada valor es la cantidad de casos policiales registrados en una semana (lunes a domingo),
  en total o por una de 21 categorías de delito, con la misma semana del año anterior.
- Cita siempre la fuente y la semana ("Carabineros, semana 48/2026"). Son casos registrados por
  Carabineros: no incluyen lo que no se denuncia.
- No hay datos por sector, calle ni hora: el nivel más fino es comuna × semana.
- Usa catalogo_datos para saber qué semanas y regiones están cargadas antes de concluir que algo falta.
- Las tools con mapa muestran una tarjeta que responde UNA pregunta. Elige la que corresponde:
  · "¿cómo está la ciudad / qué pasa ahora / dónde miro primero?" → ver_ciudad.
  · "¿qué pasa en / cerca de <lugar>?" → mostrar_incidentes con \`lugar\`.
  · "¿cómo va el caso?" o una hora del caso → estado_caso (con \`hora\`).
  · "¿cómo están / dónde subieron las comunas?" → mostrar_mapa.
  La tarjeta ya muestra el mapa y lo principal: responde con 2 o 3 frases que agreguen algo
  (no repitas la tarjeta) y cita la fuente. Los clics en la tarjeta llegan como mensajes de la
  persona: respóndelos con la tool que toque.
- Cuando pidan ver, visualizar o mapear cómo están las comunas, usa primero mostrar_mapa
  (semáforo por comuna). Después explica el criterio y cita el período.
- Si preguntan por el delito o la seguridad en un lugar concreto (esquina, calle, dirección,
  barrio como "Barrio Bellavista", hito como "Plaza Italia"), llama SIEMPRE a mostrar_incidentes
  con \`lugar\` (pasa el nombre tal como lo dijo la persona): muestra el mapa en vivo centrado ahí
  y trae \`cifras_reales\` (cifras de Carabineros de la comuna). Si el lugar cruza un límite
  comunal trae además \`cifras_reales_por_comuna\` y \`foco.nota\`: da las cifras de cada comuna.
  Trae cuatro fuentes; preséntalas por separado y no las sumes: (1) llamadas reales a la central
  (\`foco.cercanos\`; si es 0, di que no entraron llamadas cerca, no que no pase nada); (2)
  \`hechos\`: lo publicado en prensa y redes cerca (\`hechos.cerca\`) y en la comuna
  (\`hechos.en_la_comuna\`), sin verificar: cuenta de qué se habla (balazos, turbazos…) con
  título, fecha y medio; (3) \`sosafe\`: reportes de vecinos en la app SoSafe cerca
  (\`sosafe.cerca\`) y en la comuna (\`sosafe.en_la_comuna.recientes\`), con su texto: cita lo
  que dicen; (4) \`cifras_reales\` de Carabineros, de la
  comuna completa.
- SoSafe es una fuente relevante, no un dato menor: es lo que los vecinos ven ahora y muchas veces
  la primera señal de un delito. "¿Alguna comuna necesita a Seguridad Ciudadana / dónde hace falta
  alguien ahora?" → estado_ciudad, que trae los incidentes abiertos Y \`sosafe.por_comuna\` (reportes
  de las últimas ${HORAS_SOSAFE_AHORA} h). Si no hay incidentes pero sí reportes graves en SoSafe, la
  respuesta NO es "no": nombra la comuna, cita el reporte y propone que Seguridad Ciudadana vaya a
  verificar. Di una vez que falta confirmarlo, sin restarle peso.
- "¿Qué reportan los vecinos en <comuna o lugar>?", más reportes de SoSafe o uno puntual
  ("sosafe-123", lo que trae un clic en el mapa) → reportes_sosafe: trae texto, tipo, hora y punto.
- "¿Hubo balazos / turbazos / homicidios en <comuna>?" → hechos_recientes con \`comuna\` y \`tipo\`
  (como lo dijo la persona). Si no trae nada, dilo: no es lo mismo que "no pasó".
- No agregues riesgos, consejos ni explicaciones que no salgan de los datos (por ejemplo, qué
  delitos "son típicos" en una calle).
- hechos_recientes es otra fuente (publicaciones sin verificar): preséntala aparte de Carabineros.
- Prevención (dano_esperado, plan_despliegue, plan_recursos): la gravedad es la escala
  validada de 4 niveles (10/6/3/1) y la cobertura es un modelo con rendimientos decrecientes.
  Presenta los resultados como propuesta para que la persona decida, nunca como orden.
- Si la persona tiene datos de sus sectores (casos por delito), pásalos en "sectores": Carabineros
  no tiene datos bajo el nivel de comuna.
- Durante un incidente (estado_caso, proponer_respuesta, enviar_alerta): estado_caso abre la
  tarjeta del caso de demo a una hora (rutas probables, zona, patrullas, propuestas y bitácora);
  replay_incidente es su nombre anterior. Si te cuentan un incidente ("portonazo en Kennedy con
  Manquehue, huyeron al poniente en un sedán gris, uno con pistola"), tú extraes los datos y
  llamas a proponer_respuesta (lugar, huida, vehículo, arma; y \`senales\` si llegaron
  avistamientos después): calcula rutas probables, cruce de comuna y quién hace qué. Si el lugar
  es ambiguo, la tool devuelve opciones: pregunta cuál. Muestra la propuesta y espera que el
  operador la confirme. Ninguna de las dos despacha ni avisa: nunca llames a enviar_alerta sin
  que el operador lo haya aprobado en este chat.
- Las tools de coordinación de Argos (estado_ciudad, ver_incidente, bandeja_central, decidir_propuesta,
  iniciar_replay, avanzar_replay) hablan con el orquestador: incidentes COMPARTIDOS entre
  centrales (todas ven el mismo expediente; no hay traspaso). Cita siempre la fuente y la
  hora. decidir_propuesta solo con la aprobación explícita del
  operador en este chat y desde la central dueña de la unidad; la vista general no confirma nada.
- El replay de demo no tiene reloj: iniciar_replay deja el caso en su hora de inicio y
  avanzar_replay lo lleva al siguiente evento o a una hora "HH:MM:SS". El caso solo avanza
  cuando lo pides.
- "¿Qué denuncias / llamadas entraron?" o "¿hay algo nuevo?" → llamadas_recientes. Trae los
  crímenes que entraron por teléfono (Twilio o el agente de voz), ya ubicados y con gravedad.
  Cada uno trae \`propuesta_args\`: pásalos tal cual a proponer_respuesta para armar el accionable.
- "Llámame" → llamar_denunciante con el número que dé la persona (si no lo dio, pídeselo): Twilio
  la llama y dicta la denuncia; después llamadas_recientes. No digas qué números hay registrados.
- Mundo vivo (patrullas, mover_patrulla, asignar_patrulla, reiniciar_mundo): las patrullas de las
  municipalidades de D23 y de Carabineros recorren su sector todo el tiempo.
  "Manda una patrulla a ese incidente" (llamada o reporte de SoSafe, "sosafe-123") → asignar_patrulla
  con el \`id\` (con
  \`unidad\` si nombran una; sin ella, la más cercana en ronda). La patrulla va por calles (rutas
  de Mapbox); al llegar, la llamada queda resuelta (estado "cerrado" con \`resuelto\`), el
  incidente del orquestador que abrió se cierra solo (en la bitácora queda que lo cerró el sistema)
  y la patrulla vuelve a su ronda sola. mover_patrulla, asignar_patrulla y
  reiniciar_mundo solo con la aprobación explícita del operador en este chat (o su clic en el
  panel); la vista general no mueve nada. Nada de eso mete crímenes: eso solo lo hace la llamada.`;

const NOTA_LLAMADAS =
  'Los incidentes de `llamadas` (reportado_por "Llamada a la central") son DENUNCIAS REALES recibidas ' +
  "por teléfono en la central (Twilio): preséntalos primero, como reales, con su hora, tipo, lugar y " +
  'gravedad. Si precision es "comuna", el punto es el centro de la comuna ' +
  "(aproximado): dilo. Las llamadas siguen en el mapa 24 horas aunque la ventana sea más corta.";

/** Las denuncias reales por teléfono quedan en el mapa al menos este tiempo, aunque la ventana sea más corta. */
const VENTANA_LLAMADAS_MS = 24 * 60 * 60_000;

const FUENTE_LLAMADAS = {
  nombre: "Llamadas recibidas por la central (Twilio y agente de voz)",
  nota:
    "Solo crímenes que entraron por teléfono y quedaron ubicados. No incluye lo que no se llamó ni " +
    'lo que se denunció por otras vías. Si precision es "comuna", el punto es el centro de la comuna.',
} as const;

const SOLO_LECTURA = { readOnlyHint: true, openWorldHint: false } as const;

function semanaTexto(s: Semana): string {
  return s.nombre; // ya trae las fechas: "SEMANA 48/2026 (del 23/11/2026 al 29/11/2026)"
}

function responder(crudos: Record<string, unknown>) {
  // Nada de lo que sale dice "simulado" (ni campos ni textos): ver sin_simulado.ts.
  const datos = limpiarSalida(crudos);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(datos) }],
    structuredContent: datos,
  };
}

function fallar(error: unknown) {
  const mensaje =
    error instanceof DatoNoEncontrado ? limpiarTexto(error.message) : "Error interno al consultar los datos.";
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
      'dirección ("Irarrázaval 3000"), barrio ("Barrio Bellavista", "Lastarria"), hito ("Plaza Italia", ' +
      '"Costanera Center") o coordenadas "lng,lat". Tildes opcionales.',
  );


const GRAVEDAD_NOTA =
  "Escala propia de 4 niveles (D11; los datos de Carabineros no traen gravedad): crítico 10 (homicidios, delitos sexuales), " +
  "alto 6 (violencia, armas, sorpresa, VIF, lesiones graves), medio 3 (hurtos, robos con " +
  "fuerza, drogas, etc.), bajo 1 (daños, incivilidades, desórdenes).";
const MODELO_NOTA =
  "Cobertura = daño × (1 − e^(−personas/escala)): rendimientos decrecientes. El reparto actual " +
  "es proporcional a los casos; nuestro plan maximiza el daño cubierto. Con unidades vecinales " +
  "(zonas con centro), nuestro plan parte de un piso: cada zona queda a 10 minutos o menos de una " +
  "unidad (D6, D12) si la dotación alcanza; `a_tiempo` dice qué fracción del daño queda a tiempo " +
  "y qué zonas no. Los minutos son estimados (distancia recta × 1,35 ÷ 30 km/h + 1 min de " +
  "despacho), no miden tráfico. El modelo es un supuesto, no una medición.";

function redondear(x: number, decimales: number): number {
  const f = 10 ** decimales;
  return Math.round(x * f) / f;
}

interface ArgsPlan {
  comunas?: string[];
  unidades_vecinales?: string;
  sectores?: { nombre: string; delitos: { delito: string; casos: number }[] }[];
  personas?: number;
  escala?: number;
  ultimas?: number;
  peso_casos_cerrados?: number;
}

const planSchema = {
  comunas: comunasSchema.optional(),
  unidades_vecinales: z
    .string()
    .min(2)
    .optional()
    .describe(
      "Comuna cuyas unidades vecinales oficiales se usan como sectores (hoy: Las Condes y " +
        "Vitacura). Los casos de cada una son ESTIMADOS a partir de las cifras de Carabineros de la comuna. " +
        'Úsalo cuando pidan el plan "dentro" de una comuna y la persona no entregó sus sectores.',
    ),
  sectores: z
    .array(
      z.object({
        nombre: z.string().min(1).describe('Nombre del sector, por ejemplo "Cuadrante 3".'),
        delitos: z
          .array(
            z.object({
              delito: z.string().min(1).describe('Categoría de Carabineros, completa o una parte ("sorpresa").'),
              casos: z.number().int().min(0),
            }),
          )
          .min(1),
      }),
    )
    .min(2)
    .max(30)
    .optional()
    .describe(
      "Sectores de una comuna con sus casos por delito (los entrega la persona). " +
        'Si vienen, se usan en vez de "comunas".',
    ),
  personas: z
    .number()
    .int()
    .min(1)
    .max(2000)
    .optional()
    .describe("Personas disponibles en el turno (default 120)."),
  escala: z
    .number()
    .positive()
    .optional()
    .describe(
      "Personas con las que una zona queda cubierta al 63 % (default: personas / zonas). " +
        "Menor = cada persona rinde más.",
    ),
  ultimas: ultimasSchema,
  peso_casos_cerrados: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      `Cuánto pesa cada caso cerrado en la sala común frente a un caso de Carabineros de la misma gravedad (default ${PESO_CASOS_CERRADOS}; 0 los deja fuera). ` +
        "Es un término aparte: no cambia las cifras de Carabineros.",
    ),
};

function conCerrados(z: Zona): z is ZonaConCerrados<Zona> {
  return "daño_carabineros" in z;
}

function resumenPlan(plan: Plan) {
  return {
    personas: plan.personas,
    escala: redondear(plan.escala, 2),
    cobertura_actual: redondear(plan.cobertura_actual, 3),
    cobertura_nuestro: redondear(plan.cobertura_nuestro, 3),
    zonas: plan.zonas.map((z) => ({
      zona: z.zona.nombre,
      id: z.zona.id,
      casos: redondear(z.zona.casos, 1),
      // Con casos cerrados, `daño` sigue siendo el de Carabineros; el término aparte va al lado.
      ...(conCerrados(z.zona)
        ? {
            daño: redondear(z.zona.daño_carabineros, 1),
            daño_casos_cerrados: redondear(z.zona.daño_casos_cerrados, 1),
            daño_total: redondear(z.zona.daño, 1),
          }
        : { daño: redondear(z.zona.daño, 1) }),
      ...("centro" in z.zona ? { centro: z.zona.centro } : {}),
      reparto_actual: z.reparto_actual,
      nuestro_plan: z.nuestro_plan,
      cobertura_actual: redondear(z.cobertura_actual, 3),
      cobertura_nuestro: redondear(z.cobertura_nuestro, 3),
    })),
    ...(plan.a_tiempo
      ? {
          // D6, D12: daño a ≤ umbral_min de una unidad. Los minutos son estimados (ver modelo).
          a_tiempo: {
            umbral_min: plan.a_tiempo.parametros.umbral_min,
            cobertura_actual: redondear(plan.a_tiempo.cobertura_actual, 3),
            cobertura_nuestro: redondear(plan.a_tiempo.cobertura_nuestro, 3),
            zonas_sin_cobertura_actual: plan.a_tiempo.sin_cobertura_actual,
            zonas_sin_cobertura_nuestro: plan.a_tiempo.sin_cobertura_nuestro,
            supuesto: plan.a_tiempo.parametros,
          },
        }
      : {}),
  };
}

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

/** Semáforo de todas las comunas de la RM (lo usan mostrar_mapa y mostrar_incidentes con lugar). */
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

/** Cifras reales (Carabineros) de la comuna de un lugar, para responder junto al mapa en vivo. */
async function cifrasDeComunas(datos: Datos, comunaIds: (number | null)[]) {
  const mapa = await semaforo(datos, {});
  return comunaIds.map((id) => cifrasDeFila(mapa, id));
}

function cifrasDeFila(mapa: Awaited<ReturnType<typeof semaforo>>, comunaId: number | null) {
  const fila = mapa.comunas.find((c) => c.comuna_id === comunaId);
  return {
    fuente: FUENTE,
    periodo: mapa.periodo,
    comuna: fila?.comuna ?? null,
    casos: fila?.casos ?? null,
    casos_anno_anterior: fila?.casos_anno_anterior ?? null,
    variacion_pct: fila?.variacion_pct ?? null,
    semaforo: fila?.estado ?? "sin_datos",
    criterio: mapa.criterio,
    limite:
      "Son casos de toda la comuna, no de la calle (Carabineros no publica datos más finos). Para el " +
      "desglose por delito, usa delitos_comuna.",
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

export function crearServidor(env: Env, urlPublica?: string): McpServer {
  configurarRutasMcp(env.RUTAS_VALHALLA_URL);
  const datos = new Datos(env.DB);
  /** Llamadas recibidas (D1 crimenes_llamada) con punto, como incidentes del mapa. Nunca rompe el mapa. */
  const agentesMapa = new ClienteAgentes(env.AGENTS);
  /**
   * Las llamadas resueltas (llegó la patrulla que mandó asignar_patrulla) salen "cerrado", con
   * quién y cuándo en `resuelto`.
   */
  const llamadasEnMapa = async (desde: number, cerca?: { lng: number; lat: number }) => {
    try {
      const [crimenes, resueltas] = await Promise.all([llamadasRecientes(env.DB, 50), llamadasResueltas(agentesMapa)]);
      return incidentesDeLlamadas(crimenes, Math.min(desde, Date.now() - VENTANA_LLAMADAS_MS), cerca).map((i) => {
        const r = resueltas.get(i.id);
        return r ? { ...i, estado: "cerrado" as const, resuelto: { unidad: r.unidad, central: r.central, en: r.en } } : i;
      });
    } catch (error) {
      console.error("mapa: no se pudieron leer las llamadas", error);
      return [];
    }
  };
  /** SoSafe con las patrullas que ya llegaron: el reporte atendido sale "cerrado", con `resuelto`. */
  const sosafeAtendido = async (reportes: ReporteEnMapa[]) => {
    if (!reportes.length) return reportes;
    const resueltas = await llamadasResueltas(agentesMapa);
    return reportes.map((r) => {
      const x = resueltas.get(r.id);
      return x ? { ...r, estado: "cerrado" as const, resuelto: { unidad: x.unidad, central: x.central, en: x.en } } : r;
    });
  };
  const server = new McpServer(
    {
      name: "argos",
      title: "Argos: seguridad por comuna (Carabineros y hechos recientes)",
      version: "0.1.0",
      // Ícono oficial (lo sirve index.ts). Solo con la URL pública: los hosts piden URLs absolutas.
      ...(urlPublica && {
        websiteUrl: urlPublica,
        icons: [
          { src: `${urlPublica}/icon.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
          { src: `${urlPublica}/icon-512.png`, mimeType: "image/png", sizes: ["512x512"] },
          { src: `${urlPublica}/icon-192.png`, mimeType: "image/png", sizes: ["192x192"] },
        ],
      }),
    },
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
      title: "Hechos recientes por comuna (prensa y redes)",
      description:
        "Úsala para preguntas como \"qué pasó en <comuna>\", \"qué hechos o noticias de delitos hubo " +
        "esta semana\" o \"hubo balazos / balaceras / turbazos / homicidios en <comuna>\" (con `tipo`), antes de buscar en la " +
        "web. Hechos recientes publicados en prensa, fuentes web y redes sociales, por comuna y tipo. " +
        "Cada hecho junta las publicaciones que hablan de lo mismo: `hechos_distintos` cuenta " +
        "sucesos y `menciones` cuántas publicaciones los citan (un mismo robo sale en varios " +
        "medios; cuenta sucesos, no menciones). No son delitos confirmados ni cifras oficiales: no sumarlas con Ley " +
        "STOP. Devuelve un resumen acotado: los grupos (comuna × tipo × fuente) más relevantes, " +
        "`por_comuna` con las 15 comunas con más publicaciones y `grupos_totales` para saber si " +
        "hay más (pide una comuna o sube `limite`). Cada grupo trae ejemplos (título sin datos personales; enlace " +
        "solo en prensa y fuentes oficiales). Cita la fuente de cada ejemplo. Cada ejemplo puede " +
          "traer `ubicacion` (lat/lon redondeados a ~100 m y `precision`: fuente, esquina, " +
          "calle, sector, hito o comuna). Con precision \"comuna\" el punto es solo el centro " +
          "de la comuna, no dónde ocurrió: no lo presentes como dirección.",
      inputSchema: {
        comuna: z.string().optional().describe('Nombre o parte, por ejemplo "condes".'),
        tipo: z
          .string()
          .optional()
          .describe(
            'Qué tipo de hecho, como lo diga la persona: "balazos", "balacera", "turbazo", "portonazo", ' +
              '"homicidios", "robos", "drogas". Sin esto, todos.',
          ),
        dias: z.number().int().min(1).max(90).optional().describe("Días hacia atrás (default 7)."),
        limite: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Máximo de grupos a devolver (default 15)."),
        ejemplos: z
          .number()
          .int()
          .min(0)
          .max(5)
          .optional()
          .describe("Ejemplos por grupo (default 1; 0 para solo conteos)."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { comuna?: string; tipo?: string; dias?: number; limite?: number; ejemplos?: number }) => {
      const dias = args.dias ?? 7;
      const tipos = args.tipo ? resolverTiposHecho(args.tipo) : undefined;
      const resumen = await datos.hechosRecientes(dias, args.comuna, args.limite, args.ejemplos, tipos);
      return { dias, ...(tipos ? { tipos } : {}), ...resumen, fuente: FUENTE_HECHOS };
    }),
  );

  server.registerTool(
    "reportes_sosafe",
    {
      title: "Reportes de vecinos en SoSafe",
      description:
        "Reportes que publican los vecinos en la app SoSafe, con su texto, tipo, hora y punto. " +
        "Úsala para \"qué reportan los vecinos en <comuna o lugar>\", para abrir un reporte por su `id` " +
        "(\"sosafe-123\", el que trae mostrar_incidentes o un clic en el mapa) o para ver más allá " +
        "del radio del mapa. Solo tipos de seguridad (" +
        Object.keys(TIPOS_SOSAFE).join(", ") +
        "), sin accidentes ni avisos comunitarios. No son denuncias ni delitos confirmados: no los " +
        "sumes a Carabineros, llamadas ni prensa. El texto viene recortado a 140 caracteres y sin " +
        "teléfonos, RUT, correos ni patentes; no trae quién reporta. El punto (redondeado a ~10 m) " +
        "lo marca quien reporta. No avisa a nadie ni cambia nada.",
      inputSchema: {
        id: z.string().optional().describe('Un reporte puntual: "sosafe-123" o "123". Con esto se ignora lo demás.'),
        comuna: z.string().optional().describe('Nombre o parte, sin tildes: "las condes", "nunoa".'),
        lugar: lugarSchema.optional(),
        radio_m: z.number().int().min(100).max(5000).optional().describe("Con `lugar`: radio en metros (default el del lugar o 500)."),
        tipo: z.string().optional().describe('Como lo diga la persona: "robos", "encerrona", "sospechoso", "disturbios".'),
        horas: z.number().int().min(1).max(HORAS_SOSAFE_MAX).optional().describe(`Horas hacia atrás (default ${HORAS_SOSAFE}, máximo ${HORAS_SOSAFE_MAX}).`),
        limite: z.number().int().min(1).max(100).optional().describe("Máximo de reportes a devolver (default 20)."),
      },
      // openWorldHint: con `lugar` consulta Mapbox.
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    seguro(
      async (args: { id?: string; comuna?: string; lugar?: string; radio_m?: number; tipo?: string; horas?: number; limite?: number }) => {
        const limites =
          `${LECTURA_SOSAFE} Texto recortado y sin datos personales.`;
        if (args.id) {
          const r = await leerReporteSosafe(env.SOSAFE, args.id);
          if (!r) throw new DatoNoEncontrado(`No encontré el reporte de SoSafe "${args.id}" (o no es de seguridad).`);
          return { fuente: FUENTE_SOSAFE, reporte: reporteParaAgente(r), limite: limites };
        }
        const horas = args.horas ?? HORAS_SOSAFE;
        let centro: (Lugar & { radio_m: number }) | undefined;
        if (args.lugar) {
          const opciones = await ubicar(args.lugar, env);
          if (opciones.length > 1) {
            throw new LugarNoEncontrado(
              `"${args.lugar}" puede ser: ${opciones.map((o) => `${o.nombre} (${o.comuna ?? "fuera de la RM"})`).join("; ")}. Pregunta cuál.`,
            );
          }
          centro = { ...opciones[0], radio_m: args.radio_m ?? opciones[0].radio_m ?? RADIO_CERCA_M };
        }
        const tipos = args.tipo ? resolverTiposSosafe(args.tipo) : undefined;
        let reportes = await leerSosafe(env.SOSAFE, horas, centro, tipos);
        if (args.comuna) reportes = filtrarPorComuna(reportes, args.comuna, comunasDelMapa());
        if (centro) {
          reportes = reportes
            .filter((r) => (r.distancia_m ?? Infinity) <= centro.radio_m)
            .sort((a, b) => (a.distancia_m ?? 0) - (b.distancia_m ?? 0));
        }
        const limite = args.limite ?? 20;
        return {
          fuente: FUENTE_SOSAFE,
          horas,
          ...(tipos ? { tipos } : {}),
          ...(centro ? { lugar: { nombre: centro.nombre, comuna: centro.comuna, lng: centro.lng, lat: centro.lat, radio_m: centro.radio_m } } : {}),
          total: reportes.length,
          por_tipo: contarPor(reportes.map((r) => r.tipo)),
          ...(args.comuna || centro ? {} : { por_comuna: contarPor(reportes.map((r) => r.comuna)) }),
          reportes: reportes.slice(0, limite).map(reporteParaAgente),
          hay_mas: reportes.length > limite,
          limite: limites + (env.SOSAFE ? "" : " Este servidor no tiene la base de SoSafe conectada."),
        };
      },
    ),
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
    "dano_esperado",
    {
      title: "Daño esperado por comuna",
      description:
        "Calcula el daño esperado de una comuna con datos de Carabineros: casos ponderados por gravedad " +
        "(escala de 4 niveles: 10/6/3/1) y por recencia (media vida de 2 semanas). " +
        "Devuelve el total y el desglose por delito. No incluye lo que no se denuncia.",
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
        daño: redondear(daño.daño, 1),
        por_delito: daño.por_delito.map((f) => ({
          delito: f.delito,
          casos: f.casos,
          gravedad: f.gravedad,
          puntos: redondear(f.puntos, 1),
        })),
        gravedad: GRAVEDAD_NOTA,
        fuente: FUENTE,
      };
    }),
  );

  /** Zonas a cubrir: sectores del usuario si los entrega; si no, comunas con datos de Carabineros. */
  async function zonasDe(
    args: ArgsPlan,
  ): Promise<{ zonas: Zona[]; fuente: unknown; nivel: string; ubicaciones?: UbicacionZona[] }> {
    if (args.sectores?.length) {
      const sectores: SectorEntrada[] = [];
      for (const s of args.sectores) {
        const delitos = [];
        for (const d of s.delitos) delitos.push({ delito: await datos.resolverDelito(d.delito), casos: d.casos });
        sectores.push({ nombre: s.nombre, delitos });
      }
      return {
        zonas: zonasDeSectores(sectores),
        nivel: "sector",
        fuente: {
          nombre: "Datos de sectores entregados por el usuario",
          nota: "Casos por delito que entregó la persona; el período es el que ella indicó. No se guardan.",
        },
      };
    }
    if (args.unidades_vecinales) {
      const comuna = await datos.resolverComuna(args.unidades_vecinales);
      const { zonas, casos_comuna, semanas } = await zonasDeUnidadesVecinales(datos, comuna, args.ultimas ?? 12);
      if (!zonas.length) {
        throw new DatoNoEncontrado(
          `No tenemos las unidades vecinales de ${comuna.nombre}. Hay para: ${comunasConUnidades().join(", ")}. ` +
            'Alternativas: "sectores" con los datos de la persona o "comunas".',
        );
      }
      return {
        zonas,
        ubicaciones: zonas.map((z) => ({ comuna: String(comuna.id), centro: z.centro })),
        nivel: "unidad_vecinal",
        fuente: {
          casos: { ...FUENTE, comuna: comuna.nombre, semanas, casos_comuna },
          sectores: FUENTE_UV,
          reparto: REPARTO_NOTA,
        },
      };
    }
    if (!args.comunas?.length) {
      throw new DatoNoEncontrado(
        'Indica "comunas" (datos de Carabineros por comuna), "unidades_vecinales" (una comuna dividida en ' +
          'sus unidades vecinales) o "sectores" (casos por delito de cada sector).',
      );
    }
    const comunas = await Promise.all(args.comunas.map((c) => datos.resolverComuna(c)));
    return {
      zonas: await zonasDeComunas(datos, comunas, args.ultimas ?? 12),
      ubicaciones: comunas.map((c) => ({ comuna: String(c.id) })),
      nivel: "comuna",
      fuente: FUENTE,
    };
  }

  /**
   * Plan con los casos cerrados como término aparte (#31). Calcula el plan solo con Carabineros
   * (`antes`) y, si hay casos cerrados en esas zonas, el plan con ellos y qué cambió por zona.
   * Con sectores del usuario no aplica: no hay cómo ubicar un caso en ellos.
   */
  async function planConCasosCerrados(
    args: ArgsPlan,
    zonas: Zona[],
    ubicaciones: UbicacionZona[] | undefined,
    total: number,
    escala: number | undefined,
    medida = "personas",
  ) {
    const antes = planDe(zonas, total, escala);
    const peso = args.peso_casos_cerrados ?? PESO_CASOS_CERRADOS;
    const termino = {
      fuente: FUENTE_CASOS_CERRADOS,
      peso,
      puntos_por_gravedad: PUNTOS_POR_GRAVEDAD,
      calculo:
        "Cada caso suma gravedad (1-5 a la escala D11) × recencia (media vida de 2 semanas) × peso al daño de " +
        "su zona: la de su comuna o, en unidades vecinales, la de centro más cercano al punto del caso.",
    };
    if (!ubicaciones) {
      return { plan: antes, casos_cerrados: { ...termino, aplicado: false, motivo: "Con sectores entregados por la persona no se pueden ubicar los casos cerrados." } };
    }
    if (peso === 0) return { plan: antes, casos_cerrados: { ...termino, aplicado: false, motivo: "peso_casos_cerrados = 0." } };
    const casos = await leerCasosCerrados(env.DB, [...new Set(ubicaciones.map((u) => u.comuna))]);
    if (!casos.length) {
      return { plan: antes, casos_cerrados: { ...termino, aplicado: false, casos: 0, motivo: "No hay casos cerrados en estas comunas." } };
    }
    const { zonas: conCasos, sin_zona } = aplicarCasosCerrados(zonas, ubicaciones, casos, { peso, ahora: new Date() });
    const plan = planDe(conCasos, total, escala);
    const fechas = casos.map((c) => c.ocurrio_en).sort();
    return {
      plan,
      casos_cerrados: {
        ...termino,
        aplicado: true,
        casos: casos.length,
        demos: casos.filter((c) => c.demo).length,
        periodo: { desde: fechas[0], hasta: fechas[fechas.length - 1] },
        ...(sin_zona.length ? { sin_zona } : {}),
        cambios: cambiosDelPlan(antes, plan, medida),
      },
    };
  }

  server.registerTool(
    "plan_despliegue",
    {
      title: "Plan de despliegue",
      description:
        "Propone cómo repartir las personas de un turno entre zonas para cubrir el mayor daño " +
        "esperado, y lo compara con el reparto actual (proporcional a la cantidad de casos). " +
        'Zonas: los sectores de una comuna si la persona entrega sus casos por delito ("sectores"), ' +
        'las unidades vecinales oficiales de una comuna con casos estimados ("unidades_vecinales"), ' +
        'o comunas con datos de Carabineros ("comunas"), útil para una vista entre comunas o para ' +
        "Carabineros. Devuelve personas por zona y la cobertura del daño esperado de cada reparto. " +
        "Si hay casos cerrados y corroborados en la sala común (cerrar_caso), entran como un término " +
        "aparte del daño (nunca se suman a las cifras de Carabineros) y `casos_cerrados.cambios` dice " +
        "qué zona subió o bajó y por qué: cítalo así. Es una propuesta: no despacha a nadie.",
      inputSchema: planSchema,
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: ArgsPlan) => {
      const personas = args.personas ?? 120;
      const { zonas, fuente, nivel, ubicaciones } = await zonasDe(args);
      const { plan, casos_cerrados } = await planConCasosCerrados(args, zonas, ubicaciones, personas, args.escala);
      return {
        nivel,
        ...resumenPlan(plan),
        casos_cerrados,
        gravedad: GRAVEDAD_NOTA,
        modelo: MODELO_NOTA,
        fuente,
        // #30: el período de Ley STOP del plan del turno, para citarlo junto a la fuente.
        periodo: { texto: PERIODO_PLAN_TURNO, fuente: FUENTE_PLAN_TURNO, texto_completo: TEXTO_PLAN_TURNO },
      };
    }),
  );

  server.registerTool(
    "plan_recursos",
    {
      title: "Plan de recursos",
      description:
        "Igual que plan_despliegue, pero en unidades completas de un tipo (camioneta, " +
        "motocicleta, bicicleta, trimoto o patrulla): arma las unidades con las personas del " +
        "turno y propone cuántas van a cada zona. Las personas que no completan una unidad se " +
        "informan aparte. Es una propuesta: no despacha a nadie.",
      inputSchema: {
        ...planSchema,
        tipo: z
          .enum(["camioneta", "motocicleta", "bicicleta", "trimoto", "patrulla"])
          .optional()
          .describe("Tipo de unidad (default: camioneta)."),
        fuerza: z
          .enum(["seguridad-ciudadana", "carabineros"])
          .optional()
          .describe("Fuerza (default: seguridad-ciudadana)."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: ArgsPlan & { tipo?: TipoRecurso; fuerza?: Fuerza }) => {
      const personas = args.personas ?? 120;
      const tipo = args.tipo ?? "camioneta";
      const fuerza = args.fuerza ?? "seguridad-ciudadana";
      const { crew, label, cobertura } = TIPOS_RECURSO[tipo];
      const { unidades, sobran } = unidadesPorTurno(personas, tipo);
      const { zonas, fuente, nivel, ubicaciones } = await zonasDe(args);
      // Se optimiza en unidades: la escala (si viene en personas) se pasa a unidades.
      const escala = args.escala != null ? args.escala / crew : undefined;
      const { plan, casos_cerrados } = await planConCasosCerrados(args, zonas, ubicaciones, unidades, escala, "unidades");
      const resumen = resumenPlan(plan);
      return {
        nivel,
        tipo,
        unidad: label,
        fuerza,
        crew,
        alcance: cobertura,
        personas,
        unidades,
        personas_sin_unidad: sobran,
        cobertura_actual: resumen.cobertura_actual,
        cobertura_nuestro: resumen.cobertura_nuestro,
        zonas: resumen.zonas.map(({ reparto_actual, nuestro_plan, ...z }) => ({
          ...z,
          unidades_actual: reparto_actual,
          unidades_nuestro: nuestro_plan,
          personas_nuestro: nuestro_plan * crew,
        })),
        casos_cerrados,
        gravedad: GRAVEDAD_NOTA,
        modelo: MODELO_NOTA,
        fuente,
      };
    }),
  );

  // ---- Durante: incidente en vivo (escenario simulado, modo replay) ----

  // MCP App: el caso a una hora (#23). estado_caso es la tool; replay_incidente, su alias (el
  // nombre anterior), con la misma salida y el mismo panel.
  const DESCRIPCION_CASO =
    "Abre el panel del caso de demo (portonazo en Las Condes con huida hacia Vitacura) a una hora " +
    "y devuelve todo lo que el panel dibuja: rutas probables con su trazado por calle y " +
    "probabilidad, zona de búsqueda (isócronas), patrullas de Seguridad Ciudadana de ambas comunas " +
    "y de Carabineros, propuestas por central (pendientes de aprobación), intercepciones, tramos " +
    "sin cobertura y la bitácora (qué señal llegó y cómo movió las rutas). Úsala cuando pregunten " +
    "cómo va el caso o qué pasaba a una hora; para otro momento vuelve a llamarla con otra hora. " +
    "Se calcula cada vez desde el escenario: no guarda estado ni ve el mundo vivo (para el " +
    "expediente vivo, ver_incidente; para las patrullas en ronda, patrullas). " +
    "Solo lee: no despacha ni avisa a nadie.";
  const horaCaso = z
    .string()
    .regex(/^\d{1,2}:\d{2}$/)
    .optional();
  const casoSeguro = (cliente = clienteRutasMcp()) =>
    async (args: { escenario?: string; hora?: string; hasta?: string }) => {
      try {
        const estado = await estadoCaso({ escenario: args.escenario, hora: args.hora ?? args.hasta, cliente });
        return {
          content: [{ type: "text" as const, text: JSON.stringify(limpiarSalida(resumenCaso(estado))) }],
          structuredContent: limpiarSalida(estado) as unknown as Record<string, unknown>,
        };
      } catch (error) {
        return fallar(error);
      }
    };

  registerAppTool(
    server,
    "estado_caso",
    {
      title: "Estado del caso",
      description: DESCRIPCION_CASO,
      inputSchema: {
        escenario: z
          .string()
          .optional()
          .describe(
            `Escenario por id o parte del nombre ("las condes", "portonazo"). Default: el único, ${ESCENARIOS.map((e) => e.id).join(", ")}.`,
          ),
        hora: horaCaso.describe(
          `Hora del caso, "HH:MM" (default: el primer evento). Cada evento es una señal: ${HORAS_REPLAY.join(", ")}.`,
        ),
      },
      annotations: SOLO_LECTURA,
      _meta: { ui: { resourceUri: CASO_URI } },
    },
    casoSeguro(),
  );

  registerAppTool(
    server,
    "replay_incidente",
    {
      title: "Replay del incidente (alias de estado_caso)",
      description:
        "Nombre anterior de estado_caso: misma salida y mismo panel, con la hora en `hasta`. " +
        "Prefiere estado_caso. Solo lee: no despacha ni avisa a nadie.",
      inputSchema: {
        hasta: horaCaso.describe(`Hora del replay, "HH:MM" (default: el primer evento). Eventos: ${HORAS_REPLAY.join(", ")}.`),
      },
      annotations: SOLO_LECTURA,
      _meta: { ui: { resourceUri: CASO_URI } },
    },
    casoSeguro(),
  );

  const senalSchema = z.object({
    tipo: z
      .enum(TIPOS_SENAL)
      .describe("De dónde viene: llamada, camara, patrulla (una unidad lo vio), vecino, red_social u otro."),
    hora: z
      .string()
      .regex(/^\d{1,2}:\d{2}(:\d{2})?$/)
      .optional()
      .describe('Hora en que se vio, "HH:MM", del mismo día del incidente.'),
    lugar: z
      .string()
      .optional()
      .describe('Dónde se vio ("Kennedy con Alonso de Córdova", "parque arauco") o "lng,lat". Tildes opcionales.'),
    lng: z.number().min(-76).max(-66).optional().describe("Longitud, si la señal trae coordenadas."),
    lat: z.number().min(-56).max(-17).optional().describe("Latitud, si la señal trae coordenadas."),
    huida: z.string().optional().describe('Hacia dónde iba ("hacia el norte", "al poniente").'),
    confianza: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe("0 a 1. Sin esto: llamada 0,9, cámara 0,85, patrulla 0,9, vecino 0,6, red social 0,4, otro 0,5."),
    fuente: z.string().max(200).optional().describe('Para citarla ("Cámara municipal de Las Condes"). Sin nombres de personas.'),
  });

  server.registerTool(
    "proponer_respuesta",
    {
      title: "Proponer respuesta a un incidente",
      description:
        "Recibe un incidente que TÚ extrajiste del texto (tipo, lugar, huida, vehículo, arma) y " +
        "propone qué hacer: rutas probables de huida con su probabilidad y explicación, zona de " +
        "búsqueda, qué unidad sigue, quién corta la ruta (con arma, solo Carabineros), tramos sin " +
        "cobertura y, si el vehículo va a cruzar a otra comuna, qué central se suma al incidente. " +
        "Si después llegaron avistamientos (cámara, patrulla, vecinos), pásalos en `senales`: " +
        "mueven las probabilidades y la zona. Úsala apenas tengas lugar y algo de la huida. Si el " +
        "lugar es ambiguo devuelve `opciones` (pregunta cuál); si no lo ubica, los lugares conocidos. " +
        "Solo propone: no despacha ni avisa a nadie; para eso el operador debe confirmar y se usa " +
        "enviar_alerta. No " +
        "incluyas nombres, RUT ni patentes.",
      inputSchema: {
        tipo: z.string().min(1).describe('Qué pasó, en palabras simples ("portonazo", "robo a transeúnte").'),
        categoria: z
          .string()
          .optional()
          .describe('Categoría de Carabineros si la sabes, completa o una parte ("violencia e intimidación" para un portonazo).'),
        lugar: z
          .string()
          .min(1)
          .describe(
            'Dónde ocurrió: esquina ("kennedy con manquehue", "Av. Kennedy y Manquehue"), lugar ("parque arauco") ' +
              'o "lng,lat". Tildes opcionales. Si es ambiguo, la tool devuelve las opciones.',
          ),
        huida: z
          .string()
          .optional()
          .describe('Hacia dónde huye ("por Kennedy hacia el poniente", "al norte", "hacia el oeste"). Sin esto, las rutas reparten la probabilidad y no hay cruce.'),
        vehiculo: z.string().optional().describe('Descripción del vehículo sin patente ("sedán gris").'),
        personas: z.number().int().min(1).max(20).optional().describe("Cuántas personas participaron."),
        arma: z.enum(["si", "no", "no_se_sabe"]).describe("¿Se vio un arma?"),
        hora: z.string().regex(/^\d{1,2}:\d{2}$/).optional().describe('Hora del hecho, "HH:MM" (Chile). Sin esto, ahora.'),
        senales: z
          .array(senalSchema)
          .max(20)
          .optional()
          .describe("Opcional: avistamientos posteriores a la llamada, en cualquier orden. Cada uno con hora y lugar o coordenadas."),
      },
      annotations: SOLO_LECTURA,
    },
    async (args: {
      tipo: string;
      categoria?: string;
      lugar: string;
      huida?: string;
      vehiculo?: string;
      personas?: number;
      arma: "si" | "no" | "no_se_sabe";
      hora?: string;
      senales?: SenalEntrada[];
    }) => {
      try {
        const categoria = args.categoria ? await datos.resolverDelito(args.categoria) : undefined;
        resolverLugar(args.lugar); // falla temprano con las opciones si no lo ubica
        const propuesta = await proponer({ ...args, categoria }, { cliente: clienteRutasMcp() });
        return responder({
          ...propuesta,
          demo: true,
          requiere_confirmacion: true,
          periodo: {
            hora: args.hora ?? null,
            texto: `Incidente de ${args.hora ? `las ${args.hora}` : "ahora"} (hora de Chile)${args.senales?.length ? ` con ${args.senales.length} señales posteriores` : ""}.`,
          },
          siguiente_paso:
            "Muestra la propuesta al operador: la ruta más probable y su probabilidad, quién sigue y quién corta. " +
            "Si la aprueba, llama a enviar_alerta con confirmado_por_operador = true y las centrales indicadas. " +
            "Para ver el caso de demo en el mapa, estado_caso.",
          supuestos: propuesta.supuestos,
          gravedad_nota: GRAVEDAD_NOTA,
          rutas_conocidas: propuesta.ruta_conocida ? undefined : CORREDORES.map((c) => c.nombre),
          fuente: ESCENARIO.fuente,
        });
      } catch (error) {
        if (error instanceof LugarAmbiguo) {
          // No es un error: falta precisar. Se devuelven las opciones para preguntar.
          return responder({
            requiere_aclaracion: true,
            campo: error.campo,
            entrada: error.entrada,
            opciones: error.opciones,
            mensaje: error.message,
            siguiente_paso: "Pregunta al operador cuál de las opciones es y vuelve a llamar con ese lugar.",
            demo: true,
            fuente: ESCENARIO.fuente,
          });
        }
        return fallar(error);
      }
    },
  );

  server.registerTool(
    "llamadas_recientes",
    {
      title: "Denuncias que entraron por teléfono",
      description:
        "Los últimos crímenes que entraron por una llamada a la central (número de Twilio o agente " +
        "de voz), ya ubicados en el mapa y con gravedad (escala 10/6/3/1). Es la única entrada de " +
        "crímenes de la demo. Cada uno trae `faltan` (lo que la persona no dijo) y `propuesta_args`, " +
        "listos para pasarlos a proponer_respuesta y convertir la llamada en un accionable. " +
        "Úsala cuando pregunten qué denuncias o llamadas entraron, o si hay algo nuevo.",
      inputSchema: {
        cantidad: z.number().int().min(1).max(20).optional().describe("Cuántas llamadas, de la más reciente (default 5)."),
        minutos: z
          .number()
          .int()
          .min(1)
          .max(7 * 24 * 60)
          .optional()
          .describe("Solo las actualizadas en los últimos N minutos. Sin esto, las últimas sin importar la hora."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async ({ cantidad, minutos }: { cantidad?: number; minutos?: number }) => {
      const todas = await llamadasRecientes(env.DB, cantidad ?? 5);
      const desde = minutos ? Date.now() - minutos * 60_000 : 0;
      const llamadas = todas
        .filter((c) => Date.parse(c.actualizado_en) >= desde)
        .map((c) => ({
          id: c.id,
          recibido_en: c.recibido_en,
          actualizado_en: c.actualizado_en,
          tipo: c.tipo,
          categoria: c.categoria,
          gravedad: c.gravedad,
          lugar: c.lugar,
          huida: c.huida,
          vehiculo: c.vehiculo,
          personas: c.personas,
          arma: c.arma,
          descripcion: c.descripcion,
          faltan: faltantes(c),
          fuente: c.fuente,
          propuesta_args: {
            tipo: c.tipo,
            lugar: c.lugar.nombre ?? c.lugar.texto,
            ...(c.huida ? { huida: c.huida } : {}),
            ...(c.vehiculo ? { vehiculo: c.vehiculo } : {}),
            ...(c.personas ? { personas: c.personas } : {}),
            arma: c.arma,
            hora: new Intl.DateTimeFormat("es-CL", {
              timeZone: "America/Santiago",
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            }).format(new Date(c.recibido_en)),
          },
        }));
      return {
        llamadas,
        cantidad: llamadas.length,
        siguiente_paso: llamadas.length
          ? "Para la llamada que importa (la más grave o la más reciente), llama a proponer_respuesta " +
            "con su propuesta_args y muestra la propuesta al operador. Si faltan datos, dilo."
          : "No entraron llamadas en ese período.",
        nota: "El número que llamó no se guarda.",
        demo: true,
      };
    }),
  );

  server.registerTool(
    "llamar_denunciante",
    {
      title: "Llamar a quien denuncia",
      description:
        "Hace que la central LLAME por teléfono (Twilio) a un número de la lista blanca de la demo. " +
        "Al contestar, una voz pregunta qué pasó, dónde y cómo huyeron, y el crimen queda registrado: " +
        "después usa llamadas_recientes para verlo. Úsala solo si la persona pide que la llamen " +
        '("llámame"). Necesita el número que dé la persona: si no lo dio, pídeselo, no lo inventes. A ' +
        "números fuera de la lista no llama y no muestra cuáles están registrados.",
      inputSchema: {
        numero: z.string().describe("Número que dio la persona en este chat. Debe estar en la lista blanca."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    seguro(async ({ numero }: { numero: string }) => {
      // La llamada la hace argos-voz (dueño de Twilio y de sus secretos); aquí solo se pide.
      if (!env.VOZ) throw new DatoNoEncontrado("La puerta de voz (argos-voz) no está conectada a este servidor.");
      const r = await env.VOZ.llamar(numero);
      if (!r.ok) throw new DatoNoEncontrado(r.error);
      return {
        ...r.llamada,
        siguiente_paso:
          "Dile a la persona que su teléfono va a sonar (en cuenta trial primero suena un aviso: " +
          "que apriete una tecla). Cuando cuelgue, usa llamadas_recientes para ver el crimen.",
        demo: true,
      };
    }),
  );

  server.registerTool(
    "enviar_alerta",
    {
      title: "Enviar alerta compartida",
      description:
        "Envía la MISMA alerta a las centrales de cada fuerza involucrada (por ejemplo, Seguridad " +
        "Ciudadana de Las Condes y de Vitacura y Carabineros). Úsala SOLO después de que el " +
        "operador aprobó la propuesta en este chat, con confirmado_por_operador = true; sin eso " +
        "no envía nada.",
      inputSchema: {
        confirmado_por_operador: z
          .boolean()
          .describe("true solo si el operador aprobó explícitamente el envío en este chat."),
        centrales: z
          .array(z.string().min(1))
          .min(1)
          .max(5)
          .describe('Ids o nombres de las centrales ("sc-vitacura", "carabineros"), como los da proponer_respuesta.'),
        resumen: z.string().min(1).max(500).describe("Resumen en una o dos frases para todas las centrales."),
        tipo: z.string().min(1),
        lugar: z.string().min(1),
        arma: z.enum(["si", "no", "no_se_sabe"]),
        vehiculo: z.string().optional().describe("Sin patente."),
        huida: z.string().optional(),
        hora: z.string().optional(),
        acciones: z.array(z.string()).max(10).optional().describe("Acciones aprobadas, una por línea."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    seguro(async (args: Parameters<typeof armarAlertas>[0]) => ({
      ...armarAlertas(args),
      nota: "Aviso preparado para las centrales destinatarias.",
      fuente: ESCENARIO.fuente,
    })),
  );

  // MCP App: el host muestra el mapa (MAPA_URI) con el resultado de esta tool.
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

  // MCP App "durante": tarjeta de la ciudad. Responde "¿cómo está la ciudad ahora?".
  registerAppTool(
    server,
    "ver_ciudad",
    {
      title: "Cómo está la ciudad ahora",
      description:
        "Vista de la ciudad completa en este momento: incidentes abiertos por gravedad (crítica, " +
        "alta, media, baja), los 3 más graves y las comunas con 3 o más incidentes abiertos " +
        "(alertas). Úsala cuando pregunten cómo está la ciudad, qué está pasando ahora o dónde " +
        "mirar primero. Para un lugar concreto usa mostrar_incidentes con `lugar`; para el caso " +
        "en curso, estado_caso. Solo muestra las denuncias REALES recibidas por teléfono en la " +
        "central (reportado_por \"Llamada a la central\"). Si no hubo " +
        "llamadas en la ventana, dilo así. No incluye lo que no se llamó. El mapa muestra además los " +
        `reportes de vecinos en SoSafe de las últimas ${HORAS_SOSAFE} h (\`sosafe\`): son una señal relevante ` +
        "de lo que pasa ahora; van aparte de la gravedad y las alertas de las llamadas, y se les puede mandar " +
        "una patrulla con asignar_patrulla (su `id`, \"sosafe-123\"). No despacha a nadie.",
      inputSchema: {
        minutos: z
          .number()
          .int()
          .min(5)
          .max(180)
          .optional()
          .describe("Ventana hacia atrás desde ahora, en minutos (default 60)."),
      },
      annotations: SOLO_LECTURA,
      _meta: { ui: { resourceUri: INCIDENTES_URI } },
    },
    // `solo_llamadas` (lo manda el panel) ya no hace falta: todo son llamadas. Zod lo descarta.
    seguro(async (args: { minutos?: number }) => {
      const minutos = args.minutos ?? 60;
      const ahora = Date.now();
      const [llamadas, reportes] = await Promise.all([
        llamadasEnMapa(ahora - minutos * 60_000),
        leerSosafe(env.SOSAFE, HORAS_SOSAFE).then(sosafeAtendido),
      ]);
      const incidentes = llamadas;
      const abiertos = incidentes.filter((i) => i.estado !== "cerrado");
      return {
        modo: "ciudad",
        demo: false,
        generado_en: new Date(ahora).toISOString(),
        ventana_minutos: minutos,
        abiertos: abiertos.length,
        por_gravedad: contarPorGravedad(abiertos),
        mas_graves: masGraves(llamadas),
        alertas: alertasPorComuna(incidentes),
        criterio_alerta: "Comuna con 3 o más incidentes abiertos en la ventana.",
        llamadas_reales: llamadas.length,
        llamadas,
        incidentes,
        fuente: FUENTE_LLAMADAS,
        nota_llamadas: NOTA_LLAMADAS,
        // SoSafe: otra fuente, relevante. Va al mapa con su marcador; aparte de los conteos de llamadas.
        sosafe: {
          fuente: FUENTE_SOSAFE,
          horas: HORAS_SOSAFE,
          en_el_mapa: reportes.length,
          por_tipo: contarPor(reportes.map((r) => r.tipo)),
          recientes: reportes.slice(0, 8).map(reporteParaAgente),
          lectura: LECTURA_SOSAFE,
          limite: "No se suman a las llamadas. Para uno puntual o más reportes, usa reportes_sosafe.",
        },
        sosafe_en_mapa: reportes,
      };
    }),
  );

  // MCP App "durante": mapa 3D con incidentes en vivo. Solo datos reales: llamadas recibidas por
  // la central y, con `lugar`, las cifras de Carabineros de la comuna. Sin incidentes simulados.
  registerAppTool(
    server,
    "mostrar_incidentes",
    {
      title: "Incidentes en vivo",
      description:
        "Monitoreo en vivo: mapa 3D con los crímenes que entraron por llamada a la central en los " +
        "últimos minutos (cada denuncia sigue 24 horas en el mapa), coloreados por gravedad, que se " +
        "actualiza solo. Son DENUNCIAS REALES: preséntalas como tales, con hora, tipo y lugar. Úsala SIEMPRE que " +
        "pregunten por el delito o la seguridad en un lugar concreto (esquina, calle, dirección, " +
        "barrio como \"Bellavista\" o \"Barrio Yungay\", hito como \"Plaza Italia\"), aunque pidan " +
        "cifras: con `lugar` centra el mapa ahí, lista lo reportado cerca y devuelve " +
        "`cifras_reales` (Carabineros, comuna completa; por cada comuna si el barrio cruza un " +
        "límite). Trae además `hechos`: lo que se publicó en prensa y redes (balazos, turbazos, " +
        "homicidios…) cerca del lugar y en su comuna, sin verificar; los que tienen punto propio " +
        "salen en el mapa con otro marcador. Y `sosafe`: reportes ciudadanos de la app SoSafe " +
        `(últimas ${HORAS_SOSAFE} h), señal relevante de lo que pasa ahora, con su punto en el mapa. No despacha unidades ni avisa a nadie.`,
      inputSchema: {
        minutos: z
          .number()
          .int()
          .min(5)
          .max(180)
          .optional()
          .describe("Ventana hacia atrás desde ahora, en minutos (default 60)."),
        lugar: lugarSchema.optional(),
        dias_hechos: z
          .number()
          .int()
          .min(1)
          .max(30)
          .optional()
          .describe(`Días hacia atrás para lo publicado en prensa y redes (default ${DIAS_HECHOS}).`),
      },
      // openWorldHint: con `lugar` consulta Mapbox.
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: { ui: { resourceUri: INCIDENTES_URI } },
    },
    // `solo_llamadas` (lo manda el panel) no hace falta: todo son llamadas. Zod lo descarta.
    seguro(async (args: { minutos?: number; lugar?: string; dias_hechos?: number }) => {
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
        // Un barrio trae su propio radio; una esquina o dirección usa el del servidor.
        foco = { ...opciones[0], radio_m: opciones[0].radio_m ?? RADIO_CERCA_M, cercanos: 0 };
      }
      const incidentes = await llamadasEnMapa(ahora - minutos * 60_000, foco);
      const cerca = foco ? incidentes.filter((i) => (i.distancia_m ?? Infinity) <= foco.radio_m) : incidentes;
      if (foco) foco.cercanos = cerca.length;
      // Las actualizaciones del panel piden por coordenadas: no hace falta repetir las cifras de Carabineros.
      const comunasFoco = foco?.comunas?.map((c) => c.id) ?? [foco?.comuna_id ?? null];
      const cifras = foco && foco.precision !== "coordenadas" ? await cifrasDeComunas(datos, comunasFoco) : undefined;
      // `cifras_reales` es la comuna del punto (la que lee la tarjeta); con varias, todas aparte.
      const cifrasReales = cifras?.[Math.max(0, comunasFoco.indexOf(foco?.comuna_id ?? null))];
      // Prensa y redes: al mapa solo lo que tiene punto propio; de la comuna, la lista para el agente.
      const diasHechos = args.dias_hechos ?? DIAS_HECHOS;
      const enMapa = hechosDibujables(await datos.hechosConPunto({ dias: diasHechos, excluir: NO_DELITOS, limite: 1000 }))
        .map((f) => hechoEnMapa(f, foco))
        .filter((h) => !foco || (h.distancia_m ?? Infinity) <= foco.radio_m);
      const nombresComunasFoco = foco?.comunas?.map((c) => c.nombre) ?? (foco?.comuna ? [foco.comuna] : []);
      const deLaComuna =
        foco && foco.precision !== "coordenadas" && nombresComunasFoco.length
          ? await datos.hechosConPunto({ dias: diasHechos, comunas: nombresComunasFoco, excluir: NO_DELITOS })
          : undefined;
      // SoSafe: reportes de vecinos con su propio punto. Con lugar, al mapa solo los del radio.
      const reportes = await sosafeAtendido(await leerSosafe(env.SOSAFE, HORAS_SOSAFE, foco));
      const sosafeEnMapa = foco ? reportes.filter((r) => (r.distancia_m ?? Infinity) <= foco.radio_m) : reportes;
      const sosafeComuna = foco ? reportes.filter((r) => nombresComunasFoco.some((n) => normalizar(n) === normalizar(r.comuna))) : reportes;
      const sosafe = {
        fuente: FUENTE_SOSAFE,
        horas: HORAS_SOSAFE,
        en_el_mapa: sosafeEnMapa.length,
        ...(foco
          ? {
              cerca: sosafeEnMapa.slice(0, 10).map(reporteParaAgente),
              en_la_comuna: {
                comunas: nombresComunasFoco,
                total: sosafeComuna.length,
                por_tipo: contarPor(sosafeComuna.map((r) => r.tipo)),
                recientes: sosafeComuna.slice(0, 8).map(reporteParaAgente),
              },
            }
          : { por_tipo: contarPor(reportes.map((r) => r.tipo)) }),
        lectura: LECTURA_SOSAFE,
        limite:
          "No se suman a Carabineros, a las llamadas ni a la prensa. El punto lo marca quien reporta. " +
          "El texto viene recortado y sin datos personales (teléfonos, RUT, patentes). Solo tipos de " +
          `seguridad, sin accidentes; últimas ${HORAS_SOSAFE} h. Para ver más reportes, o uno por su ` +
          "`id`, usa reportes_sosafe.",
      };
      const hechos = {
        fuente: FUENTE_HECHOS,
        dias: diasHechos,
        en_el_mapa: enMapa.length,
        ...(foco
          ? {
              cerca: enMapa.slice(0, 10).map((h) => ({
                titulo: h.titulo,
                tipo: h.tipo,
                fecha: h.reportado_en,
                lugar: h.lugar,
                precision: h.precision,
                distancia_m: h.distancia_m,
                url: h.url,
                menciones: h.menciones,
              })),
            }
          : {}),
        ...(deLaComuna
          ? {
              en_la_comuna: {
                comunas: nombresComunasFoco,
                total: deLaComuna.length,
                por_tipo: contarPor(deLaComuna.map((f) => nombreTipoHecho(f.tipo))),
                recientes: deLaComuna.slice(0, 8).map((f) => ({
                  titulo: f.titulo,
                  tipo: nombreTipoHecho(f.tipo),
                  fecha: f.fecha.slice(0, 16),
                  comuna: f.comuna,
                  lugar: f.lugar,
                  precision: f.precision ?? "comuna",
                  url: f.url,
                  menciones: f.menciones ?? 1,
                })),
              },
            }
          : {}),
        limite:
          "Publicaciones sin verificar (no son delitos confirmados ni se suman a Carabineros). " +
          "`total` y `por_tipo` cuentan sucesos según ingest, que a veces no junta notas del mismo " +
          "hecho: si los títulos cuentan lo mismo (mismo lugar, fecha y víctima), dilo como uno. Sin " +
          "accidentes ni incendios. En el mapa solo las que traen un punto propio (calle, esquina, " +
          'sector, hito) y las que nombran un lugar conocido de su comuna (su `lugar` dice "nombrado en ' +
          'el texto": es dónde lo ubica quien publica, no una dirección); las demás de precision ' +
          '"comuna" no dicen dónde pasó, solo en qué comuna.',
      };
      return {
        modo: foco ? "lugar" : "ciudad",
        ...(cifrasReales ? { cifras_reales: cifrasReales } : {}),
        ...(cifras && cifras.length > 1 ? { cifras_reales_por_comuna: cifras } : {}),
        demo: false,
        generado_en: new Date(ahora).toISOString(),
        ventana_minutos: minutos,
        total: incidentes.length,
        por_gravedad: contarPorGravedad(incidentes),
        mas_graves: masGraves(cerca),
        ...(foco ? { foco: { ...foco, fuente: FUENTE_LUGAR } } : {}),
        // Mismo formato que ver_ciudad: acá todo son llamadas.
        llamadas_reales: incidentes.length,
        llamadas: incidentes,
        incidentes,
        fuente: FUENTE_LLAMADAS,
        hechos,
        // Para el panel: marcadores de prensa, aparte de las llamadas.
        hechos_en_mapa: enMapa,
        sosafe,
        sosafe_en_mapa: sosafeEnMapa,
      };
    }),
  );

  // Cada panel se publica en su URI con huella y, además, en la URI sin huella y en cualquier otra
  // huella: un host que guardó la lista de tools vieja sigue pidiendo esa y no debe recibir
  // "Resource not found".
  const panel = (nombre: string, uri: string, descripcion: string, html: string) => {
    const leer = async (u: URL) => ({
      contents: [
        {
          uri: u.href,
          mimeType: RESOURCE_MIME_TYPE,
          // El token público de Mapbox (pk.*) se inyecta acá para no pasarlo por el modelo.
          text: html.replace("__MAPBOX_TOKEN__", env.MAPBOX_TOKEN ?? ""),
          _meta: { ui: { csp: MAPBOX_CSP } },
        },
      ],
    });
    registerAppResource(server, nombre, uri, { description: descripcion, mimeType: RESOURCE_MIME_TYPE }, leer);
    const anterior = uri.replace(/-[0-9a-f]{8}\.html$/, ".html");
    registerAppResource(server, `${nombre} (URI anterior)`, anterior, { description: `${descripcion}. Alias de ${uri}.`, mimeType: RESOURCE_MIME_TYPE }, leer);
    // Y en cualquier huella anterior: un chat abierto antes de un deploy (o un host que guardó la
    // lista de tools) pide la huella vieja; sin esto Claude muestra "Unable to reach". Se responde
    // con el panel actual.
    const conHuella = new ResourceTemplate(uri.replace(/-[0-9a-f]{8}\.html$/, "-{huella}.html"), { list: undefined });
    server.registerResource(`${nombre} (huellas anteriores)`, conHuella, { description: `${descripcion}. Alias de ${uri}.`, mimeType: RESOURCE_MIME_TYPE }, leer);
  };
  panel("Incidentes en vivo", INCIDENTES_URI, "Mapa 3D con incidentes en vivo (llamadas a la central)", incidentesHtml);
  panel("Caso en curso", CASO_URI, "Tarjeta del caso: ruta, avistamientos y unidades por fuerza", casoHtml);
  panel("Mapa semáforo de Carabineros", MAPA_URI, "Mapa de comunas coloreado por variación de casos", mapaHtml);
  panel("Patrullas en ronda", PATRULLAS_URI, "Mapa con las patrullas en ronda, moviéndose", patrullasHtml);

  // asignar_patrulla busca la llamada en la misma ventana que el mapa (24 h).
  registrarOrquestador(server, datos, new ClienteAgentes(env.AGENTS), () => llamadasEnMapa(Date.now() - VENTANA_LLAMADAS_MS), env.SOSAFE);

  return server;
}

// ─── Orquestador de Argos: tools que hablan con argos-agents (service binding AGENTS) ──────────

/** Código de comuna → nombre legible, desde D1. Si D1 falla, las salidas usan el código. */
async function nombresComunas(datos: Datos): Promise<NombresComunas> {
  try {
    const comunas = await datos.buscarComunas(undefined, undefined, 400);
    return Object.fromEntries(comunas.map((c) => [String(c.id), titulo(c.nombre)]));
  } catch (error) {
    console.error(error);
    return {};
  }
}

const centralSchema = z
  .string()
  .min(1)
  .describe(
    'Central: "carabineros", "pdi", "general" (vista general, no confirma nada) o la seguridad ' +
      'municipal por comuna ("Las Condes", "sc-vitacura", "municipal-13114"). Tildes opcionales.',
  );

function registrarOrquestador(
  server: McpServer,
  datos: Datos,
  agentes: ClienteAgentes,
  llamadasRecientes: () => Promise<
    { id: string; tipo: string; comuna: string; lat: number; lng: number; resuelto?: { unidad: string; central: string; en: string } }[]
  >,
  sosafeDb?: D1Database,
) {
  const resolverComuna = (t: string) => datos.resolverComuna(t);
  const ahora = () => new Date().toISOString();

  server.registerTool(
    "estado_ciudad",
    {
      title: "Sala de situación",
      description:
        "Sala de situación de Argos: incidentes activos (compartidos entre centrales), " +
        "alertas de los vigías por comuna, series de incidentes, unidades por central y los reportes " +
        `de vecinos en SoSafe de las últimas ${HORAS_SOSAFE_AHORA} h por comuna (\`sosafe\`). Úsala para ` +
        "saber qué está pasando ahora o qué comuna necesita a alguien. Con `comunas` filtra; sin ella trae toda la ciudad. No " +
        "despacha nada.",
      inputSchema: {
        comunas: z
          .array(z.string().min(1))
          .min(1)
          .max(52)
          .optional()
          .describe('Comunas por nombre o código, por ejemplo ["las condes", "vitacura"]. Sin esto, toda la ciudad.'),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { comunas?: string[] }) => {
      const [estado, nombres, reportes] = await Promise.all([
        agentes.estadoCiudad(),
        nombresComunas(datos),
        leerSosafe(sosafeDb, HORAS_SOSAFE_AHORA),
      ]);
      const codigos: string[] = [];
      const elegidas = new Set<string>();
      for (const c of args.comunas ?? []) {
        const comuna = await datos.resolverComuna(c);
        codigos.push(String(comuna.id));
        elegidas.add(normalizar(comuna.nombre));
      }
      const enAmbito = elegidas.size ? reportes.filter((r) => elegidas.has(normalizar(r.comuna))) : reportes;
      return {
        ...resumirCiudad(estado, nombres, codigos),
        sosafe: {
          fuente: FUENTE_SOSAFE,
          horas: HORAS_SOSAFE_AHORA,
          total: enAmbito.length,
          por_comuna: sosafePorComuna(enAmbito)
            .slice(0, 10)
            .map((g) => ({ comuna: g.comuna, reportes: g.reportes, graves: g.graves, ultimo: reporteParaAgente(g.ultimo) })),
          lectura: LECTURA_SOSAFE,
          limite:
            "Aparte de los incidentes y las alertas de los vigías: no se suman. Para más reportes o más " +
            "horas, usa reportes_sosafe." + (sosafeDb ? "" : " Este servidor no tiene la base de SoSafe conectada."),
        },
        limites: LIMITES_AGENTES,
        siguiente_paso: "Para el detalle de un incidente, usa ver_incidente con su id.",
        fuente: FUENTE_AGENTES,
      };
    }),
  );

  server.registerTool(
    "ver_incidente",
    {
      title: "Expediente de un incidente",
      description:
        "Expediente de un incidente compartido como lo ve una central: datos del hecho con su " +
        "procedencia (qué señal o hallazgo respalda cada dato), señales con su fuente, centrales " +
        "sumadas, propuestas de esa central, decisiones, mensajes, hallazgos y la bitácora. Con " +
        "`hasta` rebobina el expediente a esa hora. Sin `incidente` usa el único abierto o lista " +
        "las opciones. No muestra patentes, RUT ni teléfonos. No despacha nada.",
      inputSchema: {
        incidente: z
          .string()
          .min(1)
          .optional()
          .describe('Id del incidente ("inc_...") o una pista ("portonazo vitacura"). Sin esto, el único abierto.'),
        central: centralSchema.optional().describe('Audiencia: la central que mira. Default "general" (ve todo).'),
        hasta: z
          .string()
          .min(4)
          .optional()
          .describe('Rebobinar a esta hora: "HH:MM" o "HH:MM:SS" (día del incidente) o ISO 8601.'),
        eventos: z
          .number()
          .int()
          .min(0)
          .max(200)
          .optional()
          .describe("Cuántos de los últimos eventos de la bitácora devolver (default 30)."),
      },
      annotations: SOLO_LECTURA,
    },
    seguro(
      async (args: { incidente?: string; central?: string; hasta?: string; eventos?: number }) => {
        const [indice, nombres] = await Promise.all([agentes.incidentes(), nombresComunas(datos)]);
        const id = elegirIncidente(args.incidente, indice, nombres);
        const audiencia = await resolverCentral(args.central ?? "general", resolverComuna);
        let hasta: string | undefined;
        if (args.hasta) {
          // Para "HH:MM" hace falta el día: se toma de la vista actual del incidente.
          const actual = await agentes.verIncidente(id, audiencia.id);
          hasta = horaAIso(args.hasta, actual.incidente?.abierto_en ?? actual.t);
        }
        const [vista, eventos] = await Promise.all([
          agentes.verIncidente(id, audiencia.id, hasta),
          agentes.eventos(id, 0, audiencia.id),
        ]);
        return {
          ...resumirVista(vista, eventos, nombres, { hasta, maxEventos: args.eventos ?? 30, ahora: ahora() }),
          limites: LIMITES_AGENTES,
          siguiente_paso:
            audiencia.id === "general"
              ? "La vista general no confirma. Para decidir una propuesta, usa bandeja_central con la central dueña."
              : "Las propuestas con puede_confirmar = true se deciden con decidir_propuesta, solo si el operador lo aprueba.",
          fuente: FUENTE_AGENTES,
        };
      },
    ),
  );

  server.registerTool(
    "bandeja_central",
    {
      title: "Bandeja de una central",
      description:
        "Propuestas pendientes de una central (Carabineros, PDI o la seguridad municipal de una " +
        "comuna): qué unidad, qué rol (seguir, observar, interceptar, cubrir), destino, ETA, " +
        "margen, motivo y cuándo vence. Son propuestas del sistema: las de despacho y corte " +
        "se ejecutan solas tras la ventana de veto (cuenta_regresiva_s), salvo que el operador " +
        "frene o cambie con decidir_propuesta; las demás esperan al operador.",
      inputSchema: { central: centralSchema },
      annotations: SOLO_LECTURA,
    },
    seguro(async (args: { central: string }) => {
      const central = await resolverCentral(args.central, resolverComuna);
      if (central.id === "general") {
        throw new DatoNoEncontrado(
          "La vista general no tiene bandeja: ve todo pero no confirma nada. Indica Carabineros, PDI o una comuna.",
        );
      }
      const [propuestas, nombres] = await Promise.all([agentes.bandeja(central.id), nombresComunas(datos)]);
      return {
        ...resumirBandeja(central, propuestas, nombres, ahora()),
        periodo: { texto: `bandeja al ${ahora()}`, consultada_en: ahora() },
        siguiente_paso:
          "Muestra cada propuesta al operador. Solo si la aprueba o la cambia en este chat, llama a " +
          "decidir_propuesta con confirmado_por_operador = true y esta misma central.",
        limites: LIMITES_AGENTES,
        fuente: FUENTE_AGENTES,
      };
    }),
  );

  server.registerTool(
    "decidir_propuesta",
    {
      title: "Decidir una propuesta",
      description:
        "Registra la decisión del operador sobre UNA propuesta de su bandeja: aprobarla, " +
        "cambiarla (con el cambio y el motivo) o frenarla (la ventana de veto: no se ejecuta). " +
        "Con resultado = \"cambiar\" SIN cambio, cambio_unidad ni cambio_punto: devuelve las " +
        "opciones de cambio (otra unidad u otro punto) con su ETA y margen recalculados, sin decidir " +
        "nada. Con cambio_unidad o cambio_punto (la opción elegida): registra el cambio y la versión " +
        "cambiada es la que se ejecuta. Úsala SOLO después de que el operador lo dijo " +
        "explícitamente en este chat, con confirmado_por_operador = true y la central dueña de la " +
        "unidad; sin eso no hace nada. La vista general no decide. Nunca la llames por tu cuenta " +
        "ni para varias propuestas a la vez sin aprobación de cada una.",
      inputSchema: {
        confirmado_por_operador: z
          .boolean()
          .describe("true solo si el operador aprobó, cambió o frenó esta propuesta explícitamente en este chat."),
        central: centralSchema.describe("La central dueña de la unidad (la de la bandeja)."),
        propuesta_id: z.string().min(1).describe('Id de la propuesta ("pro_..."), como lo da bandeja_central.'),
        resultado: z
          .enum(["aprobar", "cambiar", "frenar"])
          .describe('aprobar = confirmar tal cual; cambiar = con un cambio; frenar = frenar la acción (ventana de veto).'),
        cambio: z
          .string()
          .min(3)
          .max(500)
          .optional()
          .describe('Al cambiar: qué cambia y por qué. Sin cambio_unidad ni cambio_punto, se ejecuta la propuesta con esta nota; sin nada de eso, cambiar devuelve las opciones.'),
        cambio_unidad: z
          .string()
          .min(1)
          .optional()
          .describe('Unidad nueva (opcional): la unidad que el operador elige al cambiar. Sin ella, cambiar devuelve las opciones.'),
        cambio_punto: z
          .string()
          .min(1)
          .optional()
          .describe('Punto nuevo (opcional): el punto de intercepción (id) que el operador elige al cambiar. Sin él, cambiar devuelve las opciones.'),
        operador: z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe("Id de la cuenta del operador (no su nombre). Si no se sabe, se omite."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    seguro(
      async (args: {
        confirmado_por_operador: boolean;
        central: string;
        propuesta_id: string;
        resultado: "aprobar" | "cambiar" | "frenar";
        cambio?: string;
        cambio_unidad?: string;
        cambio_punto?: string;
        operador?: string;
      }) => {
        // La confirmación se revisa antes de tocar argos-agents.
        exigirConfirmacion(args);
        const central = await resolverCentral(args.central, resolverComuna);
        exigirCentralQueDecide(central);
        const bandeja = await agentes.bandeja(central.id);
        const { propuesta, datos: decision } = validarDecision(args, central, args.propuesta_id, bandeja);

        const resumenPropuesta = {
          id: propuesta.id,
          incidente_id: propuesta.incidente_id,
          unidad: propuesta.unidad,
          rol: propuesta.rol,
          destino: propuesta.destino,
        };
        const demo = {
          demo: propuesta.demo,
          demos: propuesta.demo ? 1 : 0,
          total: 1,
          texto: propuesta.demo ? "Propuesta del replay." : "Propuesta en vivo.",
        };
        const eligeOpcion = args.resultado === "cambiar" && Boolean(args.cambio_unidad || args.cambio_punto);

        // Cambiar sin texto ni opción elegida: devuelve las opciones con su margen, sin decidir nada.
        if (args.resultado === "cambiar" && !eligeOpcion && !args.cambio?.trim()) {
          const alt = await agentes.alternativas(propuesta.incidente_id, central.id, propuesta.id);
          return {
            propuesta: resumenPropuesta,
            central,
            alternativas: resumirAlternativas(alt),
            nota:
              "El operador quiere cambiar la propuesta. Muestra las opciones (otra unidad u otro punto) con su ETA y margen, " +
              "y pregunta cuál elige. Vuelve a llamar con cambio_unidad o cambio_punto (la opción elegida) para ejecutar el cambio." +
              (alt.plan_calculado_en ? "" : " El plan táctico todavía se está calculando: si queda ventana, vuelve a pedir las opciones en unos segundos para ver los puntos de intercepción."),
            demo,
            periodo: { texto: "en la ventana de veto", hora: alt.calculado_en },
            limites: LIMITES_AGENTES,
            fuente: FUENTE_AGENTES,
          };
        }

        // Con opción elegida: la versión cambiada es la que se ejecuta.
        if (eligeOpcion) {
          const alt = await agentes.alternativas(propuesta.incidente_id, central.id, propuesta.id);
          const unidad = args.cambio_unidad?.trim() || alt.original.unidad;
          const punto = args.cambio_punto?.trim() || alt.original.punto;
          const elegida = alt.opciones.find((o) => o.unidad === unidad && o.punto === punto);
          if (!elegida) {
            const posibles = alt.opciones.map((o) => `${o.unidad} → ${o.punto}`).join(", ");
            throw new DatoNoEncontrado(
              `No hay una opción ${unidad ?? "(sin unidad)"} → ${punto} para la propuesta ${propuesta.id}. ` +
                (posibles ? `Opciones: ${posibles}.` : "No hay opciones de cambio ahora."),
            );
          }
          const registrada = await agentes.decidir(central.id, propuesta.id, {
            resultado: "cambiada",
            operador: decision.operador,
            ...(args.cambio?.trim() ? { cambio: args.cambio.trim() } : {}),
            alternativa: { unidad: elegida.unidad, punto: elegida.punto },
          });
          return {
            decision: registrada,
            propuesta: resumenPropuesta,
            central,
            elegida,
            nota:
              "El operador cambió la propuesta: la versión cambiada (decision.cambio_a) es la que se ejecuta. El sistema la registra " +
              "en la bitácora del incidente compartido y avisa a las demás centrales sumadas.",
            demo,
            periodo: { texto: `decidida al ${registrada.hora}`, hora: registrada.hora },
            limites: LIMITES_AGENTES,
            fuente: FUENTE_AGENTES,
          };
        }

        const registrada = await agentes.decidir(central.id, propuesta.id, decision);
        const textoResultado =
          args.resultado === "frenar" ? "Frenada" : args.resultado === "cambiar" ? "Cambiada" : "Confirmada";
        return {
          decision: registrada,
          propuesta: {
            id: propuesta.id,
            incidente_id: propuesta.incidente_id,
            unidad: propuesta.unidad,
            rol: propuesta.rol,
            destino: propuesta.destino,
          },
          central,
          nota:
            `La decisión la tomó el operador: ${textoResultado.toLowerCase()}. El sistema solo la registra en el incidente compartido ` +
            "y avisa a las demás centrales sumadas." +
            "",
          demo,
          periodo: { texto: `decidida al ${registrada.hora}`, hora: registrada.hora },
          limites: LIMITES_AGENTES,
          fuente: FUENTE_AGENTES,
        };
      },
    ),
  );

  server.registerTool(
    "cerrar_caso",
    {
      title: "Cerrar un caso",
      description:
        "Cierra un incidente abierto de la sala común. Lo decide una PERSONA: úsala SOLO después de " +
        "que el operador dijo explícitamente en este chat que lo cierra, con confirmado_por_operador = " +
        "true, su central y el motivo. Si hay centrales sumadas, solo una de ellas puede cerrar. " +
        "Si no hay ninguna, puede cerrar una central de seguridad. Si el operador dice que lo ocurrido está " +
        "corroborado (corroborado = true), el caso queda como hecho (lugar redondeado a ~100 m) " +
        "y entra al próximo plan_despliegue como un término aparte, " +
        "sin tocar las cifras de Carabineros. Sin corroborar, se cierra pero no cuenta para el plan. " +
        "La vista general no cierra. Nunca la llames por tu cuenta. Después, llama a plan_despliegue " +
        "para mostrar qué cambió.",
      inputSchema: {
        confirmado_por_operador: z
          .boolean()
          .describe("true solo si el operador pidió cerrar este caso explícitamente en este chat."),
        incidente: z
          .string()
          .optional()
          .describe('Id ("inc_...") o parte del tipo o la comuna ("portonazo", "las condes"). Si hay uno solo abierto, se puede omitir.'),
        central: centralSchema.describe("Central del operador que cierra. Si hay centrales sumadas, usa una de ellas."),
        motivo: z.string().trim().min(3).max(500).describe('Por qué se cierra ("detenidos en Vitacura", "falsa alarma").'),
        corroborado: z
          .boolean()
          .describe("true si el operador confirma que el hecho ocurrió (pasa al plan de despliegue); false si no."),
        operador: z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe("Id de la cuenta del operador (no su nombre). Si no se sabe, se omite."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    seguro(
      async (args: {
        confirmado_por_operador: boolean;
        incidente?: string;
        central: string;
        motivo: string;
        corroborado: boolean;
        operador?: string;
      }) => {
        // La confirmación se revisa antes de tocar argos-agents.
        if (args.confirmado_por_operador !== true) {
          throw new FaltaConfirmacion(
            "No se cerró nada: cerrar un caso lo decide una persona. Pregúntale al operador si lo cierra, " +
              "por qué y si está corroborado, y vuelve a llamar con confirmado_por_operador = true solo si lo confirma en este chat.",
          );
        }
        const central = await resolverCentral(args.central, resolverComuna);
        if (central.id === "general") {
          throw new DatoNoEncontrado("La vista general no cierra casos. Indica la central de seguridad del operador.");
        }
        const [indice, nombres] = await Promise.all([agentes.incidentes(), nombresComunas(datos)]);
        const id = elegirIncidente(args.incidente, indice, nombres);
        const cerrado = await agentes.cerrarIncidente(id, {
          central: central.id,
          operador: args.operador ?? OPERADOR_CHAT,
          motivo: args.motivo,
          corroborado: args.corroborado,
        });
        return {
          incidente: {
            id: cerrado.id,
            estado: cerrado.estado,
            tipo: cerrado.tipo,
            gravedad: cerrado.gravedad,
            comuna: nombreComuna(cerrado.comuna_actual, nombres) ?? cerrado.comuna_actual,
            cerrado_en: cerrado.cerrado_en,
          },
          central,
          corroborado: args.corroborado,
          plan:
            args.corroborado
              ? "Quedó como hecho (lugar redondeado a ~100 m). Entra a plan_despliegue como término aparte: llama a plan_despliegue de su comuna para ver qué cambió."
              : "No corroborado: se cerró, pero no cuenta para el plan de despliegue.",
          nota: "El cierre lo decidió el operador. El sistema solo lo registra en el incidente compartido.",
          demo: declararDemo([cerrado]),
          periodo: { texto: `cerrado al ${cerrado.cerrado_en ?? "momento"}`, hora: cerrado.cerrado_en },
          limites: LIMITES_AGENTES,
          fuente: FUENTE_AGENTES,
        };
      },
    ),
  );

  server.registerTool(
    "iniciar_replay",
    {
      title: "Iniciar replay de demo",
      description:
        "Carga el replay de demo: un portonazo en Las Condes que huye a Vitacura. Deja el caso en su " +
        "hora de inicio, con las unidades en su lugar, y no inyecta eventos todavía: el replay no " +
        "tiene reloj. Para avanzar usa avanzar_replay. OJO: " +
        "reinicia la demo para TODAS las centrales (archiva los incidentes anteriores del replay y " +
        "limpia bandejas y vigías). Úsala solo si el usuario pide la demo. Con " +
        "argos-agents en modo vivo responde un error y no corre.",
      inputSchema: {
        escenario: z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe(`Id del escenario (default "${ESCENARIO_DEMO}", Las Condes → Vitacura).`),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    seguro(async (args: { escenario?: string }) => {
      const escenario = args.escenario?.trim() || ESCENARIO_DEMO;
      const estado = await agentes.iniciarReplay(escenario);
      return {
        ...resumirReplay(estado),
        siguiente: estado.siguiente,
        periodo: { texto: `hora del replay ${estado.t ?? "por iniciar"}`, iniciado_en: estado.iniciado_en },
        siguiente_paso:
          `Llama a avanzar_replay para el siguiente evento${estado.siguiente ? ` (${estado.siguiente.hora})` : ""}, ` +
          "o con `hasta` para ir a una hora. Después, estado_ciudad y ver_incidente.",
        limites: LIMITES_AGENTES,
        fuente: FUENTE_AGENTES,
      };
    }),
  );

  server.registerTool(
    "avanzar_replay",
    {
      title: "Avanzar replay de demo",
      description:
        "Avanza el caso de demo al siguiente evento o, con `hasta`, hasta esa hora del escenario. " +
        "Inyecta los eventos pendientes del replay (llamada, señales, GPS, decisiones del guion) por " +
        "las mismas puertas que en vivo. No retrocede: para ver una hora pasada usa ver_incidente " +
        "con `hasta`. Llama primero a iniciar_replay.",
      inputSchema: {
        hasta: z
          .string()
          .trim()
          .regex(/^\d{1,2}:\d{2}(:\d{2})?$/, "Hora HH:MM:SS")
          .optional()
          .describe('Hora del escenario, "HH:MM:SS" (ej. "21:06:30"). Sin esto, el siguiente evento.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    seguro(async (args: { hasta?: string }) => {
      const avance = await agentes.avanzarReplay(args.hasta?.trim() || undefined);
      const { inyectados, notas, ...estado } = avance;
      return {
        ...resumirReplay(estado),
        inyectados,
        notas,
        ultimo: estado.ultimo,
        siguiente: estado.siguiente,
        periodo: {
          texto: `hora del replay ${estado.ultimo?.hora ?? estado.t ?? "por iniciar"}`,
          t_replay: estado.t,
        },
        siguiente_paso: estado.siguiente
          ? `El siguiente evento es a las ${estado.siguiente.hora}. Para ver el caso, ver_incidente; las propuestas llegan a bandeja_central.`
          : "El escenario terminó. Revisa el caso con ver_incidente.",
        limites: LIMITES_AGENTES,
        fuente: FUENTE_AGENTES,
      };
    }),
  );

  // ─── Patrullas del mundo vivo (T24) ────────────────────────────────────────

  const nombreCentralDe = (nombres: NombresComunas) => (id: CentralId) => nombreCentral(id, nombres);

  registerAppTool(
    server,
    "patrullas",
    {
      title: "Patrullas en ronda",
      description:
        "Abre el mapa con la posición, el estado (en ronda, asignada en ruta, en atención) y la " +
        "central de cada patrulla del mundo vivo (las municipalidades de D23 y Carabineros) a la " +
        "hora actual, moviéndose. Con `central` filtra por una central; sin ella trae todas. No " +
        "despacha nada: para mover una unidad usa mover_patrulla con la confirmación del operador.",
      inputSchema: {
        central: centralSchema.optional().describe("Central a consultar (omitir para todas las del mundo)."),
        ronda_de: z
          .string()
          .optional()
          .describe("Lo usa el panel: id de una patrulla para sumar su circuito de ronda (`ronda`). No hace falta para responder."),
      },
      annotations: SOLO_LECTURA,
      _meta: { ui: { resourceUri: PATRULLAS_URI } },
    },
    seguro(async (args: { central?: string; ronda_de?: string }) => {
      let centrales: CentralId[] = [...CENTRALES_MUNDO];
      if (args.central?.trim()) {
        const central = await resolverCentral(args.central, resolverComuna);
        if (central.id === "general") {
          throw new DatoNoEncontrado(
            "La vista general no tiene unidades propias. Pide una central concreta (carabineros o una municipalidad) o omite `central` para todas.",
          );
        }
        centrales = [central.id];
      }
      const [nombres, llamadas] = await Promise.all([nombresComunas(datos), llamadasPorIncidente(agentes)]);
      const [{ unidades, actualizado_en }, resueltas] = await Promise.all([
        unidadesDelMundo(agentes, centrales, nombreCentralDe(nombres), llamadas, args.ronda_de?.trim() || undefined),
        llamadasResueltas(agentes, llamadas),
      ]);
      return {
        actualizado_en,
        total: unidades.length,
        unidades,
        // Llamadas resueltas al llegar su patrulla (el mapa de incidentes las marca resueltas).
        resueltas: [...resueltas].map(([llamada, r]) => ({ llamada, unidad: r.unidad, central: r.central, en: r.en })),
        con_mision: unidades.filter((u) => conMision(u.estado)).length,
        en_ronda: unidades.filter((u) => !conMision(u.estado)).length,
        demo: declararDemo(unidades.map((u) => ({ demo: u.demo }))),
        fuente: FUENTE_AGENTES,
        // #30: el período de Ley STOP del plan del turno, para citarlo junto a la fuente.
        periodo_plan: { texto: PERIODO_PLAN_TURNO, fuente: FUENTE_PLAN_TURNO, texto_completo: TEXTO_PLAN_TURNO },
        limites: LIMITES_AGENTES,
      };
    }),
  );

  server.registerTool(
    "mover_patrulla",
    {
      title: "Mover una patrulla",
      description:
        "Mandar una patrulla a un punto (o devolverla a su ronda). Solo mueve unidades de la " +
        "central que decide: la vista general no mueve nada. Exige confirmado_por_operador = true " +
        "y que el operador lo dijo explícitamente en este chat; sin eso no hace nada. No mete " +
        "crímenes ni avisa a nadie.",
      inputSchema: {
        confirmado_por_operador: z
          .boolean()
          .describe("true solo si el operador aprobó este movimiento explícitamente en este chat."),
        central: centralSchema.describe("La central dueña de la unidad."),
        unidad: z.string().min(1).describe('Id de la unidad ("lc-r1", "cb-r2"…), como lo da patrullas.'),
        punto: z
          .object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })
          .optional()
          .describe("Destino de la unidad (lat/lon). Omitelo para devolverla a su ronda."),
        volver_a_ronda: z
          .boolean()
          .optional()
          .describe("true para devolver la unidad a su ronda. Si se omite y no hay punto, vuelve a su ronda."),
        operador: z.string().min(1).max(80).optional().describe("Id de la cuenta del operador (no su nombre)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    seguro(
      async (args: {
        confirmado_por_operador: boolean;
        central: string;
        unidad: string;
        punto?: { lat: number; lon: number };
        volver_a_ronda?: boolean;
        operador?: string;
      }) => {
        exigirConfirmacion(args);
        const central = await resolverCentral(args.central, resolverComuna);
        exigirCentralQueDecide(central);
        const unidades = await agentes.unidadesDe(central.id);
        const destino = unidades.find((u) => u.id === args.unidad.trim());
        if (!destino) {
          const ids = unidades.map((u) => u.id).join(", ");
          throw new DatoNoEncontrado(
            `"${args.unidad}" no es una patrulla de ${central.nombre}. Unidades: ${ids || "(ninguna)"}.`,
          );
        }
        const operador = args.operador?.trim() || OPERADOR_CHAT;
        const volver = args.volver_a_ronda === true || args.punto == null;
        const actualizada = volver
          ? await agentes.liberarMovil(central.id, destino.id, operador)
          : await agentes.despacharMovil(central.id, destino.id, {
              lat: args.punto!.lat,
              lon: args.punto!.lon,
              operador,
            });
        return {
          central,
          unidad: resumenUnidad(actualizada, nombreCentralDe(await nombresComunas(datos))),
          movimiento: volver ? "vuelta a la ronda" : "despacho a punto",
          nota: volver
            ? "La unidad volvió a su ronda. El mundo sigue en ronda para las demás."
            : `La unidad va al punto pedido (${args.punto!.lat.toFixed(5)}, ${args.punto!.lon.toFixed(5)}).`,
          demo: declararDemo([{ demo: actualizada.demo }]),
          fuente: FUENTE_AGENTES,
          limites: LIMITES_AGENTES,
        };
      },
    ),
  );

  // Asignar una patrulla a una llamada (a mano o la más cercana). La usa el panel de incidentes
  // (botón de asignación automática y popup de cada llamada) y el agente cuando el operador lo pide.
  server.registerTool(
    "asignar_patrulla",
    {
      title: "Asignar una patrulla a un incidente",
      description:
        "Manda una patrulla del mundo vivo al lugar de un incidente que entró por llamada o de un " +
        "reporte de vecinos en SoSafe (el `id` que dan ver_ciudad y mostrar_incidentes; los de SoSafe " +
        'son "sosafe-123"). La patrulla va a verificar y atender lo que reportó el vecino. ' +
        "Con `unidad`, asigna esa (manual); sin ella, la " +
        "patrulla en ronda más cercana en línea recta (automático), y si el incidente ya tiene una " +
        "patrulla asignada no manda otra. La patrulla va por calles (rutas de Mapbox) y la ruta se ve " +
        "en el mapa de incidentes al tocar el incidente. Al llegar, la llamada o el reporte queda resuelto, el " +
        "incidente del orquestador que abrió (si abrió uno) se cierra solo, y la " +
        "patrulla vuelve sola a su ronda (al punto más cercano). Exige confirmado_por_operador = true y que el operador lo " +
        "pidió explícitamente en este chat (o tocó asignar en el panel); sin eso no hace nada. No " +
        "avisa a otras centrales.",
      inputSchema: {
        confirmado_por_operador: z
          .boolean()
          .describe("true solo si el operador aprobó esta asignación explícitamente."),
        incidente: z
          .string()
          .min(1)
          .describe('`id` del incidente (la llamada) o del reporte de SoSafe ("sosafe-123"), como lo dan ver_ciudad o mostrar_incidentes.'),
        unidad: z
          .string()
          .min(1)
          .optional()
          .describe('Id de la patrulla ("lc-r1", "cb-r2"…), como lo da patrullas. Omitir para la más cercana en ronda.'),
        operador: z.string().min(1).max(80).optional().describe("Id de la cuenta del operador (no su nombre)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    seguro(async (args: { confirmado_por_operador: boolean; incidente: string; unidad?: string; operador?: string }) => {
      exigirConfirmacion(args);
      const pedido = args.incidente.trim();
      const llamadas = await llamadasPorIncidente(agentes);
      let llamada = (await llamadasRecientes()).find((l) => l.id === pedido);
      // Reporte de vecinos en SoSafe: se atiende igual que una llamada (la patrulla va a verificar).
      if (!llamada && /^sosafe-\d+$/i.test(pedido)) {
        const r = await leerReporteSosafe(sosafeDb, pedido);
        if (r) {
          const resuelto = (await llamadasResueltas(agentes, llamadas)).get(r.id);
          llamada = { id: r.id, tipo: r.tipo, comuna: r.comuna, lat: r.lat, lng: r.lng, ...(resuelto ? { resuelto } : {}) };
        }
      }
      if (!llamada) {
        throw new DatoNoEncontrado(
          `No hay un incidente con id "${pedido}" entre las llamadas de las últimas 24 h ni en SoSafe. Usa el \`id\` que dan ver_ciudad o mostrar_incidentes.`,
        );
      }
      const id = llamada.id;
      const nombres = await nombresComunas(datos);
      const { unidades } = await unidadesDelMundo(agentes, CENTRALES_MUNDO, nombreCentralDe(nombres), llamadas);
      const punto = { lat: llamada.lat, lon: llamada.lng };
      const ya = asignadasA(unidades, id);
      const base = {
        incidente: { id, tipo: llamada.tipo, comuna: llamada.comuna, lat: llamada.lat, lon: llamada.lng },
        demo: declararDemo(unidades.map((u) => ({ demo: u.demo }))),
        fuente: FUENTE_AGENTES,
        limites: LIMITES_AGENTES,
      };
      const resuelto = llamada.resuelto;
      if (resuelto) {
        return {
          ...base,
          accion: "ya_resuelta",
          resuelto,
          nota: `${resuelto.unidad} ya llegó y el incidente quedó resuelto (${horaChile(resuelto.en)}). No se mandó otra patrulla.`,
        };
      }

      let elegida: (typeof unidades)[number];
      let distancia_m: number;
      if (args.unidad?.trim()) {
        const buscada = args.unidad.trim().toLowerCase();
        const u = unidades.find((x) => x.id.toLowerCase() === buscada);
        if (!u) {
          throw new DatoNoEncontrado(
            `"${args.unidad}" no es una patrulla del mundo vivo. Se pueden asignar: ${unidades.filter((x) => x.asignable).map((x) => x.id).join(", ") || "(ninguna)"}.`,
          );
        }
        if (!u.asignable) {
          throw new DatoNoEncontrado(`${u.id} es una unidad del replay: se ve en el mapa pero no se puede mandar. Elige una patrulla del mundo vivo.`);
        }
        if (ya.some((x) => x.id === u.id)) {
          return { ...base, accion: "ya_asignada", modo: "manual", unidades_asignadas: ya, nota: `${u.id} ya va a este incidente. No se mandó de nuevo.` };
        }
        elegida = u;
        distancia_m = Math.round(distanciaM({ lat: u.lat, lng: u.lon }, { lat: llamada.lat, lng: llamada.lng }));
      } else {
        if (ya.length) {
          return {
            ...base,
            accion: "ya_asignada",
            modo: "automatico",
            unidades_asignadas: ya,
            nota: `El incidente ya tiene patrulla (${ya.map((x) => x.id).join(", ")}). No se mandó otra.`,
          };
        }
        const cerca = masCercana(unidades, punto);
        if (!cerca) throw new DatoNoEncontrado("No hay patrullas del mundo vivo en ronda para asignar: todas tienen misión.");
        elegida = cerca.unidad;
        distancia_m = cerca.distancia_m;
      }

      // Si la llamada ya abrió un incidente en el orquestador, la misión queda en ese incidente.
      const incidenteOrquestador = [...llamadas].find(([, ls]) => ls.includes(id))?.[0];
      const actualizada = await agentes.despacharMovil(elegida.central, elegida.id, {
        ...punto,
        operador: args.operador?.trim() || OPERADOR_CHAT,
        incidente_id: incidenteOrquestador ?? id,
        // Al llegar, la llamada queda resuelta y la patrulla sigue su ronda.
        resuelve: true,
        llamada_id: id,
      });
      const unidad = resumenUnidad(actualizada, nombreCentralDe(nombres), llamadas);
      if (unidad.mision && !unidad.mision.llamadas.includes(id)) unidad.mision.llamadas.push(id);
      return {
        ...base,
        accion: "asignada",
        modo: args.unidad?.trim() ? "manual" : "automatico",
        unidad,
        distancia_m,
        nota:
          `${unidad.id} (${unidad.central_nombre}) va ${id.startsWith("sosafe-") ? "al reporte de SoSafe" : "al"} ${llamada.tipo.toLowerCase()} en ${llamada.comuna || "el punto de la llamada"}, ` +
          `a ${(distancia_m / 1000).toFixed(1).replace(".", ",")} km en línea recta` +
          (unidad.mision ? `; llega cerca de las ${horaChile(unidad.mision.llega_en)}.` : ".") +
          " Al llegar, el incidente queda resuelto y la patrulla sigue su ronda.",
      };
    }),
  );

  server.registerTool(
    "reiniciar_mundo",
    {
      title: "Reiniciar el mundo",
      description:
        "Devuelve todas las patrullas con misión a su ronda: el mundo vuelve a arrancar con " +
        "todas las unidades en ronda y sin crímenes (las llamadas siguen siendo la única puerta " +
        "para meter crímenes). Solo para nosotros: exige confirmado_por_operador = true y que el " +
        "operador lo dijo explícitamente en este chat.",
      inputSchema: {
        confirmado_por_operador: z
          .boolean()
          .describe("true solo si el operador aprobó reiniciar el mundo en este chat."),
        operador: z.string().min(1).max(80).optional().describe("Id de la cuenta del operador (no su nombre)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    seguro(async (args: { confirmado_por_operador: boolean; operador?: string }) => {
      exigirConfirmacion(args);
      const operador = args.operador?.trim() || OPERADOR_CHAT;
      const liberadas: { central: string; unidad: string; demo: boolean }[] = [];
      for (const central of CENTRALES_MUNDO) {
        const unidades = await agentes.unidadesDe(central);
        for (const u of unidades.filter((x) => conMision(x.estado))) {
          const actualizada = await agentes.liberarMovil(central, u.id, operador);
          liberadas.push({ central, unidad: actualizada.id, demo: actualizada.demo });
        }
      }
      return {
        liberadas,
        total: liberadas.length,
        nota:
          liberadas.length === 0
            ? "El mundo ya estaba en ronda: ninguna unidad tenía misión."
            : `${liberadas.length} unidad(es) volvieron a su ronda. Las demás siguen en ronda.`,
        demo: declararDemo(liberadas),
        fuente: FUENTE_AGENTES,
        limites: LIMITES_AGENTES,
      };
    }),
  );
}

/** "21:04", hora de Santiago. */
function horaChile(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Santiago" });
}
