// Puerta de voz (D29, #38): el crimen que registra el agente de voz en hack-mcp entra aquí y se
// convierte en una Señal { puerta: "llamada" }. Puro: sin bindings (los IDs usan crypto.subtle).
//
// hack-mcp lo manda por service binding a POST /voz/crimen (ver backend/mcp/src/voz.ts). El
// contrato vive en backend/mcp/src/voz-contrato.ts: aquí solo se importan los tipos y se valida
// con un esquema propio, para no empaquetar nada del MCP.
//
// Una llamada = un crimen. Cada corrección trae una versión mayor y actualiza el mismo incidente:
// es una Señal nueva con la misma `fuente_raiz` (el ID del crimen), así el orquestador la une
// sin regla ni Jev (src/orquestador/recepcion.ts, paso 1b). Una versión vieja o repetida se ignora.
//
// Todo es simulado (la demo no recibe denuncias reales). Sin patente, RUT, teléfono ni nombres.

import { z } from "zod";
import type { CrimenLlamada } from "../../../mcp/src/voz-contrato";
import { COMUNAS_SANTIAGO, CONFIG } from "../config";
import type { CodigoComuna, DatosExtraidos, Senal } from "../contrato";
import { plegar, sanear, extraerPorReglas } from "../copiloto/reglas";
import { ubicarLugar } from "../copiloto/ubicar";
import { limpiarTexto } from "../especialistas/privacidad";
import { idDeterminista } from "../ids";
import { comunaDe } from "../tactico";

export type { CrimenLlamada };

const texto = (max: number) => z.string().trim().max(max);
const iso = z.string().refine((s) => Number.isFinite(Date.parse(s)), "Debe ser una fecha ISO 8601");

/** Valida el CrimenLlamada que manda hack-mcp. Los mensajes de error son legibles. */
export const crimenLlamadaSchema = z.object({
  id: texto(140).regex(/^LLA-[\w-]+$/, 'El id debe ser "LLA-" + conversation_id'),
  conversation_id: texto(120).min(1),
  recibido_en: iso,
  actualizado_en: iso,
  version: z.number().int().min(1),
  tipo: texto(80).min(1),
  categoria: z.string().nullable(),
  gravedad: z.number().nullable(),
  lugar: z.object({
    texto: texto(200).min(1),
    nombre: z.string().nullable(),
    comuna: z.string().nullable(),
    lat: z.number().min(-90).max(90).nullable(),
    lon: z.number().min(-180).max(180).nullable(),
    precision: z.enum(["lugar_conocido", "esquina", "geocodificado", "comuna", "sin_ubicar"]),
    opciones: z.array(z.string()).optional(),
  }),
  huida: texto(200).nullable(),
  vehiculo: texto(120).nullable(),
  personas: z.number().int().min(1).max(20).nullable(),
  arma: z.enum(["si", "no", "no_se_sabe"]),
  descripcion: texto(400).nullable(),
  fuente: z.enum(["Llamada a la central (agente de voz ElevenLabs)", "Llamada a la central (Twilio)"]),
  simulado: z.literal(true),
});

/** Errores de zod en frases cortas: "lugar.lat: ...". */
export function erroresLegibles(error: z.ZodError): string[] {
  return error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "cuerpo"}: ${i.message}`);
}

// ─── Versiones ──────────────────────────────────────────────────────────────

export type TurnoCrimen = "nuevo" | "correccion" | "ignorado";

/** Qué hacer con una versión: la primera abre, una mayor corrige, una vieja o repetida se ignora. */
export function turnoCrimen(versionPrevia: number | null, version: number): TurnoCrimen {
  if (versionPrevia === null) return "nuevo";
  return version > versionPrevia ? "correccion" : "ignorado";
}

// ─── Señal ──────────────────────────────────────────────────────────────────

/** Código de la comuna por su nombre ("las condes", sin tildes). Null si no calza. */
export function codigoComuna(nombre: string | null): CodigoComuna | null {
  if (!nombre) return null;
  const n = plegar(nombre).trim();
  return COMUNAS_SANTIAGO.find((c) => plegar(c.nombre) === n)?.codigo ?? null;
}

/** ID determinista de la Señal de una versión del crimen. */
export function idSenalCrimen(crimenId: string, version: number): Promise<string> {
  return idDeterminista("sen", `voz:${crimenId}:${version}`);
}

/** Los textos del crimen, saneados, en el orden en que los dijo la persona. */
function textosDe(c: CrimenLlamada): string[] {
  return [c.tipo, `en ${c.lugar.texto}`, c.huida ? `huyen ${c.huida}` : "", c.vehiculo ?? "", c.descripcion ?? ""]
    .map((t) => sanear(t).trim())
    .filter(Boolean);
}

/** Datos del crimen en la forma del copiloto. El arma la dijo la persona: manda sobre las reglas. */
export function datosDeCrimen(c: CrimenLlamada): DatosExtraidos {
  const d = extraerPorReglas(textosDe(c));
  const arma = c.arma === "si" ? true : c.arma === "no" ? false : d.arma;
  const vehiculo = d.vehiculo ? { ...d.vehiculo, patente: null } : null;
  return { ...d, arma, vehiculo, ocupantes: c.personas ?? d.ocupantes, lugar: c.lugar.texto };
}

/**
 * La Señal de una versión del crimen. Ubicación: la que manda el MCP; si viene null, la del
 * perfil de zona o la red troncal (ubicarLugar). Con precisión "comuna" el punto del MCP es el
 * centro de la comuna: no sirve para rutas, así que se intenta ubicar el texto y, si no, queda
 * sin punto (solo la comuna).
 */
export async function senalDeCrimen(c: CrimenLlamada): Promise<Senal> {
  const comunaDicha = codigoComuna(c.lugar.comuna);
  const soloComuna = c.lugar.precision === "comuna";
  let lat = soloComuna ? null : c.lugar.lat;
  let lon = soloComuna ? null : c.lugar.lon;
  if (lat === null || lon === null) {
    const u = ubicarLugar(c.lugar.texto, comunaDicha) ?? ubicarLugar(c.lugar.nombre, comunaDicha);
    lat = u ? u.coord[1] : null;
    lon = u ? u.coord[0] : null;
  }
  const comuna = comunaDicha ?? (lat !== null && lon !== null ? comunaDe([lon, lat]) : null);
  // La descripción es texto libre: se limpian nombres con contexto y teléfonos antes de guardarla.
  const extracto = limpiarTexto(sanear(textosDe(c).join(". "))).replace(/\s+/g, " ").trim();
  const max = CONFIG.copiloto.max_caracteres_extracto;
  return {
    id: await idSenalCrimen(c.id, c.version),
    puerta: "llamada",
    fuente: "llamada",
    url: null,
    extracto: extracto.length > max ? `${extracto.slice(0, max - 1)}…` : extracto,
    comuna,
    comunas_posibles: [],
    lat,
    lon,
    // La llamada informa un hecho en curso: la hora del hecho es la del primer registro.
    ocurrio_en: c.recibido_en,
    recibida_en: c.actualizado_en,
    confianza: CONFIG.copiloto.confianza_llamada,
    fuente_raiz: c.id,
    clasificacion: null,
    datos: datosDeCrimen(c),
    simulada: true,
  };
}
