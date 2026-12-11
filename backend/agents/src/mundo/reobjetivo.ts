// Re-objetivo por cambio de ruta (#43, D30). El sistema propone y ejecuta tras la ventana de
// veto (D32): el operador frena o cambia.
//
// El criminal puede cambiarse de ruta en un cruce (src/criminal/criminal.ts, trazarHuida), pero
// el sistema no ve el sorteo (D30): solo ve las señales que van llegando. Cuando una señal nueva
// hace que el plan cambie su primera ruta (la más probable termina en otro lado), a cada unidad
// con misión en el incidente se le propone ir al punto de intercepción que el motor le calculó
// en el plan nuevo (PlanTactico.puntos).
//
// - La propuesta es normal: va a la bandeja de la central dueña, pasa por el supervisor y espera
//   la ventana de veto (o la decisión del operador). Hasta entonces la unidad sigue al punto viejo.
// - Al confirmarla (o tras la ventana de veto), CentralAgent.decidirPropuesta la despacha al
//   punto nuevo (misionAlDecidir). Al cambiarla, la versión cambiada se ejecuta.
// - Entra solo el plan del incidente (la vista del sistema). La ruta sorteada del criminal nunca
//   llega aquí: no es parte de la entrada.
//
// Puro: se prueba en Node.

import type { Coordenada, Decision, PlanTactico, PuntoIntercepcion, Propuesta, RutaProbable, Unidad } from "../contrato";
import { idDeterminista } from "../ids";
import { distanciaM } from "../tactico";
import { MARCA_CERCANA } from "./cercana";
import { MARCA_CONTACTO } from "./contacto";
import { MARCA_RECORTE } from "./recorte";
import { ACCIONES_DESPACHO } from "./despacho";

/** Marca de las propuestas de este módulo (va al inicio del motivo). */
export const MARCA_REOBJETIVO = "Re-objetivo";

/** Reglas del re-objetivo. Valores de simulación, configurables. */
export const REGLAS_REOBJETIVO = {
  /** La primera ruta cambió si su final queda a más de esto del final anterior, metros. */
  cambio_ruta_m: 300,
  /** Un punto nuevo a menos de esto del destino actual no es un re-objetivo, metros. */
  punto_igual_m: 150,
} as const;

export type ReglasReobjetivo = { [K in keyof typeof REGLAS_REOBJETIVO]: number };

/** Propuestas que vienen del mundo vivo, no del plan: un plan nuevo no las vence. */
export function esPropuestaDelMundo(p: Pick<Propuesta, "motivo">): boolean {
  return p.motivo.startsWith(MARCA_CERCANA) || p.motivo.startsWith(MARCA_REOBJETIVO) || p.motivo.startsWith(MARCA_CONTACTO) || p.motivo.startsWith(MARCA_RECORTE);
}

/** La ruta más probable del plan, o null. */
export function primeraRuta(plan: Pick<PlanTactico, "prediccion"> | null): RutaProbable | null {
  const rutas = (plan?.prediccion.rutas ?? []).filter((r) => r.polilinea.length >= 2);
  return [...rutas].sort((a, b) => b.probabilidad - a.probabilidad || (a.id < b.id ? -1 : 1))[0] ?? null;
}

/**
 * Misión vigente de cada unidad en el incidente: su última propuesta de despacho confirmada
 * (la decisión más reciente manda). Solo unidades que siguen en la misión (no en ronda).
 */
export function misionesVigentes(
  propuestas: readonly Propuesta[],
  decisiones: readonly Pick<Decision, "propuesta_id" | "resultado" | "hora">[],
  unidades: readonly Pick<Unidad, "id" | "estado">[] | null = null,
): Propuesta[] {
  const hora = new Map(decisiones.filter((d) => d.resultado === "confirmada").map((d) => [d.propuesta_id, Date.parse(d.hora)]));
  const estado = unidades ? new Map(unidades.map((u) => [u.id, u.estado])) : null;
  const horaDe = (p: Propuesta) => {
    const h = hora.get(p.id) ?? Date.parse(p.creada_en);
    return Number.isFinite(h) ? h : 0;
  };
  const porUnidad = new Map<string, { p: Propuesta; h: number }>();
  for (const p of propuestas) {
    if (p.estado !== "confirmada" || !p.unidad || !ACCIONES_DESPACHO.has(p.accion)) continue;
    const h = horaDe(p);
    const previa = porUnidad.get(p.unidad);
    // A igual hora, la que está después en la bitácora.
    if (!previa || h >= previa.h) porUnidad.set(p.unidad, { p, h });
  }
  const enMision = (id: string) => {
    if (!estado) return true;
    const e = estado.get(id);
    return e !== undefined && e !== "disponible" && e !== "fuera_de_servicio";
  };
  return [...porUnidad.values()]
    .map((x) => x.p)
    .filter((p) => enMision(p.unidad!))
    .sort((a, b) => (a.unidad! < b.unidad! ? -1 : 1));
}

export interface EntradaReobjetivo {
  incidente: { id: string; simulada: boolean };
  /** Plan táctico vigente del incidente (lo que ve el sistema). */
  plan: PlanTactico | null;
  propuestas: readonly Propuesta[];
  decisiones: readonly Decision[];
  /** Unidades con su estado actual. Sin ellas, cuenta toda misión confirmada. */
  unidades?: readonly Pick<Unidad, "id" | "estado">[] | null;
  /** Final de la primera ruta la última vez que se miró. Null: primera vez. */
  ruta_vista: Coordenada | null;
  ahora: string;
  plazo_s?: number;
  reglas?: Partial<ReglasReobjetivo>;
}

export interface ResultadoReobjetivo {
  /** Final de la primera ruta ahora: se guarda para la próxima revisión. */
  ruta_vista: Coordenada | null;
  /** true si la primera ruta cambió desde la revisión anterior. */
  cambio: boolean;
  /** Propuestas nuevas, pendientes de la central dueña. */
  propuestas: Propuesta[];
  /** Re-objetivos pendientes de la misma unidad que la nueva reemplaza (vencen). */
  reemplazadas: Propuesta[];
  notas: string[];
}

const redondear = (x: number) => Math.round(x * 1e5) / 1e5;
const minutos = (s: number) => Math.max(1, Math.round(s / 60));

/** El punto que el motor le dio a la unidad en el plan: primero en la ruta nueva, si no en otra. */
function puntoDe(plan: PlanTactico, unidad: string, ruta: string): PuntoIntercepcion | null {
  const suyos = plan.puntos.filter((x) => x.unidad === unidad);
  return suyos.find((x) => x.ruta === ruta) ?? suyos[0] ?? null;
}

/**
 * Si la primera ruta del plan cambió, propone a cada unidad con misión el punto nuevo del motor.
 * Una sola propuesta por unidad y punto (ID determinista); una más nueva reemplaza a la pendiente.
 */
export async function proponerReobjetivo(e: EntradaReobjetivo): Promise<ResultadoReobjetivo> {
  const reglas = { ...REGLAS_REOBJETIVO, ...e.reglas };
  const notas: string[] = [];
  const primera = primeraRuta(e.plan);
  if (!e.plan || !primera) return { ruta_vista: e.ruta_vista, cambio: false, propuestas: [], reemplazadas: [], notas };
  const fin = primera.polilinea[primera.polilinea.length - 1];
  const cambio = e.ruta_vista !== null && distanciaM(e.ruta_vista, fin) > reglas.cambio_ruta_m;
  const vacio = { ruta_vista: fin, cambio, propuestas: [], reemplazadas: [], notas };
  if (!cambio) return vacio;

  const plan = e.plan;
  const existentes = new Set(e.propuestas.map((p) => p.id));
  const propuestas: Propuesta[] = [];
  const reemplazadas: Propuesta[] = [];
  const pct = Math.round(primera.probabilidad * 100);
  for (const m of misionesVigentes(e.propuestas, e.decisiones, e.unidades ?? null)) {
    // La unidad de contacto va detrás del auto (src/mundo/contacto.ts): no se la manda a un punto.
    if (m.motivo.startsWith(MARCA_CONTACTO)) continue;
    const unidad = m.unidad!;
    const punto = puntoDe(plan, unidad, primera.id);
    if (!punto) {
      notas.push(`${unidad}: el motor no le dio un punto en el plan nuevo. Sigue a su destino; decide el operador.`);
      continue;
    }
    if (distanciaM([m.destino.lon, m.destino.lat], [punto.lon, punto.lat]) <= reglas.punto_igual_m) continue;
    const id = await idDeterminista("pro", `${e.incidente.id}:reobjetivo:${unidad}:${redondear(punto.lat)},${redondear(punto.lon)}`);
    if (existentes.has(id)) continue;
    reemplazadas.push(
      ...e.propuestas.filter((p) => p.unidad === unidad && p.estado === "pendiente" && p.motivo.startsWith(MARCA_REOBJETIVO)),
    );
    const llega = punto.eta_unidad !== null ? ` Llega en ~${minutos(punto.eta_unidad)} min` : "";
    const margen = punto.margen !== null ? `${llega ? "," : " Llega"} ${Math.round(punto.margen)} s antes que el auto.` : llega ? "." : "";
    const plazo_s = e.plazo_s ?? 15;
    propuestas.push({
      id,
      incidente_id: e.incidente.id,
      central: m.central,
      unidad,
      rol: m.rol,
      destino: { lat: punto.lat, lon: punto.lon, nombre: `Punto de intercepción nuevo (ruta ${primera.id})` },
      ruta: [],
      eta: punto.eta_unidad,
      margen: punto.margen,
      motivo:
        `${MARCA_REOBJETIVO}: con la señal nueva, la ruta más probable cambió (${primera.id}, ${pct} %). ` +
        `El motor propone mover ${unidad} a un punto nuevo.${llega}${margen} ` +
        `Se ejecuta en ${plazo_s} s, salvo que el operador frene o cambie. Simulado.`,
      evidencia: [...new Set([...primera.senales, ...m.evidencia])],
      accion: m.accion,
      autonomia: "veto",
      estado: "pendiente",
      version_plan: plan.version,
      creada_en: e.ahora,
      vence_en: new Date(Date.parse(e.ahora) + plazo_s * 1000).toISOString(),
      simulada: e.incidente.simulada || m.simulada,
    });
  }
  return { ...vacio, propuestas, reemplazadas };
}
