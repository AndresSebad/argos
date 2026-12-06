// IDs. Todos son texto seguro para URLs, nombres de Durable Object y tipos de evento de
// Workflows (solo [a-z0-9_-]).

import type { CentralId, CodigoComuna } from "./contrato";

const ALFABETO = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Sufijo aleatorio de `largo` caracteres [0-9a-z]. */
export function aleatorio(largo = 10): string {
  const bytes = new Uint8Array(largo);
  crypto.getRandomValues(bytes);
  let salida = "";
  for (const b of bytes) salida += ALFABETO[b % ALFABETO.length];
  return salida;
}

/** ID con prefijo: "sen_k3j9...". Prefijos: sen, inc, pro, evt, hal, ale, ser, esp, con, pla. */
export function nuevoId(prefijo: string, largo = 10): string {
  return `${prefijo}_${aleatorio(largo)}`;
}

/** ID determinista a partir de un texto (para replay: mismo escenario, mismos IDs). */
export async function idDeterminista(prefijo: string, semilla: string, largo = 12): Promise<string> {
  const datos = new TextEncoder().encode(semilla);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", datos));
  let salida = "";
  for (let i = 0; i < largo; i++) salida += ALFABETO[hash[i] % ALFABETO.length];
  return `${prefijo}_${salida}`;
}

// ─── Centrales ───────────────────────────────────────────────────────────────

export const CENTRAL_CARABINEROS: CentralId = "carabineros";
export const CENTRAL_PDI: CentralId = "pdi";
export const CENTRAL_GENERAL: CentralId = "general";
/** El SAMU recibe avisos (informar, no ordenar). No tiene unidades en el plan ni decide propuestas. */
export const CENTRAL_SAMU: CentralId = "samu";

/** Central de seguridad municipal de una comuna: "municipal-13114". */
export function idCentralMunicipal(comuna: CodigoComuna): CentralId {
  return `municipal-${comuna}`;
}

/** Comuna de una central municipal, o null si no es municipal. */
export function comunaDeCentral(central: CentralId): CodigoComuna | null {
  return central.startsWith("municipal-") ? central.slice("municipal-".length) : null;
}

/** Nombre del VigiaAgent de una comuna: su código. */
export function nombreVigia(comuna: CodigoComuna): string {
  return comuna;
}

/** Tipo de evento de Workflows para la aprobación de una propuesta. */
export function eventoAprobacion(propuestaId: string): string {
  return `aprobacion_${propuestaId}`;
}

/** Nombre del EspecialistaAgent: "<incidente_id>--<rol>". Un especialista por rol e incidente. */
export function nombreEspecialista(incidenteId: string, rol: string): string {
  return `${incidenteId}--${rol}`;
}

/** Nombre del único ReplayRunner. */
export const NOMBRE_REPLAY = "demo";
