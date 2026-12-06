// Extracción de datos de la llamada con el LLM (Inkling 2 Mini), con respaldo por reglas.
// Dueño: central.
//
// - El LLM recibe toda la transcripción en orden y devuelve JSON validado con zod
//   (datosExtraidosSchema). No se usa tool calling.
// - Pasa por la caché por hash (src/clientes/llm.ts): en replay no hay red.
// - Si no hay respuesta válida (replay sin caché, error o presupuesto agotado), se usan las
//   reglas de src/copiloto/reglas.ts.
// - Los nulls del LLM se completan con lo que las reglas encontraron de forma explícita.
// - La comuna y las coordenadas no las decide el LLM: lat y lon van siempre null.

import { pedirJson, type EnvLLM, type OpcionesChat, type Presupuesto } from "../clientes/llm";
import { datosExtraidosSchema, TIPOS_INCIDENTE, type DatosExtraidos, type OrigenRespuesta } from "../contrato";
import { calcularIncertidumbre, CAMPOS_EXTRAIDOS, extraerPorReglas, sanear } from "./reglas";

export const SISTEMA_COPILOTO = [
  "Eres el copiloto de una central de seguridad de Santiago de Chile.",
  "Lees la transcripción de una llamada que atiende un operador. Tú no hablas con quien llama.",
  "Extrae solo lo que se dice en la llamada:",
  `- tipo: uno de ${TIPOS_INCIDENTE.join(", ")}. Un portonazo o una encerrona es robo_vehiculo.`,
  "- arma: true si se menciona un arma, false si se dice que no había, null si no se sabe.",
  "- vehiculo: marca y modelo, color, patente y una descripción corta.",
  "- ocupantes: cuántas personas participaron.",
  "- huida: dirección (norte, sur, oriente, poniente o intermedias; desconocido si no se dice) y el punto tal como se dijo. lat y lon van null.",
  "- lugar: el lugar del hecho tal como se dijo. No agregues la comuna.",
  "Si quien llama se corrige, vale lo último que dijo.",
  "Si un dato no se menciona, usa null y pon su nombre en incertidumbre. No inventes.",
  "No incluyas nombres de personas, RUT ni teléfonos.",
].join("\n");

/** Texto que recibe el LLM: los segmentos saneados y numerados. */
export function mensajeUsuario(segmentos: readonly string[]): string {
  const lineas = segmentos.map((s, i) => `${i + 1}. ${sanear(s).trim()}`);
  return `Transcripción de la llamada, en orden:\n${lineas.join("\n")}`;
}

function saneaONull(texto: string | null): string | null {
  return texto === null ? null : sanear(texto);
}

/**
 * Une lo del LLM con lo de las reglas. Manda el LLM; un null del LLM se completa con las
 * reglas. Fuerza lat y lon en null y recalcula `incertidumbre`.
 */
export function combinar(llm: DatosExtraidos, reglas: DatosExtraidos): DatosExtraidos {
  const vehiculo =
    llm.vehiculo || reglas.vehiculo
      ? {
          marca_modelo: llm.vehiculo?.marca_modelo ?? reglas.vehiculo?.marca_modelo ?? null,
          color: llm.vehiculo?.color ?? reglas.vehiculo?.color ?? null,
          patente: llm.vehiculo?.patente ?? reglas.vehiculo?.patente ?? null,
          descripcion: saneaONull(llm.vehiculo?.descripcion ?? reglas.vehiculo?.descripcion ?? null),
        }
      : null;

  let huida = llm.huida ?? reglas.huida;
  if (huida) {
    const direccion =
      huida.direccion === "desconocido" && reglas.huida && reglas.huida.direccion !== "desconocido"
        ? reglas.huida.direccion
        : huida.direccion;
    huida = {
      direccion,
      punto: saneaONull(huida.punto ?? reglas.huida?.punto ?? null),
      lat: null,
      lon: null,
      hora: huida.hora ?? null,
    };
  }

  const datos = {
    tipo: llm.tipo ?? reglas.tipo,
    arma: llm.arma ?? reglas.arma,
    vehiculo,
    ocupantes: llm.ocupantes ?? reglas.ocupantes,
    huida,
    lugar: saneaONull(llm.lugar ?? reglas.lugar),
  };
  const conocidos = new Set<string>(CAMPOS_EXTRAIDOS);
  const notas = llm.incertidumbre.filter((n) => !conocidos.has(n.split(".")[0] ?? n)).map(sanear);
  return { ...datos, incertidumbre: [...new Set([...calcularIncertidumbre(datos), ...notas])] };
}

export interface ResultadoExtraccion {
  datos: DatosExtraidos;
  origen: OrigenRespuesta;
  /** Por qué se usaron las reglas, si se usaron. */
  error: string | null;
}

export interface OpcionesExtraccion {
  presupuesto?: Presupuesto;
  /** Tokens de salida de esta llamada al LLM. */
  max_tokens?: number;
  /** Para pruebas: reemplaza fetch. */
  fetch?: OpcionesChat["fetch"];
}

/** Extrae los datos de toda la transcripción. Nunca lanza: si falla, usa las reglas. */
export async function extraerDatos(
  env: EnvLLM,
  segmentos: readonly string[],
  opciones: OpcionesExtraccion = {},
): Promise<ResultadoExtraccion> {
  const reglas = extraerPorReglas(segmentos);
  if (segmentos.length === 0) return { datos: reglas, origen: "fallback", error: "Sin transcripción" };
  try {
    const r = await pedirJson(env, {
      esquema: datosExtraidosSchema,
      sistema: SISTEMA_COPILOTO,
      usuario: mensajeUsuario(segmentos),
      fallback: () => reglas,
      presupuesto: opciones.presupuesto,
      max_tokens: opciones.max_tokens ?? 600,
      // En vivo durante la llamada: razonamiento bajo para responder rápido y caber en 600 tokens.
      opciones: { razonamiento: "low", ...(opciones.fetch ? { fetch: opciones.fetch } : {}) },
    });
    if (r.origen === "fallback") return { datos: reglas, origen: "fallback", error: r.error };
    return { datos: combinar(r.valor, reglas), origen: r.origen, error: null };
  } catch (e) {
    return { datos: reglas, origen: "fallback", error: e instanceof Error ? e.message : String(e) };
  }
}
