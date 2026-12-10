// Preguntas a Jev del orquestador: desempate de la unión y clasificación al abrir.
// Jev decide (Choice, Score, Noul); el orquestador no usa LLM.
// Todas las llamadas pasan por src/clientes/jev.ts (caché por hash: replay sin red) y traen
// reglas de respaldo deterministas. Las funciones de armado y de reglas son puras.

import { PRIORIDAD_PLAYBOOK } from "../config";
import type {
  ClasificacionIncidente,
  Gravedad,
  OrigenRespuesta,
  Prioridad,
  ResumenIncidente,
  Senal,
  TipoIncidente,
} from "../contrato";
import { TIPOS_INCIDENTE } from "../contrato";
import {
  interpretarChoice,
  interpretarNoul,
  interpretarScore,
  noul,
  preguntarJev,
  type EnvJev,
  type RespuestaJevCruda,
  type SolicitudJev,
} from "../clientes/jev";
import { horaSenal } from "./eco";
import { PARAMETROS_ORQUESTADOR } from "./parametros";
import { textoVehiculo, tipoDeSenal, type EvaluacionUnion } from "./union";

// ─── Escalas ─────────────────────────────────────────────────────────────────

/** Misma escala de gravedad que backend/ingest (POR DEFINIR D11). */
export const NIVELES_GRAVEDAD = [
  "1: molestia o desorden menor, sin víctimas",
  "2: delito contra la propiedad sin violencia",
  "3: delito con riesgo para personas o con intimidación",
  "4: violencia con lesionados o uso de armas",
  "5: riesgo vital, homicidio o evento masivo",
];

export const CRITERIOS_TIPO: Record<TipoIncidente, string> = {
  robo_vehiculo: "Robo de vehículo: portonazo, encerrona o auto robado",
  robo_telefono: "Robo o hurto de teléfono celular",
  disparos: "Disparos o balazos",
  secuestro: "Secuestro o persona retenida contra su voluntad",
  robo_sin_urgencia: "Robo sin urgencia: el autor ya no está, sin riesgo actual",
  nino_perdido: "Niño perdido",
  otro: "Otro hecho",
};

const ORDEN_PRIORIDAD: Prioridad[] = ["baja", "media", "alta", "critica", "maxima"];

// ─── Estado que ve Jev (sin datos de personas) ───────────────────────────────

/** Lo que Jev ve de una señal. Sin URL ni nombres: solo el extracto, ya sin datos personales. */
export function estadoSenal(s: Senal): Record<string, unknown> {
  return {
    texto: s.extracto,
    fuente: s.fuente,
    puerta: s.puerta,
    comuna: s.comuna ?? (s.comunas_posibles.join(" o ") || null),
    hora: horaSenal(s),
    tipo_detectado: tipoDeSenal(s),
    vehiculo: textoVehiculo(s.datos?.vehiculo),
    huida: s.datos?.huida?.punto ?? s.datos?.huida?.direccion ?? null,
  };
}

function estadoIncidente(inc: ResumenIncidente): Record<string, unknown> {
  return {
    tipo: inc.tipo,
    comuna: inc.comuna_actual,
    ultima_senal: inc.ultima_senal_en,
    vehiculo: textoVehiculo(inc.vehiculo),
    arma: inc.arma,
  };
}

// ─── Desempate de la unión ───────────────────────────────────────────────────

export const PREGUNTA_MISMO_HECHO = {
  instructions: "¿La señal describe el mismo hecho que el incidente?",
  criteria: {
    true: "La señal describe el mismo hecho que el incidente",
    false: "La señal describe otro hecho",
  },
};

/** Noul "mismo hecho". Respaldo: la P de las reglas. */
export async function jevMismoHecho(
  env: EnvJev,
  senal: Senal,
  inc: ResumenIncidente,
  evaluacion: EvaluacionUnion,
): Promise<{ p: number; origen: OrigenRespuesta }> {
  return noul(
    env,
    {
      senal: estadoSenal(senal),
      incidente: estadoIncidente(inc),
      minutos_desde_ultima_senal: evaluacion.minutos,
      distancia_m: evaluacion.distancia_m,
    },
    PREGUNTA_MISMO_HECHO,
    () => evaluacion.p_reglas,
  );
}

// ─── Clasificación al abrir ──────────────────────────────────────────────────

const PALABRAS_TIPO: [TipoIncidente, RegExp][] = [
  ["secuestro", /secuestr|retenid/],
  ["disparos", /disparo|balazo|balacera|baleo/],
  ["robo_vehiculo", /portonazo|encerrona|auto robado|robo de (auto|vehiculo|camioneta)|le robaron el auto|\b(robar|robaron|robo|se llevaron)\b[^.]{0,40}\b(mi|el|su) (auto|camioneta|vehiculo|carro|moto)\b/],
  ["robo_telefono", /celular|telefono/],
  ["nino_perdido", /nino perdido|nina perdida|menor perdido|extraviad/],
  ["robo_sin_urgencia", /robo|hurto|asalto/],
];

const PALABRAS_ARMA = /arma|pistola|revolver|escopeta|cuchillo|disparo|balazo/;

function sinTildes(t: string): string {
  return t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Tipo por palabras clave. Null si no se reconoce. */
export function tipoPorPalabras(texto: string): TipoIncidente | null {
  const t = sinTildes(texto);
  for (const [tipo, re] of PALABRAS_TIPO) if (re.test(t)) return tipo;
  return null;
}

const GRAVEDAD_BASE: Record<TipoIncidente, Gravedad> = {
  robo_vehiculo: 3,
  robo_telefono: 3,
  disparos: 4,
  secuestro: 5,
  robo_sin_urgencia: 2,
  nino_perdido: 3,
  otro: 2,
};

/**
 * Reglas de respaldo para la clasificación al abrir (sin Jev o sin caché en replay).
 * Usa lo que ya dijo Jev en la ingesta, lo que extrajo el LLM y palabras clave.
 */
export function reglasClasificacion(senales: readonly Senal[]): RespuestaJevCruda {
  // Tipo: el más probable entre las señales.
  const votos = new Map<TipoIncidente, number>();
  for (const s of senales) {
    const tipo = tipoDeSenal(s) ?? tipoPorPalabras(s.extracto);
    if (!tipo) continue;
    const p = s.clasificacion?.tipo === tipo ? (s.clasificacion.tipo_p ?? 0.6) : 0.6;
    votos.set(tipo, Math.max(votos.get(tipo) ?? 0, p));
  }
  const [tipo, tipo_p] = [...votos.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["otro" as TipoIncidente, 0.4];

  // Arma.
  let arma = 0.2;
  for (const s of senales) {
    if (s.datos?.arma === true) arma = Math.max(arma, 0.9);
    if (typeof s.clasificacion?.arma_p === "number") arma = Math.max(arma, s.clasificacion.arma_p);
    if (PALABRAS_ARMA.test(sinTildes(s.extracto))) arma = Math.max(arma, 0.8);
  }

  // Gravedad: la de la ingesta o la base del tipo; sube con un arma.
  let gravedad: number = GRAVEDAD_BASE[tipo];
  for (const s of senales) if (s.clasificacion?.gravedad) gravedad = Math.max(gravedad, s.clasificacion.gravedad);
  if (arma >= 0.5) gravedad = Math.min(5, Math.max(gravedad, 4));

  return {
    model: "reglas",
    answers: {
      tipo: { choice: tipo, probabilities: { [tipo]: tipo_p } },
      gravedad: { score: gravedad, probabilities: { [String(gravedad)]: 0.6 } },
      arma: { noul: arma },
    },
  };
}

/** Prioridad: la del playbook del tipo, un nivel más si la gravedad es alta. */
export function prioridadDe(
  tipo: TipoIncidente,
  gravedad: Gravedad,
  umbral: number = PARAMETROS_ORQUESTADOR.apertura.gravedad_sube_prioridad,
): Prioridad {
  const base = PRIORIDAD_PLAYBOOK[tipo];
  if (base === "serie" || gravedad < umbral) return base;
  const i = ORDEN_PRIORIDAD.indexOf(base);
  return i >= 0 && i < ORDEN_PRIORIDAD.length - 1 ? ORDEN_PRIORIDAD[i + 1] : base;
}

/** La solicitud a Jev para clasificar un incidente nuevo: tipo, gravedad y arma en una llamada. */
export function solicitudClasificacion(senales: readonly Senal[]): SolicitudJev {
  return {
    state: { senales: senales.map(estadoSenal) },
    questions: {
      tipo: {
        type: "choice",
        instructions: "Tipo de hecho que describen las señales.",
        criteria: { ...CRITERIOS_TIPO },
      },
      gravedad: {
        type: "score",
        instructions: "Gravedad del hecho para la seguridad pública.",
        criteria: NIVELES_GRAVEDAD,
      },
      arma: {
        type: "noul",
        instructions: "¿Hay un arma involucrada?",
        criteria: { true: "Se menciona o se usa un arma", false: "No hay arma" },
      },
    },
  };
}

/** Convierte la respuesta de Jev en la clasificación del incidente. Puro. */
export function interpretarClasificacion(r: RespuestaJevCruda): ClasificacionIncidente {
  const tipoR = interpretarChoice(r.answers.tipo, [...TIPOS_INCIDENTE]);
  const tipo = tipoR.valor as TipoIncidente;
  const gravR = interpretarScore(r.answers.gravedad, NIVELES_GRAVEDAD);
  const gravedad = gravR.nivel as Gravedad;
  return {
    tipo,
    tipo_p: tipoR.p,
    gravedad,
    gravedad_p: gravR.p,
    prioridad: prioridadDe(tipo, gravedad),
    arma_p: r.answers.arma ? interpretarNoul(r.answers.arma) : null,
  };
}

/** Jev clasifica el incidente nuevo (Choice tipo, Score gravedad, Noul arma). */
export async function clasificarApertura(
  env: EnvJev,
  senales: readonly Senal[],
): Promise<{ clasificacion: ClasificacionIncidente; origen: OrigenRespuesta }> {
  const { respuesta, origen } = await preguntarJev(env, solicitudClasificacion(senales), () =>
    reglasClasificacion(senales),
  );
  return { clasificacion: corregirRoboEnHuida(interpretarClasificacion(respuesta), senales), origen };
}

/**
 * Un robo con el vehículo de la víctima y huida en curso es robo de vehículo, diga lo que diga
 * Jev o las palabras («me acaban de robar el auto… van hacia…»). «Robo sin urgencia» queda para
 * robos sin autor presente ni huida. Puro.
 */
const VEHICULO = /\b(auto|camioneta|vehiculo|carro|moto)\b/;
const ROBO_DE_AUTO = PALABRAS_TIPO.find(([t]) => t === "robo_vehiculo")![1];
const RECIENTE = /\b(acaban de|acaba de|recien|ahora mismo|hace un (momento|rato|minuto))\b/;
const NEGACION_ROBO = /\bno (me |le |nos |les )?(robaron|robo|se llevaron)\b/;
const HUIDA = /\b(huyeron|huyo|escaparon|arrancaron|se fueron|se van|van (hacia|direccion|para|rumbo)|iban hacia|direccion (al|a|hacia))\b/;

export function corregirRoboEnHuida(
  c: ClasificacionIncidente,
  senales: readonly Senal[],
): ClasificacionIncidente {
  if (c.tipo !== "robo_sin_urgencia" && c.tipo !== "otro") return c;
  const enHuida = senales.some(
    (s) => (s.datos?.vehiculo || VEHICULO.test(sinTildes(s.extracto))) && (s.datos?.huida || HUIDA.test(sinTildes(s.extracto))),
  );
  // Una llamada que dice que le robaron el auto, o que acaba de pasar, es un robo de auto en curso
  // aunque no diga hacia dónde huyeron: la huida se calcula desde el lugar (D29).
  const robadoAhora = senales.some((s) => {
    const t = sinTildes(s.extracto);
    if (NEGACION_ROBO.test(t) || !ROBO_DE_AUTO.test(t)) return false;
    return s.puerta === "llamada" || RECIENTE.test(t);
  });
  if (!enHuida && !robadoAhora) return c;
  const gravedad = Math.max(c.gravedad, GRAVEDAD_BASE.robo_vehiculo) as Gravedad;
  return { ...c, tipo: "robo_vehiculo", gravedad, prioridad: prioridadDe("robo_vehiculo", gravedad) };
}
