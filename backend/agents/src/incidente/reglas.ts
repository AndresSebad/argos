// Reglas del incidente compartido: quién se suma, tramos sin cobertura, propuestas,
// decisiones y cierre. Dueño: incidente. Puro: se prueba en Node.
//
// - Se suma la central de una comuna cuando llega una señal desde ella (CONFIG.sumar_central,
//   POR DEFINIR D19), cuando el auto cruza a ella (limite.cruzado) o cuando la ruta pasa por
//   un tramo de esa comuna sin unidad asignada (tramo.sin_cobertura).
// - Carabineros se suma si hay un arma: no tiene límite comunal.
// - Sumar es informar: la central ve todo el expediente y recibe propuestas solo sobre sus
//   unidades. Nunca hay "traspaso".

import { COMUNAS_SANTIAGO, CONFIG } from "../config";
import type {
  Accion,
  Actor,
  CentralId,
  CodigoComuna,
  Decision,
  Expediente,
  Hecho,
  Incidente,
  NivelAutonomia,
  PlanTactico,
  Propuesta,
  Senal,
  TramoSinCobertura,
  Unidad,
  VeredictoSupervisor,
} from "../contrato";
import { CENTRAL_CARABINEROS, CENTRAL_GENERAL, CENTRAL_PDI, comunaDeCentral, idCentralMunicipal } from "../ids";
import { evaluarAccion } from "../supervisor";

/** Datos para cerrar un incidente. Solo una persona cierra. */
export interface DatosCierre {
  central: CentralId;
  /** ID de la cuenta del operador, no su nombre. */
  operador: string;
  motivo: string;
  /** Solo lo corroborado pasa a D1 como hecho, para prevención. */
  corroborado: boolean;
  t?: string;
}

/** Resultado de proponer: cada propuesta con lo que dijo el supervisor. */
export interface ResultadoPropuesta {
  propuesta_id: string;
  veredicto: VeredictoSupervisor;
}

/** Una central que el sistema quiere sumar, con su motivo. */
export interface SumaSugerida {
  central: CentralId;
  motivo: string;
}

/** Nombre de la comuna para los textos. Si no se conoce, el código. */
export function nombreComuna(codigo: CodigoComuna): string {
  return COMUNAS_SANTIAGO.find((c) => c.codigo === codigo)?.nombre ?? codigo;
}

function yaSumada(inc: Incidente, central: CentralId): boolean {
  return inc.centrales.some((c) => c.central === central);
}

/**
 * Central de la comuna de origen: la primera central municipal sumada o, si no hay, la de la
 * comuna actual. Es la que aprueba lo que no tiene dueño de unidad (cerrar, avisos sin respaldo).
 */
export function centralDeOrigen(inc: Pick<Incidente, "centrales" | "comuna_actual">): CentralId | null {
  const municipal = inc.centrales.find((c) => comunaDeCentral(c.central) !== null);
  if (municipal) return municipal.central;
  if (inc.comuna_actual) return idCentralMunicipal(inc.comuna_actual);
  return inc.centrales[0]?.central ?? null;
}

/** Centrales que se suman al abrir: las de las comunas de las señales. */
export function sumasAlAbrir(inc: Incidente, senales: readonly Senal[]): SumaSugerida[] {
  const salida: SumaSugerida[] = [];
  const comunas = new Set<CodigoComuna>();
  for (const s of senales) if (s.comuna) comunas.add(s.comuna);
  if (comunas.size === 0 && inc.comuna_actual) comunas.add(inc.comuna_actual);
  for (const comuna of comunas) {
    const central = idCentralMunicipal(comuna);
    if (!yaSumada(inc, central)) salida.push({ central, motivo: `El incidente ocurre en ${nombreComuna(comuna)}` });
  }
  return salida;
}

/** Centrales que se suman por una señal nueva (D19: por_senal_en_comuna). */
export function sumasPorSenal(inc: Incidente, senal: Senal): SumaSugerida[] {
  if (!CONFIG.sumar_central.por_senal_en_comuna || !senal.comuna) return [];
  const central = idCentralMunicipal(senal.comuna);
  if (yaSumada(inc, central)) return [];
  return [{ central, motivo: `Llegó una señal desde ${nombreComuna(senal.comuna)}` }];
}

/** Carabineros se suma si hay un arma. */
export function sumaPorArma(inc: Incidente): SumaSugerida | null {
  if (inc.arma !== true || yaSumada(inc, CENTRAL_CARABINEROS)) return null;
  return { central: CENTRAL_CARABINEROS, motivo: "Hay un arma: Carabineros no tiene límite comunal" };
}

/** Central de la comuna a la que cruzó el auto. */
export function sumaPorLimite(inc: Incidente, hacia: CodigoComuna): SumaSugerida | null {
  const central = idCentralMunicipal(hacia);
  if (yaSumada(inc, central)) return null;
  return { central, motivo: `El hecho entró a ${nombreComuna(hacia)}` };
}

/** Central a la que se le propone un tramo sin cobertura. */
export function sumaPorTramo(inc: Incidente, tramo: TramoSinCobertura): SumaSugerida | null {
  if (yaSumada(inc, tramo.central)) return null;
  return { central: tramo.central, motivo: `La ruta probable pasa por ${nombreComuna(tramo.comuna)} sin unidad asignada` };
}

/** Texto del aviso automático a Carabineros cuando hay un arma. */
export function textoAvisoArma(inc: Incidente): string {
  const lugar = inc.comuna_actual ? ` en ${nombreComuna(inc.comuna_actual)}` : "";
  const tipo = inc.tipo ? inc.tipo.replace(/_/g, " ") : "incidente";
  return `Posible arma en ${tipo}${lugar}. No confirmado. Avisar es informar, no ordenar.`;
}

/**
 * Tramos sin cobertura de un plan: los que calcula el plan táctico (tactico/asignacion.ts →
 * tramosSinCobertura). Ese cálculo ya usa solo la ruta delante del auto, respeta el umbral de
 * probabilidad (prob_min_tramo), corta la ruta por comuna y cuenta como cubierta una ruta con
 * una unidad de cualquier rol (también "seguir"). Cada tramo va a la central de su comuna.
 */
export function detectarSinCobertura(plan: PlanTactico): TramoSinCobertura[] {
  const salida: TramoSinCobertura[] = [];
  for (const t of plan.sin_cobertura) {
    if (!salida.some((x) => x.ruta === t.ruta && x.comuna === t.comuna)) salida.push(t);
  }
  return salida;
}

/**
 * ¿Se anota esta posición de unidad en la bitácora? Sí si es la primera, si cambió de
 * estado, o si pasaron `intervaloS` segundos desde la última anotada. Una posición más
 * vieja que la anotada no se anota.
 */
export function debeAnotarUnidad(previa: Unidad | undefined, nueva: Unidad, intervaloS: number): boolean {
  if (!previa) return true;
  const dt = Date.parse(nueva.actualizada_en) - Date.parse(previa.actualizada_en);
  if (!(dt > 0)) return false;
  if (previa.estado !== nueva.estado) return true;
  if (previa.lat === nueva.lat && previa.lon === nueva.lon) return false;
  return dt >= intervaloS * 1000;
}

// ─── Propuestas ──────────────────────────────────────────────────────────────

/** La Acción que ejecuta una propuesta si se confirma. Es lo que revisa el supervisor. */
export function accionDePropuesta(p: Propuesta, actor: Actor): Accion {
  const base = { incidente_id: p.incidente_id, actor, motivo: p.motivo };
  const tipo = p.accion;
  if (tipo.startsWith("investigacion.")) {
    return { ...base, tipo: tipo as `investigacion.${string}`, datos: { propuesta_id: p.id } };
  }
  switch (tipo) {
    case "incidente.actualizar":
      return { ...base, tipo, cambios: {} };
    case "aviso.enviar":
      return { ...base, tipo, destino: p.central, texto: p.motivo };
    case "central.sumar":
      return { ...base, tipo, central: p.central };
    case "unidad.despachar":
      return { ...base, tipo, unidad: p.unidad ?? "", central: p.central, propuesta_id: p.id };
    case "ruta.cortar":
      return { ...base, tipo, ruta: p.destino.nombre ?? p.id, central: p.central, propuesta_id: p.id };
    case "incidente.cerrar":
      return { ...base, tipo, corroborado: false };
    default:
      return { ...base, tipo: "incidente.cerrar", corroborado: false };
  }
}

/**
 * El supervisor más los controles propios de una propuesta:
 * - La vista general no confirma nada: no recibe propuestas.
 * - Despachar exige una unidad. Excepción: una propuesta a Carabineros sin unidad (el
 *   escalamiento cuando vence una aprobación). Carabineros no tiene límite comunal y su
 *   central elige la unidad al confirmar.
 * - Si hay un arma, la seguridad municipal no intercepta.
 */
export function evaluarPropuesta(
  p: Propuesta,
  inc: Incidente | null,
  incidenteDelAgente: string | null,
  actor: Actor,
): VeredictoSupervisor {
  const veredicto = evaluarAccion(accionDePropuesta(p, actor), { incidente_del_agente: incidenteDelAgente, incidente: inc });
  if (veredicto.resultado === "bloquear") return veredicto;
  const bloquear = (motivo: string): VeredictoSupervisor => ({ resultado: "bloquear", motivo, central_aprueba: null });

  if (p.central === CENTRAL_GENERAL) return bloquear("La vista general ve y coordina, pero no confirma nada");
  if (p.accion === "unidad.despachar" && !p.unidad && p.central !== CENTRAL_CARABINEROS) {
    return bloquear("Despachar exige una unidad");
  }
  if (CONFIG.tactico.arma_restringe_municipal && inc?.arma === true && p.rol === "interceptar" && comunaDeCentral(p.central) !== null) {
    return bloquear("Hay un arma: la seguridad municipal sigue y observa, no intercepta");
  }
  return veredicto;
}

/**
 * Propuestas simuladas cuyo plazo venció en la hora del escenario (`t`). El replay no tiene
 * reloj (D22): el plazo de aprobación cuenta en tiempo del escenario, no en tiempo real. Solo
 * las pendientes que esperan a una persona.
 */
export function vencidasEnEscenario(exp: Pick<Expediente, "propuestas">, t: string): Propuesta[] {
  const ahora = Date.parse(t);
  if (!Number.isFinite(ahora)) return [];
  return exp.propuestas.filter(
    (p) =>
      p.simulada &&
      p.estado === "pendiente" &&
      p.accion !== "aviso.enviar" &&
      p.vence_en !== null &&
      Number.isFinite(Date.parse(p.vence_en)) &&
      Date.parse(p.vence_en) <= ahora,
  );
}

/** La propuesta con el estado y la autonomía que le dio el supervisor. */
export function propuestaSegunVeredicto(p: Propuesta, v: VeredictoSupervisor): Propuesta {
  const estado: Propuesta["estado"] =
    v.resultado === "bloquear" ? "bloqueada" : v.resultado === "aprobacion" || v.resultado === "ejecutar_con_veto" ? "pendiente" : "confirmada";
  const autonomia: NivelAutonomia =
    v.resultado === "ejecutar"
      ? "solo"
      : v.resultado === "ejecutar_no_confirmado"
        ? "no_confirmado"
        : v.resultado === "ejecutar_con_veto"
          ? "veto"
          : "aprobacion";
  return { ...p, estado, autonomia };
}

// ─── Decisiones ──────────────────────────────────────────────────────────────

export type ResultadoValidacion<T> = { ok: true; valor: T } | { ok: false; motivo: string };

/**
 * Valida una decisión de una central: la propuesta existe, está pendiente y la central es la
 * dueña. Completa la versión del plan si falta. Una decisión repetida e igual es válida
 * (idempotente) y se marca con `repetida`.
 */
export function validarDecision(
  exp: Expediente,
  d: Decision,
): ResultadoValidacion<{ decision: Decision; propuesta: Propuesta; repetida: boolean }> {
  if (!exp.incidente) return { ok: false, motivo: "El incidente no está abierto" };
  if (d.incidente_id !== exp.incidente.id) return { ok: false, motivo: `La decisión es de otro incidente (${d.incidente_id})` };
  const propuesta = exp.propuestas.find((p) => p.id === d.propuesta_id);
  if (!propuesta) return { ok: false, motivo: `No existe la propuesta ${d.propuesta_id}` };
  if (d.central === CENTRAL_GENERAL) return { ok: false, motivo: "La vista general no confirma nada" };
  if (propuesta.central !== d.central) {
    return { ok: false, motivo: `Solo ${propuesta.central} decide sobre esta propuesta; ${d.central} no es la dueña` };
  }
  if (d.resultado === "cambiada" && !d.cambio) return { ok: false, motivo: "Cambiar una propuesta exige decir qué cambió" };

  const decision: Decision = {
    ...d,
    cambio: d.cambio ?? null,
    version_plan: Number.isFinite(d.version_plan) && d.version_plan > 0 ? d.version_plan : propuesta.version_plan,
  };
  if (propuesta.estado !== "pendiente") {
    const previa = exp.decisiones.find((x) => x.propuesta_id === d.propuesta_id);
    // Repetida solo si es la misma decisión: con «Cambiar», también la misma unidad y el mismo
    // punto. Otra alternativa sobre una propuesta ya decidida no es un reintento.
    if (
      previa &&
      previa.resultado === d.resultado &&
      previa.central === d.central &&
      (previa.rechazada === true) === (d.rechazada === true) &&
      (previa.cambio_a?.unidad ?? null) === (d.cambio_a?.unidad ?? null) &&
      (previa.cambio_a?.punto ?? null) === (d.cambio_a?.punto ?? null)
    ) {
      return { ok: true, valor: { decision: previa, propuesta, repetida: true } };
    }
    return { ok: false, motivo: `La propuesta ${d.propuesta_id} ya no está pendiente (${propuesta.estado})` };
  }
  if (exp.incidente.estado === "cerrado") return { ok: false, motivo: "El incidente está cerrado" };
  return { ok: true, valor: { decision, propuesta, repetida: false } };
}

// ─── Cierre ──────────────────────────────────────────────────────────────────

/**
 * Valida el cierre y consulta al supervisor. Si hay centrales sumadas, cierra un operador de
 * una de ellas. Si la lista está vacía, puede cerrar un operador de una central de seguridad.
 */
export function validarCierre(exp: Expediente, datos: DatosCierre, actor: Actor): ResultadoValidacion<VeredictoSupervisor> {
  const inc = exp.incidente;
  if (!inc) return { ok: false, motivo: "El incidente no está abierto" };
  if (!datos.operador) return { ok: false, motivo: "Cerrar exige el ID del operador" };
  if (datos.central === CENTRAL_GENERAL) return { ok: false, motivo: "La vista general no cierra incidentes" };
  if (inc.centrales.length > 0 && !yaSumada(inc, datos.central)) {
    return { ok: false, motivo: `${datos.central} no está sumada al incidente` };
  }
  if (inc.centrales.length === 0) {
    const comuna = comunaDeCentral(datos.central);
    const centralConocida = datos.central === CENTRAL_CARABINEROS || datos.central === CENTRAL_PDI ||
      COMUNAS_SANTIAGO.some((c) => c.codigo === comuna);
    if (!centralConocida) return { ok: false, motivo: `${datos.central} no es una central de seguridad reconocida` };
  }
  const veredicto = evaluarAccion(
    { tipo: "incidente.cerrar", incidente_id: inc.id, actor, motivo: datos.motivo, corroborado: datos.corroborado },
    { incidente_del_agente: inc.id, incidente: inc },
  );
  if (veredicto.resultado === "bloquear") return { ok: false, motivo: veredicto.motivo };
  return { ok: true, valor: veredicto };
}

/** Fila de hechos_cerrados: solo si el operador dijo que está corroborado. */
export interface HechoCerrado extends Hecho {
  cerrado_en: string;
  motivo: string;
  senales: string[];
}

/** Coordenada redondeada a 3 decimales: ~110 m de latitud y ~90 m de longitud en Santiago. */
export function redondear100m(x: number | null): number | null {
  return x === null ? null : Math.round(x * 1000) / 1000;
}

/** El hecho que pasa a D1 al cerrar. Null si no está corroborado o no se sabe la comuna. */
export function hechoDeCierre(exp: Expediente, datos: DatosCierre, t: string): HechoCerrado | null {
  const inc = exp.incidente;
  if (!inc || !datos.corroborado) return null;
  const propias = exp.senales.filter((s) => inc.senales.includes(s.id));
  const comuna = inc.comuna_actual ?? propias.find((s) => s.comuna)?.comuna ?? null;
  if (!comuna) return null;
  const horas = propias.map((s) => s.ocurrio_en).filter((h): h is string => !!h).sort((a, b) => Date.parse(a) - Date.parse(b));
  const punto = propias.find((s) => s.lat !== null && s.lon !== null);
  return {
    id: `hec_${inc.id}`,
    incidente_id: inc.id,
    tipo: inc.tipo ?? "otro",
    gravedad: inc.gravedad,
    comuna,
    // Privacidad (Ley 21.719): el hecho guarda el lugar redondeado a ~100 m, no el punto exacto.
    lat: redondear100m(punto?.lat ?? null),
    lon: redondear100m(punto?.lon ?? null),
    ocurrio_en: horas[0] ?? inc.abierto_en,
    fuentes: [...new Set(propias.map((s) => s.fuente))],
    simulada: inc.simulada,
    cerrado_en: t,
    motivo: datos.motivo,
    senales: [...inc.senales],
  };
}

// ─── Cambios manuales (incidente.actualizar) ─────────────────────────────────

/** Campos que incidente.actualizar puede cambiar. Estado, señales y centrales tienen su camino. */
const CAMPOS_EDITABLES = [
  "tipo",
  "gravedad",
  "prioridad",
  "arma",
  "vehiculo",
  "huida",
  "comuna_actual",
  "ruta_probable",
] as const satisfies readonly (keyof Incidente)[];

/**
 * Aplica los cambios de una acción incidente.actualizar. Ignora los campos que no son
 * editables (cerrar, sumar o unir tienen su propio método). Sube la versión si algo cambió.
 */
export function aplicarCambios(inc: Incidente, cambios: Partial<Incidente>, t: string): Incidente {
  const nuevo: Incidente = { ...inc };
  const destino = nuevo as unknown as Record<string, unknown>;
  for (const campo of CAMPOS_EDITABLES) {
    if (campo in cambios) destino[campo] = cambios[campo] as unknown;
  }
  if (JSON.stringify(nuevo) === JSON.stringify(inc)) return inc;
  return { ...nuevo, version: inc.version + 1, actualizado_en: t };
}
