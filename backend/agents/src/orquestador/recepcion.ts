// El camino de una señal en el orquestador (flujo 4). Decide; no ejecuta.
// La clase OrquestadorAgent ejecuta el plan (RPC a IncidenteAgent).
//
// 1. Eco de fuente: una copia del mismo relato no es una fuente nueva.
// 1b. Actualización de una llamada: la Señal nueva del copiloto (misma fuente_raiz que una
//     señal ya unida a un incidente abierto) va al mismo incidente, sin regla ni Jev.
// 2. Descarte: una señal de monitoreo que Jev no ve como hecho delictual.
// 3. Unión contra el índice de incidentes abiertos (regla; Jev desempata).
// 4. Nueva: una llamada abre al momento. Un post abre solo con otra fuente independiente
//    sobre el mismo hecho. Si no, queda en espera y no avisa a nadie.
//
// Jev entra por `deps.mismoHecho`: así este módulo es puro y se prueba sin red.

import { confianzaGrupo, pJev } from "../autonomia";
import { CONFIG } from "../config";
import type { NarrativaIA, RazonUnion, ResumenIncidente, Senal } from "../contrato";
import { buscarEco, horaSenal, msSenal, type Eco, type RegistroSenal } from "./eco";
import { PARAMETROS_ORQUESTADOR } from "./parametros";
import {
  candidatosUnion,
  evaluarUnion,
  PARAMETROS_UNION,
  razonUnion,
  tipoDeSenal,
  type EvaluacionUnion,
} from "./union";

export interface DepsRecepcion {
  /** P(la señal describe el mismo hecho que el incidente). Jev Noul con respaldo de reglas. */
  mismoHecho(senal: Senal, inc: ResumenIncidente, evaluacion: EvaluacionUnion): Promise<number>;
  /**
   * Narrativa del agente de IA (T30) para una unión que decidió Jev. Opcional: sin ella, o si
   * devuelve null, queda solo la razón de la regla. Nunca cambia el veredicto.
   */
  narrar?(senal: Senal, inc: ResumenIncidente, evaluacion: EvaluacionUnion, razon: RazonUnion): Promise<NarrativaIA | null>;
}

export interface ContextoRecepcion {
  /** Índice de incidentes abiertos. */
  indice: readonly ResumenIncidente[];
  /** Señales recientes que el orquestador ya vio (incluye las que están en espera). */
  registros: readonly RegistroSenal[];
}

export type PlanRecepcion =
  | { accion: "eco"; eco: Eco; incidente_id: string | null; texto: string }
  | { accion: "descartada"; texto: string }
  | { accion: "unida"; incidente_id: string; razon: RazonUnion; texto: string }
  | {
      accion: "abierto";
      /** Señales que abren el incidente: la nueva primero y luego las que estaban en espera. */
      senales: Senal[];
      motivo: string;
      /** Señales en espera que pasan al incidente. */
      companeras: string[];
      texto: string;
    }
  | { accion: "en_espera"; texto: string };

export const UMBRALES_RECEPCION = {
  hecho_delictual: CONFIG.autonomia.hecho_delictual,
  abrir_incidente: CONFIG.autonomia.abrir_incidente,
  jev_mismo_hecho: CONFIG.union.jev_mismo_hecho,
  fuentes_independientes: PARAMETROS_ORQUESTADOR.apertura.fuentes_independientes,
  ventana_espera_min: PARAMETROS_ORQUESTADOR.apertura.ventana_espera_min,
  max_consultas_jev: PARAMETROS_ORQUESTADOR.union.max_consultas_jev,
};

export type UmbralesRecepcion = typeof UMBRALES_RECEPCION;

// ─── Helpers puros ───────────────────────────────────────────────────────────

/** P(hecho delictual) de una señal: lo que dijo Jev en la ingesta o su confianza. */
export function pDelito(s: Senal): number {
  return pJev(s);
}

/** Una señal de monitoreo bajo el umbral de hecho delictual se descarta. Una llamada nunca. */
export function esDescartable(s: Senal, umbral = UMBRALES_RECEPCION.hecho_delictual): boolean {
  return s.puerta === "monitoreo" && s.clasificacion !== null && s.clasificacion.es_delito < umbral;
}

/** P de que al menos una de las señales sea verdad (fuentes independientes). */
export function probabilidadGrupo(senales: readonly Senal[]): number {
  return confianzaGrupo(senales);
}

/** Cuántas fuentes raíz distintas hay. */
export function fuentesIndependientes(senales: readonly Pick<Senal, "fuente_raiz">[]): number {
  return new Set(senales.map((s) => s.fuente_raiz)).size;
}

/** Una señal en espera vista como un incidente, para aplicarle la misma regla de unión. */
export function resumenVirtual(s: Senal): ResumenIncidente {
  return {
    id: s.id,
    version: 0,
    estado: "abierto",
    tipo: tipoDeSenal(s),
    gravedad: s.clasificacion?.gravedad ?? null,
    prioridad: null,
    arma: s.datos?.arma ?? null,
    vehiculo: s.datos?.vehiculo ?? null,
    comuna_actual: s.comuna,
    lat: s.lat,
    lon: s.lon,
    ruta_probable: null,
    ultima_senal_en: horaSenal(s),
    centrales: [],
    unidades_pedidas: [],
    origen: s.puerta,
    fuentes_independientes: 1,
    simulada: s.simulada,
  };
}

/**
 * Registro anterior con la misma `fuente_raiz` que ya está en un incidente abierto (la señal
 * abrió el incidente o se unió a él). Es una actualización del mismo relato, por ejemplo la
 * Señal n=2 del copiloto de una llamada. Null si no hay.
 */
export function mismaFuenteEnIncidente(senal: Senal, ctx: ContextoRecepcion): RegistroSenal | null {
  const abiertos = new Set(ctx.indice.filter((i) => i.estado === "abierto").map((i) => i.id));
  const candidatos = ctx.registros
    .filter(
      (r) =>
        r.senal.id !== senal.id &&
        r.senal.fuente_raiz === senal.fuente_raiz &&
        (r.estado === "unida" || r.estado === "abierto") &&
        r.incidente_id !== null &&
        abiertos.has(r.incidente_id),
    )
    .sort((a, b) => b.t_ms - a.t_ms);
  return candidatos[0] ?? null;
}

/** Razón de unión para una actualización de la misma fuente. */
export function razonMismaFuente(senal: Senal, previo: RegistroSenal): RazonUnion {
  const minutos = Math.round((msSenal(senal) - previo.t_ms) / 60_000);
  const origen = senal.puerta === "llamada" ? "la misma llamada" : "la misma fuente";
  return {
    ventana_ok: true,
    distancia_ok: true,
    tipo_ok: true,
    vehiculo_ok: null,
    minutos: Number.isFinite(minutos) ? minutos : null,
    distancia_m: null,
    decidio: "regla",
    jev_p: null,
    // Un avistamiento de patrulla (fuente "terreno") comparte raíz con la llamada: no es «la misma
    // fuente», es otra patrulla que ve el auto de esa llamada.
    texto:
      senal.fuente === "terreno"
        ? `Unida por la regla: ${/El móvil (\S+) ve/.exec(senal.extracto)?.[1] ?? "una patrulla"} ve el auto de la misma llamada.`
        : `Unida por la regla: actualización de ${origen} (señal ${previo.senal.id}).`,
  };
}

/** El contexto con solo lo del mismo mundo que la señal: simulado con simulado, real con real. */
export function separarSimulado(senal: Pick<Senal, "simulada">, ctx: ContextoRecepcion): ContextoRecepcion {
  return {
    indice: ctx.indice.filter((i) => i.simulada === senal.simulada),
    registros: ctx.registros.filter((r) => r.senal.simulada === senal.simulada),
  };
}

/** La narrativa es un extra: si el agente falla, la unión sigue con la razón de la regla. */
async function narrarSinFallar(
  deps: DepsRecepcion,
  senal: Senal,
  inc: ResumenIncidente,
  e: EvaluacionUnion,
  razon: RazonUnion,
): Promise<NarrativaIA | null> {
  try {
    return (await deps.narrar?.(senal, inc, e, razon)) ?? null;
  } catch {
    return null;
  }
}

// ─── Decisión ────────────────────────────────────────────────────────────────

/** Decide qué hacer con una señal nueva. No escribe nada. */
export async function decidirSenal(
  senal: Senal,
  ctxCompleto: ContextoRecepcion,
  deps: DepsRecepcion,
  umbrales: UmbralesRecepcion = UMBRALES_RECEPCION,
): Promise<PlanRecepcion> {
  // Lo simulado (replay) y lo real no se mezclan: ni eco, ni unión, ni apertura conjunta.
  const ctx = separarSimulado(senal, ctxCompleto);
  // 1. Eco de fuente.
  const eco = buscarEco(senal, ctx.registros);
  if (eco) {
    const motivo = { fuente_raiz: "misma fuente raíz", url: "misma URL", texto: "texto casi igual" }[eco.motivo];
    return {
      accion: "eco",
      eco,
      incidente_id: eco.original.incidente_id,
      texto: `Copia de la señal ${eco.original.senal.id} (${motivo}): cuenta como la misma fuente.`,
    };
  }

  // 1b. Actualización de la misma llamada: un incidente, un expediente.
  const misma = mismaFuenteEnIncidente(senal, ctx);
  if (misma) {
    const razon = razonMismaFuente(senal, misma);
    return { accion: "unida", incidente_id: misma.incidente_id as string, razon, texto: razon.texto };
  }

  // 2. Ruido.
  if (esDescartable(senal, umbrales.hecho_delictual)) {
    const p = senal.clasificacion?.es_delito ?? 0;
    return { accion: "descartada", texto: `No parece un hecho delictual (P = ${p.toFixed(2)}).` };
  }

  // 3. Unión contra el índice.
  const candidatos = candidatosUnion(senal, ctx.indice);
  const porRegla = candidatos.find((c) => c.veredicto === "unir");
  if (porRegla) {
    const razon = razonUnion(porRegla, "regla", null);
    return { accion: "unida", incidente_id: porRegla.incidente_id, razon, texto: razon.texto };
  }
  let mejor: { e: EvaluacionUnion; p: number } | null = null;
  for (const e of candidatos.filter((c) => c.veredicto === "dudoso").slice(0, umbrales.max_consultas_jev)) {
    const inc = ctx.indice.find((i) => i.id === e.incidente_id);
    if (!inc) continue;
    const p = await deps.mismoHecho(senal, inc, e);
    if (p >= umbrales.jev_mismo_hecho && (!mejor || p > mejor.p)) mejor = { e, p };
  }
  if (mejor) {
    const razon = razonUnion(mejor.e, "jev", Math.round(mejor.p * 100) / 100);
    const elegido = mejor.e.incidente_id;
    const inc = ctx.indice.find((i) => i.id === elegido);
    const justificacion = inc && deps.narrar ? await narrarSinFallar(deps, senal, inc, mejor.e, razon) : null;
    if (justificacion) {
      mejor.e.justificacion = justificacion;
      razon.justificacion = justificacion;
    }
    return { accion: "unida", incidente_id: mejor.e.incidente_id, razon, texto: razon.texto };
  }

  // 4a. Una llamada abre al momento.
  if (senal.puerta === "llamada") {
    return {
      accion: "abierto",
      senales: [senal],
      motivo: "llamada",
      companeras: [],
      texto: "Llamada: se abre un incidente al momento.",
    };
  }

  // 4b. Un post abre con otra fuente independiente sobre el mismo hecho.
  const t = msSenal(senal);
  const ventanaMs = umbrales.ventana_espera_min * 60_000;
  const enEspera = ctx.registros
    .filter(
      (r) =>
        r.estado === "en_espera" &&
        r.senal.id !== senal.id &&
        r.senal.fuente_raiz !== senal.fuente_raiz &&
        Math.abs(r.t_ms - t) <= ventanaMs,
    )
    .sort((a, b) => a.t_ms - b.t_ms || a.senal.id.localeCompare(b.senal.id));

  const companeras: Senal[] = [];
  let consultas = 0;
  for (const r of enEspera) {
    const virtual = resumenVirtual(r.senal);
    const e = evaluarUnion(senal, virtual, PARAMETROS_UNION);
    if (e.veredicto === "unir") companeras.push(r.senal);
    else if (e.veredicto === "dudoso" && consultas < umbrales.max_consultas_jev) {
      consultas += 1;
      if ((await deps.mismoHecho(senal, virtual, e)) >= umbrales.jev_mismo_hecho) companeras.push(r.senal);
    }
  }

  const grupo = [senal, ...companeras];
  const fuentes = fuentesIndependientes(grupo);
  const p = probabilidadGrupo(grupo);
  if (fuentes >= umbrales.fuentes_independientes && p >= umbrales.abrir_incidente) {
    return {
      accion: "abierto",
      senales: grupo,
      motivo: `${fuentes} fuentes independientes`,
      companeras: companeras.map((s) => s.id),
      texto: `${fuentes} fuentes independientes sobre el mismo hecho (P = ${p.toFixed(2)}): se abre un incidente.`,
    };
  }

  return {
    accion: "en_espera",
    texto:
      fuentes >= umbrales.fuentes_independientes
        ? `Hay ${fuentes} fuentes, pero P = ${p.toFixed(2)} no alcanza para abrir. Queda en espera.`
        : "Señal suelta, sin respaldo: se guarda y no avisa a nadie.",
  };
}
