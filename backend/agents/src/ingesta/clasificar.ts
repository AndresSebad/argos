// Jev filtra y clasifica cada ítem nuevo. Dueño: ingesta.
// Jev decide (Noul, Choice, Score); la ingesta no usa LLM. Si Jev falla o falta en la caché
// del replay, responden las reglas de este archivo (deterministas).
//
// Una sola llamada por ítem con las cuatro preguntas:
// - delito (Noul): "¿describe un hecho delictual reciente?"
// - tipo (Choice): un tipo de incidente (TIPOS_INCIDENTE)
// - gravedad (Score): 1 a 5, la misma escala del ingest (POR DEFINIR D11)
// - arma (Noul): "¿hay un arma?"

import { CONFIG } from "../config";
import type { SalidaFuente } from "../clientes/hackapi";
import {
  interpretarChoice,
  interpretarNoul,
  interpretarScore,
  preguntarJev,
  type EnvJev,
  type RespuestaJevCruda,
  type SolicitudJev,
} from "../clientes/jev";
import { TIPOS_INCIDENTE, type ClasificacionJev, type Gravedad, type OrigenRespuesta, type TipoIncidente } from "../contrato";
import { normalizar } from "../perfiles/normalizar";

/** Igual que SEVERITY_LEVELS de backend/ingest/src/app/classifiers/jev.py. */
export const NIVELES_GRAVEDAD = [
  "1: molestia o desorden menor, sin víctimas",
  "2: delito contra la propiedad sin violencia",
  "3: delito con riesgo para personas o con intimidación",
  "4: violencia con lesionados o uso de armas",
  "5: riesgo vital, homicidio o evento masivo",
];

const DESCRIPCION_TIPO: Record<TipoIncidente, string> = {
  robo_vehiculo: "Portonazo, encerrona, robo de auto o de moto",
  robo_telefono: "Robo de celular o lanzazo",
  disparos: "Disparos, balazos o balacera",
  secuestro: "Secuestro o privación de libertad",
  robo_sin_urgencia: "Robo o hurto sin violencia ni urgencia (lugar vacío, de hace horas)",
  nino_perdido: "Niño o niña perdida",
  otro: "Otro hecho",
};

export function solicitudJev(item: SalidaFuente, t: string): SolicitudJev {
  return {
    state: {
      fuente: item.source,
      titulo: item.title,
      contenido: item.content,
      // Fecha de publicación: Jev decide si el hecho es reciente respecto de `ahora`.
      publicado: item.published_at ?? item.occurred_at ?? null,
      ahora: t,
    },
    questions: {
      delito: {
        type: "noul",
        instructions: "¿El texto describe un hecho delictual reciente (de las últimas horas) en un lugar?",
        criteria: {
          true: "Relata un delito en curso o reciente, con lugar o circunstancias",
          false: "Opinión, noticia antigua, estadística, campaña o texto sin un hecho concreto",
        },
      },
      tipo: {
        type: "choice",
        instructions: "Tipo de hecho.",
        criteria: { ...DESCRIPCION_TIPO },
      },
      gravedad: {
        type: "score",
        instructions: "Gravedad del hecho para la seguridad pública.",
        criteria: NIVELES_GRAVEDAD,
      },
      arma: {
        type: "noul",
        instructions: "¿El texto dice que hubo un arma (de fuego o blanca)?",
        criteria: { true: "Menciona un arma, disparos o amenaza con arma", false: "No menciona un arma" },
      },
    },
  };
}

// ─── Reglas de respaldo (deterministas) ──────────────────────────────────────

const PALABRAS_TIPO: [TipoIncidente, RegExp][] = [
  ["secuestro", /\bsecuestr/],
  ["disparos", /\b(disparo|disparos|balazo|balazos|balacera|baleo|balead[oa]|tiroteo)\b/],
  ["robo_vehiculo", /\b(portonazo|encerrona|turbazo|auto robado|robo de (auto|vehiculo|camioneta|moto)|robaron (el|un|su) (auto|vehiculo))\b/],
  ["robo_telefono", /\b(celular|telefono|lanzazo)\b/],
  ["nino_perdido", /\b(nino|nina|menor) (perdid|extraviad|desaparecid)/],
  ["robo_sin_urgencia", /\b(robo|hurto|asalto|robaron|robo con violencia)\b/],
];
const ARMA = /\b(arma|armas|pistola|revolver|escopeta|cuchillo|disparo|disparos|balazo|balazos|balacera|armado|armados)\b/;
const NO_HECHO = /\b(estadistica|cifras|campana|seminario|charla|columna|opinion|condenad|formaliz|sentencia|juicio)\b/;

/** Reglas por palabras clave. Mismo formato que la respuesta de Jev. */
export function reglasJev(item: Pick<SalidaFuente, "title" | "content">): RespuestaJevCruda {
  const texto = normalizar(`${item.title} ${item.content}`);
  const tipo = PALABRAS_TIPO.find(([, re]) => re.test(texto))?.[0] ?? "otro";
  const hayArma = ARMA.test(texto);
  const pareceHecho = tipo !== "otro" && !NO_HECHO.test(texto);
  const delito = pareceHecho ? (tipo === "robo_sin_urgencia" ? 0.6 : 0.8) : 0.2;
  const gravedad = gravedadPorReglas(tipo, hayArma);
  return {
    model: "reglas",
    answers: {
      delito: { noul: delito },
      tipo: { choice: tipo, probabilities: { [tipo]: tipo === "otro" ? 0.4 : 0.7 } },
      gravedad: { score: gravedad, probabilities: { [gravedad]: 0.6 } },
      arma: { noul: hayArma ? 0.8 : 0.1 },
    },
  };
}

function gravedadPorReglas(tipo: TipoIncidente, arma: boolean): Gravedad {
  if (tipo === "secuestro" || tipo === "disparos") return 5;
  if (arma) return 4;
  if (tipo === "robo_vehiculo" || tipo === "nino_perdido") return 3;
  if (tipo === "robo_telefono" || tipo === "robo_sin_urgencia") return 2;
  return 1;
}

// ─── Interpretación ──────────────────────────────────────────────────────────

/** De la respuesta cruda de Jev a ClasificacionJev. Puro. */
export function interpretarClasificacion(r: RespuestaJevCruda, origen: OrigenRespuesta): ClasificacionJev {
  const tipo = interpretarChoice(r.answers.tipo, [...TIPOS_INCIDENTE]);
  const gravedad = interpretarScore(r.answers.gravedad, NIVELES_GRAVEDAD);
  return {
    es_delito: interpretarNoul(r.answers.delito),
    tipo: tipo.valor as TipoIncidente,
    tipo_p: tipo.p,
    gravedad: gravedad.nivel as Gravedad,
    gravedad_p: gravedad.p,
    arma_p: r.answers.arma ? interpretarNoul(r.answers.arma) : null,
    origen,
  };
}

/** Clasifica un ítem con Jev (o la caché, o las reglas). */
export async function clasificarItem(env: EnvJev, item: SalidaFuente, t: string): Promise<ClasificacionJev> {
  const { respuesta, origen } = await preguntarJev(env, solicitudJev(item, t), () => reglasJev(item));
  return interpretarClasificacion(respuesta, origen);
}

/** ¿El ítem pasa el filtro de Jev? (POR DEFINIR D16: CONFIG.autonomia.hecho_delictual). */
export function esHechoDelictual(c: ClasificacionJev): boolean {
  return c.es_delito >= CONFIG.autonomia.hecho_delictual;
}
