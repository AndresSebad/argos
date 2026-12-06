// Agentes de IA del plan táctico en el playbook (T33, cablea T31 y T28). Dueño: playbook.
//
// Asignación (T31): la heurística del motor asigna cada unidad a un punto. El agente puede
// proponer ajustes ("la unidad X mejor al punto Y"). Cada ajuste válido entra como una
// propuesta EXTRA con aprobación, por el mismo camino que las del plan (IncidenteAgent.proponer
// → supervisor → bandeja de la central dueña). La propuesta de la heurística no se toca: la
// persona elige. El agente no inventa unidades ni puntos: solo los de la asignación.
//
// Rutas (T28): el agente ajusta o comenta la distribución de rutas probables del motor; no
// elige una ruta. El plan, la zona, la intercepción y D19 usan la distribución completa.
//
// Los dos van detrás de CONFIG.agentes_ia (apagados para la demo). Sin respuesta válida, el plan
// queda como lo armó el motor.

import type { EnvLLM, OpcionesChat } from "../clientes/llm";
import { CONFIG } from "../config";
import type { Expediente, Propuesta } from "../contrato";
import { idDeterminista } from "../ids";
import type { AjusteRutas, PropuestaMotor, RutaHuida } from "../tactico";
import {
  ajustarRutas,
  decidirAsignacion,
  type AjusteAsignacion,
  type ContextoRutas,
  type RutaParaAgente,
} from "../tactico/agente";

/** Señales del expediente que se dan como contexto al agente. */
const MAX_SENALES_CONTEXTO = 6;

const opcionesRapidas = (): Omit<OpcionesChat, "json" | "max_tokens"> => ({
  razonamiento: CONFIG.agentes_ia.razonamiento,
  timeout_ms: CONFIG.agentes_ia.timeout_ms,
});

/** Texto de las últimas señales del expediente (sin la ruta verdadera: el motor no la tiene). */
export function contextoSenales(e: Pick<Expediente, "senales">): string | null {
  const textos = e.senales
    .slice(-MAX_SENALES_CONTEXTO)
    .map((s) => `[${s.fuente}] ${s.extracto}`.trim())
    .filter((t) => t.length > 0);
  return textos.length ? textos.join(" | ") : null;
}

// ─── Asignación (T31) ────────────────────────────────────────────────────────

function sinTildes(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Las claves con que el agente puede nombrar un destino: su nombre o "lat, lon". */
function clavesDestino(d: Propuesta["destino"]): string[] {
  const claves = [`${d.lat}, ${d.lon}`, `${d.lat},${d.lon}`];
  if (d.nombre) claves.push(d.nombre);
  return claves.map(sinTildes);
}

/** La Propuesta del contrato como la lee el agente (PropuestaMotor del motor compartido). */
export function aPropuestaMotor(p: Propuesta): PropuestaMotor {
  return {
    ...p,
    accion: p.accion === "ruta.cortar" ? "ruta.cortar" : "unidad.despachar",
    autonomia: "aprobacion",
    estado: "pendiente",
  };
}

/**
 * Convierte los ajustes del agente en propuestas extra con aprobación. Puro.
 * - La unidad debe tener una propuesta en `base` (no se inventan unidades).
 * - El punto debe ser el destino de otra propuesta de `base` (no se inventan puntos).
 * - `a_punto: null` (quitar la asignación) no genera nada: el operador ya puede cambiar la
 *   propuesta de la heurística.
 * - La propuesta extra copia la de la heurística (central dueña, rol, acción, plazo) con el
 *   destino nuevo. Sin ETA ni margen: el motor no los calculó para ese par.
 */
export async function propuestasDeAjustes(base: readonly Propuesta[], ajustes: readonly AjusteAsignacion[]): Promise<Propuesta[]> {
  const salida: Propuesta[] = [];
  const ids = new Set(base.map((p) => p.id));
  for (const a of ajustes) {
    if (a.a_punto === null) continue;
    const original = base.find((p) => p.unidad !== null && p.unidad === a.unidad);
    if (!original) continue;
    const buscado = sinTildes(a.a_punto);
    const destino = base.find((p) => clavesDestino(p.destino).includes(buscado))?.destino;
    if (!destino || clavesDestino(destino).some((c) => clavesDestino(original.destino).includes(c))) continue;
    const id = await idDeterminista("prop", `ia:${original.id}:${destino.lat},${destino.lon}`);
    if (ids.has(id)) continue;
    ids.add(id);
    const motivo = a.motivo.trim().slice(0, 200);
    salida.push({
      ...original,
      id,
      destino: { ...destino },
      ruta: [],
      eta: null,
      margen: null,
      motivo:
        `Ajuste del agente de IA (alternativa a ${original.id}): ${motivo || "sin motivo"}. ` +
        "Sin ETA calculada; la propuesta de la heurística sigue en la bandeja.",
      evidencia: [...original.evidencia],
      autonomia: "aprobacion",
      estado: "pendiente",
    });
  }
  return salida;
}

/**
 * Pide al agente de asignación ajustes sobre las propuestas del plan y los devuelve como
 * propuestas extra. [] si no hay propuestas, si el agente no responde o si falla.
 */
export async function ajustesAsignacion(
  env: EnvLLM,
  propuestas: readonly Propuesta[],
  e: Pick<Expediente, "senales">,
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<Propuesta[]> {
  const conUnidad = propuestas.filter((p) => p.unidad !== null && p.accion !== "aviso.enviar");
  if (conUnidad.length === 0) return [];
  try {
    const r = await decidirAsignacion(env, conUnidad.map(aPropuestaMotor), { senales: contextoSenales(e) }, {
      ...opcionesRapidas(),
      ...opciones,
    });
    if (r.origen === "fallback" || r.ajustes.length === 0) return [];
    return await propuestasDeAjustes(conUnidad, r.ajustes);
  } catch {
    return [];
  }
}

// ─── Rutas (T28) ─────────────────────────────────────────────────────────────

/** Lo que el agente lee de una ruta del motor. */
export function aRutaParaAgente(r: RutaHuida, simulada: boolean): RutaParaAgente {
  return {
    id: r.id,
    nombre: r.nombre,
    probabilidad: r.probabilidad,
    probabilidad_exacta: r.probabilidad_exacta,
    minutos: r.minutos,
    salida: { nombre: r.salida.nombre, tipo: r.salida.tipo, comuna: r.salida.comuna, comuna_vecina: r.salida.comuna_vecina },
    explicacion: r.explicacion,
    simulada,
  };
}

/**
 * La función que el motor llama para ajustar la distribución (OpcionesPlan.ajustarRutas).
 * Null (deja la del motor) si el agente no responde o no cambia nada.
 */
export function ajusteRutasDelAgente(
  env: EnvLLM,
  e: Pick<Expediente, "senales" | "incidente">,
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): (rutas: RutaHuida[]) => Promise<AjusteRutas | null> {
  const simulada = e.incidente?.simulada ?? false;
  const contexto: ContextoRutas = { senales: contextoSenales(e) };
  return async (rutas) => {
    const r = await ajustarRutas(env, rutas.map((x) => aRutaParaAgente(x, simulada)), contexto, {
      ...opcionesRapidas(),
      ...opciones,
    });
    if (r.origen === "fallback" || r.ajustadas.length === 0) return null;
    return {
      probabilidades: r.probabilidades,
      nota: `Agente de IA (${r.origen}): ajustó ${r.ajustadas.join(", ")}. ${r.justificacion}`.slice(0, 300),
    };
  };
}
