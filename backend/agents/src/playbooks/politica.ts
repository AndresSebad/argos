// Política del playbook: qué centrales se suman, qué avisos salen solos, qué rol puede tener
// cada fuerza y cómo se escala a Carabineros cuando vence una aprobación.
// Dueño: playbook. Puro: sin bindings. Las acciones igual pasan por el supervisor
// (src/supervisor.ts) en IncidenteAgent.proponer().

import { CONFIG } from "../config";
import type {
  Audiencia,
  CentralId,
  CodigoComuna,
  Expediente,
  Incidente,
  PlanTactico,
  Propuesta,
  Punto,
  TipoFuerza,
} from "../contrato";
import { idDeterminista, CENTRAL_CARABINEROS, CENTRAL_GENERAL, CENTRAL_PDI, CENTRAL_SAMU, comunaDeCentral, idCentralMunicipal } from "../ids";
import type { AvisoPlaybook, DefinicionPlaybook } from "./definiciones";

export interface CentralASumar {
  central: CentralId;
  motivo: string;
}

/** Fuerza de una central por su ID. */
export function fuerzaDeCentral(central: CentralId): TipoFuerza | null {
  if (central === CENTRAL_CARABINEROS) return "carabineros";
  if (central === CENTRAL_PDI) return "pdi";
  if (comunaDeCentral(central)) return "seguridad_municipal";
  return null;
}

function centralDeFuerza(fuerza: TipoFuerza): CentralId | null {
  if (fuerza === "carabineros") return CENTRAL_CARABINEROS;
  if (fuerza === "pdi") return CENTRAL_PDI;
  return null;
}

/** ¿El incidente tiene un arma? Sí si lo dice el incidente o Jev supera el umbral (D16). */
export function hayArma(expediente: Expediente): boolean {
  if (expediente.incidente?.arma === true) return true;
  return expediente.senales.some(
    (s) => s.datos?.arma === true || (s.clasificacion?.arma_p ?? 0) >= CONFIG.autonomia.aviso_arma,
  );
}

/** Centrales sumadas, en orden. */
export function centralesSumadas(incidente: Incidente | null): CentralId[] {
  return incidente?.centrales.map((c) => c.central) ?? [];
}

/** La central municipal de origen: la primera municipal sumada, o la de la comuna actual. */
export function centralOrigen(incidente: Incidente | null): CentralId | null {
  const municipal = centralesSumadas(incidente).find((c) => comunaDeCentral(c));
  if (municipal) return municipal;
  return incidente?.comuna_actual ? idCentralMunicipal(incidente.comuna_actual) : null;
}

/**
 * Centrales que el playbook suma al inicio: fuerzas del playbook, Carabineros si hay arma y,
 * si corresponde, todas las centrales municipales de la etapa (`comunas`, de la config).
 * No repite las ya sumadas.
 */
export function centralesAlInicio(
  def: DefinicionPlaybook,
  expediente: Expediente,
  comunas: readonly CodigoComuna[],
): CentralASumar[] {
  const ya = new Set(centralesSumadas(expediente.incidente));
  const salida: CentralASumar[] = [];
  const sumar = (central: CentralId | null, motivo: string) => {
    if (!central || ya.has(central)) return;
    ya.add(central);
    salida.push({ central, motivo });
  };
  const origen = centralOrigen(expediente.incidente);
  sumar(origen, "Comuna de origen del incidente");
  for (const f of def.fuerzas_inicio) sumar(centralDeFuerza(f), `Playbook ${def.nombre}: ${f} desde el inicio`);
  if (def.carabineros_si_arma && hayArma(expediente)) sumar(CENTRAL_CARABINEROS, "Hay un arma: Carabineros no tiene límite comunal");
  if (def.todas_las_centrales) {
    for (const c of comunas) sumar(idCentralMunicipal(c), `Playbook ${def.nombre}: alerta a todas las centrales`);
  }
  return salida;
}

/**
 * Centrales que el plan pide sumar: la de cada tramo sin cobertura y la dueña de cada
 * propuesta. La distancia al límite comunal (D19) la aplica el plan táctico.
 */
export function centralesDelPlan(plan: Pick<PlanTactico, "sin_cobertura">, propuestas: Propuesta[], incidente: Incidente | null): CentralASumar[] {
  const ya = new Set(centralesSumadas(incidente));
  const salida: CentralASumar[] = [];
  for (const t of plan.sin_cobertura) {
    if (ya.has(t.central)) continue;
    ya.add(t.central);
    salida.push({ central: t.central, motivo: `La ruta probable entra en la comuna ${t.comuna} sin cobertura` });
  }
  for (const p of propuestas) {
    if (ya.has(p.central) || p.central === CENTRAL_GENERAL) continue;
    ya.add(p.central);
    salida.push({ central: p.central, motivo: "El plan le propone una unidad en este incidente" });
  }
  return salida;
}

/** Punto de referencia del incidente: huida, última señal con coordenadas o zona. */
export function puntoReferencia(expediente: Expediente): Punto & { nombre: string | null } {
  const huida = expediente.incidente?.huida;
  if (huida && huida.lat !== null && huida.lon !== null) return { lat: huida.lat, lon: huida.lon, nombre: huida.punto };
  const conPunto = [...expediente.senales].reverse().find((s) => s.lat !== null && s.lon !== null);
  if (conPunto) return { lat: conPunto.lat!, lon: conPunto.lon!, nombre: conPunto.datos?.lugar ?? null };
  if (expediente.zona) return { ...expediente.zona.ultimo_avistamiento, nombre: null };
  return { lat: 0, lon: 0, nombre: null };
}

function seCumple(aviso: AvisoPlaybook, expediente: Expediente): boolean {
  if (aviso.cuando === "siempre") return true;
  if (aviso.cuando === "arma") return hayArma(expediente);
  return !!expediente.incidente?.vehiculo?.patente || expediente.senales.some((s) => !!s.datos?.vehiculo?.patente);
}

function destinosAviso(aviso: AvisoPlaybook, comunas: readonly CodigoComuna[]): CentralId[] {
  if (aviso.destino === "todas") return comunas.map(idCentralMunicipal);
  if (aviso.destino === "carabineros") return [CENTRAL_CARABINEROS];
  if (aviso.destino === "pdi") return [CENTRAL_PDI];
  return [CENTRAL_SAMU];
}

export interface ContextoPropuesta {
  /** Hora de creación (en replay, la simulada). */
  ahora: string;
  /** Segundos para decidir (CONFIG.aprobacion.plazo). */
  plazo_s: number;
}

/**
 * Avisos que el playbook manda solo, como propuestas con accion "aviso.enviar".
 * El supervisor decide si salen sin pedir permiso (llamada o 2 fuentes) o si esperan.
 * Un playbook de solo revisión humana no avisa nada.
 */
export async function avisosDelPlaybook(
  def: DefinicionPlaybook,
  expediente: Expediente,
  comunas: readonly CodigoComuna[],
  ctx: ContextoPropuesta,
): Promise<Propuesta[]> {
  const inc = expediente.incidente;
  if (!inc || def.solo_revision_humana) return [];
  const punto = puntoReferencia(expediente);
  const evidencia = expediente.senales.map((s) => s.id);
  const salida: Propuesta[] = [];
  const vistos = new Set<string>();
  for (const aviso of def.avisos) {
    if (!seCumple(aviso, expediente)) continue;
    for (const destino of destinosAviso(aviso, comunas)) {
      const clave = `${destino}:${aviso.texto}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      salida.push({
        id: await idDeterminista("pro", `${inc.id}:aviso:${clave}`),
        incidente_id: inc.id,
        central: destino,
        unidad: null,
        rol: "observar",
        destino: punto,
        ruta: [],
        eta: null,
        margen: null,
        motivo: aviso.texto,
        evidencia,
        accion: "aviso.enviar",
        autonomia: "no_confirmado",
        estado: "pendiente",
        version_plan: inc.version,
        creada_en: ctx.ahora,
        vence_en: null,
        simulada: inc.simulada,
      });
    }
  }
  return salida;
}

/**
 * Ajusta una propuesta del plan a las reglas de cada fuerza:
 * - Con un arma, la seguridad municipal no intercepta ni corta rutas: sigue a distancia.
 * - En disparos, la seguridad municipal se aleja: solo cubre.
 * - Un playbook sin plan de despacho no propone unidades.
 * Devuelve null si la propuesta no corresponde.
 */
export function ajustarPropuesta(p: Propuesta, def: DefinicionPlaybook, arma: boolean): Propuesta | null {
  if (def.plan === "ninguno" && p.accion !== "aviso.enviar") return null;
  if (fuerzaDeCentral(p.central) !== "seguridad_municipal") return p;
  if (def.municipal_se_aleja && p.rol !== "cubrir") {
    return { ...p, rol: "cubrir", accion: "unidad.despachar", motivo: `${p.motivo}. Disparos: la seguridad municipal se aleja y cubre` };
  }
  if (arma && def.solo_carabineros_intercepta_si_arma && CONFIG.tactico.arma_restringe_municipal && (p.rol === "interceptar" || p.accion === "ruta.cortar")) {
    return {
      ...p,
      rol: "seguir",
      accion: "unidad.despachar",
      motivo: `${p.motivo}. Hay un arma: la seguridad municipal sigue a distancia y no interviene`,
    };
  }
  return p;
}

/**
 * Propuesta para escalar a Carabineros cuando vence la aprobación de otra central.
 * Va sin unidad: Carabineros no tiene límite comunal y su central elige la unidad al
 * confirmar (evaluarPropuesta lo permite solo para Carabineros).
 * Null si la propuesta ya era de Carabineros o era un aviso.
 */
export async function propuestaEscalar(original: Propuesta, ctx: ContextoPropuesta): Promise<Propuesta | null> {
  if (original.central === CENTRAL_CARABINEROS || original.accion === "aviso.enviar") return null;
  return {
    ...original,
    id: await idDeterminista("pro", `${original.id}:escalar`),
    central: CENTRAL_CARABINEROS,
    unidad: null,
    rol: original.rol === "cubrir" ? "cubrir" : "interceptar",
    eta: null,
    margen: null,
    motivo: `Venció el plazo de ${original.central} para decidir. Se propone que Carabineros cubra este punto; su central elige la unidad. ${original.motivo}`,
    evidencia: [...new Set([...original.evidencia, original.id])],
    accion: "unidad.despachar",
    autonomia: "aprobacion",
    estado: "pendiente",
    creada_en: ctx.ahora,
    vence_en: new Date(Date.parse(ctx.ahora) + ctx.plazo_s * 1000).toISOString(),
  };
}

/** Pone la hora límite a las propuestas que esperan una persona. */
export function conVencimiento(p: Propuesta, ctx: ContextoPropuesta): Propuesta {
  if (p.accion === "aviso.enviar" || p.vence_en) return p;
  return { ...p, vence_en: new Date(Date.parse(ctx.ahora) + ctx.plazo_s * 1000).toISOString() };
}

/**
 * Audiencias que reciben mensaje: "general", la central de origen, las vecinas sumadas,
 * Carabineros y PDI si están sumadas o tienen propuestas. Según el playbook.
 */
export function audienciasDe(def: DefinicionPlaybook, incidente: Incidente | null, propuestas: Propuesta[]): Audiencia[] {
  const sumadas = new Set([...centralesSumadas(incidente), ...propuestas.map((p) => p.central)]);
  const origen = centralOrigen(incidente);
  const salida: Audiencia[] = [];
  for (const a of def.audiencias) {
    if (a === "general") salida.push(CENTRAL_GENERAL);
    else if (a === "origen" && origen) salida.push(origen);
    else if (a === "vecinas") salida.push(...[...sumadas].filter((c) => fuerzaDeCentral(c) === "seguridad_municipal" && c !== origen));
    else if (a === "carabineros" && sumadas.has(CENTRAL_CARABINEROS)) salida.push(CENTRAL_CARABINEROS);
    else if (a === "pdi" && sumadas.has(CENTRAL_PDI)) salida.push(CENTRAL_PDI);
  }
  return [...new Set(salida)];
}

/** Propuestas que acompaña el mensaje de una audiencia. "general" ve todas. */
export function propuestasDeAudiencia(audiencia: Audiencia, propuestas: Propuesta[]): Propuesta[] {
  if (audiencia === CENTRAL_GENERAL) return propuestas;
  return propuestas.filter((p) => p.central === audiencia);
}
