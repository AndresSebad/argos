// Agente de IA para la asignación de unidades (issue #48, T31): propone ajustes a la
// asignación con contexto cualitativo ("la unidad X está cerca, mejor para seguir").
// La heurística sigue siendo la fuente de verdad; el agente propone ajustes y la persona
// decide. El fallback es la heurística: sin ajustes.

import { z } from "zod";
import { decidir, salida } from "../agentes/capa";
import type { EnvLLM, OpcionesChat } from "../clientes/llm";
import type { OrigenRespuesta } from "../contrato";
import type { PropuestaMotor } from "../../../shared/tactico/tipos";

export interface AjusteAsignacion {
  /** ID de la unidad que cambiaría. */
  unidad: string;
  /** Punto al que se movería (nodo o nombre). Null para quitar la asignación. */
  a_punto: string | null;
  /** Por qué. */
  motivo: string;
}

export interface ContextoAsignacion {
  /** Texto de las señales / boletines para el contexto cualitativo. */
  senales?: string | null;
  /** Notas del operador. */
  notas?: string | null;
}

export interface SalidaAsignacion {
  ajustes: AjusteAsignacion[];
  justificacion: string;
  origen: OrigenRespuesta;
  simulada: boolean;
}

const esquema = z.object({
  ajustes: z.array(
    z.object({
      unidad: z.string(),
      a_punto: z.string().nullable(),
      motivo: z.string(),
    }),
  ),
  justificacion: z.string(),
});

/** Los ajustes propuestos por el agente sobre la asignación determinista. */
export async function decidirAsignacion(
  env: EnvLLM,
  propuestas: PropuestaMotor[],
  contexto: ContextoAsignacion = {},
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<SalidaAsignacion> {
  const seg = (n: number | null) => (n === null ? "s/d" : `${Math.round(n)} s`);
  const lista = propuestas
    .filter((p) => p.unidad !== null)
    .map((p) => `- ${p.unidad} (${p.rol}): ${p.destino.nombre ?? `${p.destino.lat}, ${p.destino.lon}`}, eta ${seg(p.eta)}, margen ${seg(p.margen)}`)
    .join("\n");
  const d = await decidir(env, {
    esquema,
    sistema:
      "Eres el estratega del plan. La heurística asignó cada unidad a un punto. Tu tarea: proponer " +
      "ajustes (qué unidad cambiaría, a qué punto) con un motivo en una línea. La heurística sigue " +
      "siendo la fuente de verdad: propones ajustes, la persona decide. Si no hay ajustes, ajustes es []. " +
      "No inventes unidades ni puntos que no estén en la asignación.",
    usuario:
      `Asignación actual (heurística):\n${lista}\n\n` +
      (contexto.senales ? `Señales: ${contexto.senales}\n` : "") +
      (contexto.notas ? `Notas del operador: ${contexto.notas}\n` : "") +
      `\n¿Qué ajustes proponerías?`,
    fallback: () => ({
      ajustes: [],
      justificacion: "La heurística ya es la mejor asignación.",
    }),
    simulada: propuestas.some((p) => p.simulada),
    opciones,
  });
  return salida(d);
}

// ─── Rutas probables (issue #45, T28) ────────────────────────────────────────
// El agente NO elige una ruta: ajusta o comenta la distribución de `rutasProbables` del motor
// compartido (puntaje D26 + softmax) con contexto cualitativo. El plan, la zona, la
// intercepción y D19 siguen usando la distribución completa. El fallback es la distribución
// del motor sin cambios. La ruta verdadera del criminal (MundoAgent) nunca entra aquí: el
// agente solo ve lo que el motor predijo.

/** Lo que el agente lee de cada ruta del motor (calza con RutaHuida). */
export interface RutaParaAgente {
  id: string;
  nombre?: string;
  probabilidad: number;
  /** Probabilidad sin redondear del motor, si viene. */
  probabilidad_exacta?: number;
  minutos?: number;
  salida?: { nombre?: string; tipo?: string; comuna?: string; comuna_vecina?: string | null };
  explicacion?: string;
  /** true si la ruta sale de un incidente simulado. */
  simulada?: boolean;
}

export interface ContextoRutas {
  /** Texto de las señales (relatos, avistamientos). */
  senales?: string | null;
  /** Boletines o avisos de otras fuerzas. */
  boletines?: string | null;
  /** Noticias o publicaciones. */
  noticias?: string | null;
  /** Notas del operador. */
  notas?: string | null;
}

export interface SalidaRutas {
  /** Probabilidad por ruta_id, solo sobre las rutas del motor; suman 1. */
  probabilidades: Record<string, number>;
  /** Rutas cuya probabilidad cambió el agente (vacío si no ajustó). */
  ajustadas: string[];
  /** Por qué, en una línea. */
  justificacion: string;
  origen: OrigenRespuesta;
  simulada: boolean;
}

interface AjusteRuta {
  ruta_id: string;
  probabilidad: number;
}

const esquemaRutas = z.object({
  ajustes: z.array(z.object({ ruta_id: z.string(), probabilidad: z.number() })),
  justificacion: z.string(),
});

const JUSTIFICACION_MOTOR = "Se mantiene la distribución del motor (D26) sin cambios.";

const valido = (p: number) => Number.isFinite(p) && p >= 0;

function normalizar(pesos: Record<string, number>): Record<string, number> | null {
  const suma = Object.values(pesos).reduce((s, x) => s + x, 0);
  if (!Number.isFinite(suma) || suma <= 0) return null;
  return Object.fromEntries(Object.entries(pesos).map(([id, x]) => [id, x / suma]));
}

/** La distribución del motor por ruta_id, normalizada (uniforme si viene toda en cero). */
export function distribucionMotor(rutas: RutaParaAgente[]): Record<string, number> {
  const pesos = Object.fromEntries(
    rutas.map((r) => {
      const p = r.probabilidad_exacta ?? r.probabilidad;
      return [r.id, valido(p) ? p : 0];
    }),
  );
  return normalizar(pesos) ?? Object.fromEntries(rutas.map((r) => [r.id, 1 / rutas.length]));
}

/**
 * Aplica los ajustes del agente sobre la distribución del motor. Ignora ids desconocidos y
 * probabilidades negativas o no finitas; las rutas que el agente no nombra conservan la del
 * motor; se renormaliza. Null si el agente propuso ajustes y ninguno es válido.
 */
export function aplicarAjustesRutas(
  rutas: RutaParaAgente[],
  ajustes: AjusteRuta[],
): { probabilidades: Record<string, number>; ajustadas: string[] } | null {
  const motor = distribucionMotor(rutas);
  const validos = ajustes.filter((a) => Object.hasOwn(motor, a.ruta_id) && valido(a.probabilidad));
  if (ajustes.length > 0 && validos.length === 0) return null;
  const pesos = { ...motor };
  for (const a of validos) pesos[a.ruta_id] = a.probabilidad;
  const probabilidades = normalizar(pesos);
  if (!probabilidades) return null;
  return { probabilidades, ajustadas: [...new Set(validos.map((a) => a.ruta_id))] };
}

/**
 * El agente ajusta o comenta las probabilidades de las rutas del motor con contexto
 * cualitativo (señales, boletines, noticias). No elige una ruta ni despacha nada: la persona
 * decide. Fallback: la distribución del motor sin cambios. Razonamiento `low` por defecto
 * para no frenar el flujo en vivo.
 */
export async function ajustarRutas(
  env: EnvLLM,
  rutas: RutaParaAgente[],
  contexto: ContextoRutas = {},
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">,
): Promise<SalidaRutas> {
  const motor = distribucionMotor(rutas);
  const simulada = rutas.some((r) => r.simulada) || env.MODO === "replay";
  const sinCambios = (justificacion: string, s = simulada): SalidaRutas => ({
    probabilidades: motor,
    ajustadas: [],
    justificacion,
    origen: "fallback",
    simulada: s,
  });
  if (rutas.length === 0) return sinCambios(JUSTIFICACION_MOTOR);

  const pct = (x: number) => `${Math.round(x * 1000) / 10} %`;
  const lista = rutas
    .map((r) => {
      const s = r.salida;
      const destino = s
        ? ` → ${s.nombre ?? "?"} (${s.tipo ?? "?"}, ${s.comuna ?? "?"}${s.comuna_vecina ? ` → ${s.comuna_vecina}` : ""})`
        : "";
      const min = r.minutos !== undefined ? `, ${r.minutos} min` : "";
      const expl = r.explicacion ? `. ${r.explicacion}` : "";
      return `- ${r.id}${r.nombre ? ` ${r.nombre}` : ""}${destino}: ${pct(motor[r.id])}${min}${expl}`;
    })
    .join("\n");
  const ctx = [
    contexto.senales ? `Señales: ${contexto.senales}` : null,
    contexto.boletines ? `Boletines: ${contexto.boletines}` : null,
    contexto.noticias ? `Noticias: ${contexto.noticias}` : null,
    contexto.notas ? `Notas del operador: ${contexto.notas}` : null,
  ].filter((x): x is string => x !== null);

  const d = await decidir(env, {
    esquema: esquemaRutas,
    sistema:
      "Eres el analista de rutas de huida. El motor calculó una distribución de probabilidad sobre " +
      "rutas probables (escape, dirección e historial). Tu tarea: ajustar esas probabilidades solo si " +
      "el contexto cualitativo (señales, boletines, noticias) lo justifica, y explicar por qué en una " +
      "línea. No eliges una sola ruta: el plan usa la distribución completa. Usa solo los ruta_id de " +
      "la lista y probabilidades entre 0 y 1. Si el contexto no cambia nada, ajustes es [].",
    usuario:
      `Rutas del motor:\n${lista}\n\n` +
      (ctx.length ? `${ctx.join("\n")}\n` : "Sin contexto adicional.\n") +
      "\n¿Ajustarías la distribución?",
    fallback: () => ({ ajustes: [] as AjusteRuta[], justificacion: JUSTIFICACION_MOTOR }),
    simulada,
    opciones: { razonamiento: "low", ...opciones },
  });
  if (d.origen === "fallback") return sinCambios(d.valor.justificacion, d.simulada);
  const aplicado = aplicarAjustesRutas(rutas, d.valor.ajustes);
  if (!aplicado) return sinCambios(JUSTIFICACION_MOTOR, d.simulada);
  return { ...aplicado, justificacion: d.valor.justificacion, origen: d.origen, simulada: d.simulada };
}
