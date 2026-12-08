// Lógica pura de la CentralAgent: quién es la central, sus unidades, su bandeja de propuestas,
// sus decisiones, avisos y alertas. (Vive en src/copiloto/ junto a la central; no depende del
// copiloto de voz.)
//
// Reglas:
// - Cada central decide solo sobre SUS unidades: propuesta.central === central.
// - La vista general ("general") ve todo y no confirma nada.
// - Una decisión dice quién (operador), cuándo (hora) y sobre qué versión del plan.
//
// Puro: se prueba en Node.

import { z } from "zod";
import { COMUNAS_SANTIAGO } from "../config";
import type {
  AlertaVigia,
  Aviso,
  CambioEjecutado,
  Central,
  CentralId,
  DatosDecision,
  Decision,
  EstadoCentral,
  EstadoUnidad,
  Propuesta,
  RolUnidad,
  Unidad,
} from "../contrato";
import { CENTRAL_CARABINEROS, CENTRAL_GENERAL, CENTRAL_PDI, CENTRAL_SAMU, comunaDeCentral } from "../ids";
import { textoCambioEjecutado } from "../incidente/alternativas";
import { ejecucionAlDecidir } from "../mundo/despacho";

/** Avisos, alertas y decisiones que se guardan (las más nuevas). */
export const LIMITE_HISTORIAL = 50;

// ─── Quién es la central ─────────────────────────────────────────────────────

/** La Central a partir de su ID. Null si el ID no es válido. */
export function describirCentral(id: CentralId): Central | null {
  if (id === CENTRAL_GENERAL) {
    return { id, tipo: "general", nombre: "Vista general", fuerza: null, comuna: null };
  }
  if (id === CENTRAL_CARABINEROS) {
    return { id, tipo: "carabineros", nombre: "Carabineros", fuerza: { tipo: "carabineros", comuna: null }, comuna: null };
  }
  if (id === CENTRAL_PDI) {
    return { id, tipo: "pdi", nombre: "PDI", fuerza: { tipo: "pdi", comuna: null }, comuna: null };
  }
  if (id === CENTRAL_SAMU) {
    return { id, tipo: "samu", nombre: "SAMU", fuerza: null, comuna: null };
  }
  const codigo = comunaDeCentral(id);
  const comuna = codigo ? COMUNAS_SANTIAGO.find((c) => c.codigo === codigo) : undefined;
  if (!comuna) return null;
  return {
    id,
    tipo: "municipal",
    nombre: `Seguridad municipal de ${comuna.nombre}`,
    fuerza: { tipo: "seguridad_municipal", comuna: comuna.codigo },
    comuna: comuna.codigo,
  };
}

/** La vista general no confirma nada. */
export function puedeDecidir(central: CentralId): boolean {
  return central !== CENTRAL_GENERAL;
}

// ─── Unidades ────────────────────────────────────────────────────────────────

const ESTADOS_UNIDAD = ["disponible", "asignada", "en_ruta", "ocupada", "fuera_de_servicio"] as const satisfies readonly EstadoUnidad[];

/** Valida una Unidad que llega del front, del replay o de un GPS. */
export const unidadSchema = z.object({
  id: z.string().min(1),
  fuerza: z.enum(["seguridad_municipal", "carabineros", "pdi"]),
  central: z.string().min(1),
  comuna: z.string().nullable(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  estado: z.enum(ESTADOS_UNIDAD),
  actualizada_en: z.string().min(1),
  simulada: z.boolean(),
}) satisfies z.ZodType<Unidad>;

export type ResultadoUnidad = { ok: true; unidades: Unidad[]; cambio: boolean } | { ok: false; error: string };

/**
 * Agrega o reemplaza una unidad. Solo acepta unidades de esta central. Un GPS más viejo que
 * el guardado no pisa al nuevo (los mensajes pueden llegar desordenados).
 */
export function actualizarUnidades(central: CentralId, unidades: readonly Unidad[], entrada: unknown): ResultadoUnidad {
  const r = unidadSchema.safeParse(entrada);
  if (!r.success) return { ok: false, error: `Unidad no válida: ${r.error.issues[0]?.message ?? "formato"}` };
  const u = r.data;
  if (u.central !== central) {
    return { ok: false, error: `La unidad ${u.id} es de la central ${u.central}, no de ${central}` };
  }
  const i = unidades.findIndex((x) => x.id === u.id);
  if (i < 0) return { ok: true, unidades: [...unidades, u], cambio: true };
  const actual = unidades[i];
  if (Date.parse(actual.actualizada_en) > Date.parse(u.actualizada_en)) {
    return { ok: true, unidades: [...unidades], cambio: false };
  }
  const nuevas = [...unidades];
  nuevas[i] = u;
  return { ok: true, unidades: nuevas, cambio: true };
}

/**
 * Libera una unidad que no es del mundo vivo (la deja el replay o un GPS en `state.unidades`):
 * queda disponible, sin misión, con la hora `ahora`. Null si esa central no la tiene.
 * Así reiniciar el mundo no se corta en una unidad del replay que quedó en ruta.
 */
export function liberarUnidad(unidades: readonly Unidad[], id: string, ahora: string): { unidades: Unidad[]; unidad: Unidad } | null {
  const i = unidades.findIndex((u) => u.id === id);
  if (i < 0) return null;
  const { mision: _mision, ...resto } = unidades[i];
  const unidad: Unidad = { ...resto, estado: "disponible", actualizada_en: ahora };
  const nuevas = [...unidades];
  nuevas[i] = unidad;
  return { unidades: nuevas, unidad };
}

// ─── Bandeja de propuestas ───────────────────────────────────────────────────

export type ResultadoBandeja = { aceptada: true; bandeja: Propuesta[] } | { aceptada: false; motivo: string };

/**
 * Agrega una propuesta a la bandeja. Solo las de esta central. Idempotente por `p.id`: si ya
 * está, la reemplaza (así llega también un cambio de estado, ej. "vencida").
 * Una propuesta ya decidida aquí no vuelve a "pendiente".
 */
export function agregarPropuesta(central: CentralId, bandeja: readonly Propuesta[], p: Propuesta): ResultadoBandeja {
  if (!puedeDecidir(central)) return { aceptada: false, motivo: "La vista general no recibe propuestas" };
  if (p.central !== central) {
    return { aceptada: false, motivo: `La propuesta ${p.id} es para la central ${p.central}, no para ${central}` };
  }
  const i = bandeja.findIndex((x) => x.id === p.id);
  if (i < 0) return { aceptada: true, bandeja: [...bandeja, p] };
  const actual = bandeja[i];
  const decidida = actual.estado === "confirmada" || actual.estado === "cambiada" || actual.estado === "frenada";
  const nueva = decidida && p.estado === "pendiente" ? { ...p, estado: actual.estado } : p;
  const salida = [...bandeja];
  salida[i] = nueva;
  return { aceptada: true, bandeja: salida };
}

/** Propuestas que esperan una decisión. */
export function pendientes(bandeja: readonly Propuesta[]): Propuesta[] {
  return bandeja.filter((p) => p.estado === "pendiente");
}

/**
 * La propuesta pendiente más reciente con ese rol (y de ese incidente, si se da). Con
 * `soloSimuladas`, solo las simuladas: el replay nunca decide una propuesta real.
 */
export function buscarPendiente(
  bandeja: readonly Propuesta[],
  rol: RolUnidad | null,
  incidenteId: string | null,
  soloSimuladas = false,
): Propuesta | null {
  const candidatas = pendientes(bandeja).filter(
    (p) =>
      (rol === null || p.rol === rol) &&
      (incidenteId === null || p.incidente_id === incidenteId) &&
      (!soloSimuladas || p.simulada),
  );
  return candidatas.length > 0 ? candidatas[candidatas.length - 1] : null;
}

// ─── Decisiones ──────────────────────────────────────────────────────────────

/** Valida lo que manda el operador. `t` es opcional: la hora simulada del replay. */
export const datosDecisionSchema = z
  .object({
    resultado: z.enum(["confirmada", "cambiada", "frenada", "rechazada"]),
    operador: z.string().trim().min(1, "Falta el operador"),
    cambio: z.string().nullable().optional(),
    alternativa: z
      .object({ unidad: z.string().regex(/^[\w-]+$/, "Unidad no válida"), punto: z.string().regex(/^[\w-]+$/, "Punto no válido") })
      .optional(),
    t: z.string().optional(),
  })
  .refine((d) => d.resultado !== "cambiada" || d.alternativa !== undefined || (d.cambio ?? "").trim().length > 0, {
    message: "Si cambias la propuesta, elige otra unidad u otro punto, o di qué cambió y por qué",
    path: ["cambio"],
  })
  .refine((d) => d.alternativa === undefined || d.resultado === "cambiada", {
    message: "Solo un cambio lleva una alternativa",
    path: ["alternativa"],
  })
  .refine((d) => d.resultado !== "rechazada" || (d.cambio ?? "").trim().length > 0, {
    message: "Si rechazas la propuesta, di por qué",
    path: ["cambio"],
  });

/** Una propuesta creada a más de esto de la hora real es de otro reloj (replay). */
const RELOJ_REAL_MS = 60 * 60 * 1000;

/**
 * Hora de una decisión sin `t`. Real: la del clic. Simulada de replay (otro reloj, D22): la hora
 * simulada de la propuesta. Simulada del mundo vivo (reloj real): la del clic, para que la
 * bitácora diga cuándo decidió el operador.
 */
export function horaDecision(p: Pick<Propuesta, "simulada" | "creada_en"> | null, ahoraReal: string): string {
  if (!p?.simulada) return ahoraReal;
  return enRelojReal(p.creada_en, Date.parse(ahoraReal)) ? ahoraReal : p.creada_en;
}

/** true si la hora es del reloj real (lo real y el mundo vivo), no de otro reloj (replay, D22). */
export function enRelojReal(hora: string, ahoraMs: number): boolean {
  const desfase = Math.abs(ahoraMs - Date.parse(hora));
  return Number.isFinite(desfase) && desfase <= RELOJ_REAL_MS;
}

/** Prefijo del motivo de un rechazo: así quien solo lee `cambio` (argos-mcp) entiende que fue un rechazo. */
export const PREFIJO_RECHAZO = "Rechazada por el operador: ";

/** Motivo de un rechazo con el prefijo, sin repetirlo si ya viene. */
export function motivoRechazo(motivo: string): string {
  const limpio = motivo.trim().replace(/^rechazada por el operador:\s*/i, "");
  return `${PREFIJO_RECHAZO}${limpio}`;
}

/** Prefijo del motivo de un freno (ventana de veto, D32). */
export const PREFIJO_FRENO = "Frenada por el operador";

/** Motivo de un freno con el prefijo. argos-mcp frena sin motivo: queda solo el prefijo. */
export function motivoFreno(motivo: string): string {
  const limpio = motivo
    .trim()
    .replace(/^(frenada|rechazada) por el operador:?\s*/i, "")
    .trim();
  return limpio ? `${PREFIJO_FRENO}: ${limpio}` : `${PREFIJO_FRENO}.`;
}

/** DatosDecision con la hora simulada opcional (replay). */
export type DatosDecisionConHora = DatosDecision & { t?: string };

export type ResultadoPreparar = { ok: true; decision: Decision; propuesta: Propuesta } | { ok: false; error: string };

/**
 * Arma la Decision sobre una propuesta de la bandeja. Rechaza si la central es la vista
 * general, si la propuesta no es suya, si no está pendiente o si la unidad es de otra central.
 *
 * Un solo camino de decisión (D32 + #25):
 * - "rechazada" y "frenada" son el mismo rechazo explícito (`rechazada: true`, motivo en
 *   `cambio`). En la ventana de veto se guarda "frenada" (no se ejecuta); si la propuesta espera
 *   aprobación, "cambiada" (el playbook la ve como no aprobada, como en #25).
 * - "cambiada" con `alternativa` exige `cambioA`: la opción que recalculó el motor
 *   (elegirAlternativa). Es la versión que se ejecuta.
 */
export function prepararDecision(
  central: CentralId,
  estado: Pick<EstadoCentral, "bandeja" | "unidades">,
  propuestaId: string,
  entrada: unknown,
  ahora: string,
  cambioA: CambioEjecutado | null = null,
): ResultadoPreparar {
  if (!puedeDecidir(central)) return { ok: false, error: "La vista general no confirma propuestas" };
  const datos = datosDecisionSchema.safeParse(entrada);
  if (!datos.success) return { ok: false, error: datos.error.issues[0]?.message ?? "Decisión no válida" };

  const p = estado.bandeja.find((x) => x.id === propuestaId);
  if (!p) return { ok: false, error: `La propuesta ${propuestaId} no está en la bandeja de ${central}` };
  if (p.central !== central) return { ok: false, error: `La propuesta ${propuestaId} es de la central ${p.central}` };
  if (p.estado !== "pendiente") return { ok: false, error: `La propuesta ${propuestaId} ya está ${p.estado}` };
  if (p.unidad) {
    const u = estado.unidades.find((x) => x.id === p.unidad);
    if (u && u.central !== central) return { ok: false, error: `La unidad ${p.unidad} es de la central ${u.central}` };
  }

  const { resultado, alternativa } = datos.data;
  const motivo = (datos.data.cambio ?? "").trim();
  if (alternativa && !cambioA) return { ok: false, error: "No se pudo recalcular la alternativa elegida" };
  if (cambioA && cambioA.unidad !== p.unidad) {
    const u = estado.unidades.find((x) => x.id === cambioA.unidad);
    if (u && u.central !== central) return { ok: false, error: `La unidad ${cambioA.unidad} es de la central ${u.central}` };
  }

  const base = {
    propuesta_id: p.id,
    incidente_id: p.incidente_id,
    central,
    operador: datos.data.operador,
    hora: datos.data.t ?? ahora,
    version_plan: p.version_plan,
    decidido_por: "operador" as const,
  };
  let decision: Decision;
  if (resultado === "rechazada" || resultado === "frenada") {
    // Frenar = rechazar: rechazo explícito con motivo. En la ventana de veto, "frenada".
    const enVentana = p.autonomia === "veto";
    decision = {
      ...base,
      resultado: enVentana ? "frenada" : "cambiada",
      rechazada: true,
      cambio: enVentana ? motivoFreno(motivo) : motivoRechazo(motivo),
    };
  } else if (resultado === "cambiada") {
    decision = {
      ...base,
      resultado,
      // Con la versión cambiada, el texto sale de la opción recalculada (lo que se ejecuta).
      cambio: (cambioA ? textoCambioEjecutado(p, cambioA) : motivo).slice(0, 500),
      ...(cambioA ? { cambio_a: cambioA } : {}),
    };
  } else {
    decision = { ...base, resultado, cambio: null };
  }
  return { ok: true, decision, propuesta: p };
}

const ESTADO_POR_ACCION: Partial<Record<Propuesta["accion"], EstadoUnidad>> = {
  "unidad.despachar": "asignada",
  "ruta.cortar": "asignada",
};

/**
 * Aplica una decisión al estado: marca la propuesta, guarda la decisión y, si la decisión
 * ejecuta un despacho (confirmado o cambiado, ver ejecucionAlDecidir), deja "asignada" la unidad
 * que sale (la de la versión cambiada, si la hay). Devuelve también la unidad que cambió (o null).
 */
export function aplicarDecision(
  estado: Pick<EstadoCentral, "bandeja" | "unidades" | "decisiones">,
  decision: Decision,
): { bandeja: Propuesta[]; unidades: Unidad[]; decisiones: Decision[]; unidad: Unidad | null } {
  let propuesta: Propuesta | null = null;
  const bandeja = estado.bandeja.map((p) => {
    if (p.id !== decision.propuesta_id) return p;
    propuesta = { ...p, estado: decision.resultado };
    return propuesta;
  });
  const decisiones = [...estado.decisiones.filter((d) => d.propuesta_id !== decision.propuesta_id), decision].slice(
    -LIMITE_HISTORIAL,
  );

  let unidad: Unidad | null = null;
  let unidades = [...estado.unidades];
  const p = propuesta as Propuesta | null;
  const nuevoEstado = p ? ESTADO_POR_ACCION[p.accion] : undefined;
  const sale = p ? ejecucionAlDecidir(p, decision) : null;
  if (sale && nuevoEstado) {
    unidades = unidades.map((u) => {
      if (u.id !== sale.unidad) return u;
      unidad = { ...u, estado: nuevoEstado, actualizada_en: decision.hora };
      return unidad;
    });
  }
  return { bandeja: recortarBandeja(bandeja), unidades, decisiones, unidad };
}

/** Deja todas las pendientes y las últimas decididas. */
export function recortarBandeja(bandeja: readonly Propuesta[]): Propuesta[] {
  const decididas = bandeja.filter((p) => p.estado !== "pendiente");
  const quitar = new Set(decididas.slice(0, Math.max(0, decididas.length - LIMITE_HISTORIAL)).map((p) => p.id));
  return bandeja.filter((p) => !quitar.has(p.id));
}

// ─── Incidentes, avisos y alertas ────────────────────────────────────────────

export function sumarIncidente(incidentes: readonly string[], id: string): string[] {
  return incidentes.includes(id) ? [...incidentes] : [...incidentes, id];
}

export function agregarAviso(avisos: readonly Aviso[], aviso: Aviso): Aviso[] {
  const igual = (a: Aviso) => a.incidente_id === aviso.incidente_id && a.texto === aviso.texto && a.enviado_en === aviso.enviado_en;
  if (avisos.some(igual)) return [...avisos];
  return [...avisos, aviso].slice(-LIMITE_HISTORIAL);
}

export function agregarAlerta(alertas: readonly AlertaVigia[], alerta: AlertaVigia): AlertaVigia[] {
  const sin = alertas.filter((a) => a.id !== alerta.id);
  return [...sin, alerta].slice(-LIMITE_HISTORIAL);
}

/**
 * Una central municipal recibe las alertas del vigía de su comuna. Carabineros, PDI y la
 * vista general no tienen límite comunal: reciben todas las que les lleguen.
 */
export function aceptaAlerta(central: Central | null, alerta: AlertaVigia): boolean {
  return central?.comuna == null || central.comuna === alerta.comuna;
}
