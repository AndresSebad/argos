// Arma la Señal de un ítem de la ingesta. Dueño: ingesta. Puro (salvo el hash del ID).
// Sin RUT, teléfonos, correos ni usuarios de privados en el extracto. El foco es territorial.

import type { SalidaFuente } from "../clientes/hackapi";
import { CONFIG } from "../config";
import type { ClasificacionJev, Senal } from "../contrato";
import { idDeterminista } from "../ids";
import type { Reconocimiento } from "../perfiles/reconocer";
import { urlCanonica } from "./claves";

/** Largo máximo del extracto. */
export const LARGO_EXTRACTO = 500;

/**
 * Confianza de base por fuente, antes de verificar (valores provisionales del módulo).
 * Una fuente oficial pesa más que un post suelto.
 */
export const CONFIANZA_FUENTE: Record<string, number> = CONFIG.ingesta.confianza_fuente;

const RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g;
const TELEFONO = /(?:\+?56[\s-]?)?\b(?:9[\s-]?\d{4}[\s-]?\d{4}|2[\s-]?\d{4}[\s-]?\d{4})\b/g;
const CORREO = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g;
const MENCION = /(^|[^\w])@([A-Za-z0-9_]{2,30})/g;

/**
 * Extracto sin datos de personas: quita RUT, teléfonos y correos, y cambia las menciones a
 * cuentas que no son oficiales por "@usuario". `oficiales` va en minúsculas, sin @.
 */
export function limpiarExtracto(texto: string, oficiales: ReadonlySet<string> = new Set()): string {
  const limpio = texto
    .replace(CORREO, "[correo]")
    .replace(RUT, "[rut]")
    .replace(TELEFONO, "[teléfono]")
    .replace(MENCION, (_m, antes: string, usuario: string) =>
      oficiales.has(usuario.toLowerCase()) ? `${antes}@${usuario}` : `${antes}@usuario`,
    )
    .replace(/\s+/g, " ")
    .trim();
  return limpio.length > LARGO_EXTRACTO ? `${limpio.slice(0, LARGO_EXTRACTO - 1)}…` : limpio;
}

/** Confianza inicial: la base de la fuente y la P(hecho delictual) de Jev, mitad y mitad. */
export function confianzaInicial(fuente: string, oficial: boolean, esDelito: number): number {
  const base = CONFIANZA_FUENTE[oficial && fuente === "x" ? "x_oficial" : fuente] ?? 0.5;
  return Math.round(Math.min(1, Math.max(0, (base + esDelito) / 2)) * 100) / 100;
}

export interface DatosSenal {
  item: SalidaFuente;
  /** Clave de urls_vistas del ítem. */
  clave: string;
  clasificacion: ClasificacionJev;
  reconocimiento: Reconocimiento;
  /** Hora de la ronda (ISO). */
  t: string;
  oficial: boolean;
  /** Cuentas oficiales (minúsculas, sin @) que se dejan en el extracto. */
  oficiales?: ReadonlySet<string>;
}

/**
 * La Señal de un ítem. El ID sale de la fuente y la clave: un reintento da el mismo ID.
 * `fuente_raiz` es el propio ID: el eco de fuente lo decide el orquestador.
 */
export async function armarSenal(d: DatosSenal): Promise<Senal> {
  const id = await idDeterminista("sen", `${d.item.source}|${d.clave}`);
  const texto = [d.item.title, d.item.content].filter(Boolean).join(". ");
  // Un título que es el inicio del contenido no se repite.
  const extracto = d.item.content && d.item.title && d.item.content.startsWith(d.item.title.replace(/…$/, "")) ? d.item.content : texto;
  const lat = d.item.latitude ?? d.reconocimiento.coord?.[1] ?? null;
  const lon = d.item.longitude ?? d.reconocimiento.coord?.[0] ?? null;
  return {
    id,
    puerta: "monitoreo",
    fuente: d.item.source,
    url: urlCanonica(d.item.url),
    extracto: limpiarExtracto(extracto, d.oficiales),
    comuna: d.reconocimiento.comuna,
    comunas_posibles: d.reconocimiento.comuna ? [] : d.reconocimiento.comunas_posibles,
    lat,
    lon,
    // Fecha del hecho, no la de publicación. Null si la fuente no la trae.
    ocurrio_en: d.item.occurred_at ?? null,
    recibida_en: d.t,
    confianza: confianzaInicial(d.item.source, d.oficial, d.clasificacion.es_delito),
    fuente_raiz: id,
    clasificacion: d.clasificacion,
    datos: null,
    simulada: d.item.metadata?.simulada === true,
  };
}
