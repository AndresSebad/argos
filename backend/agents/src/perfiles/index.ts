// Perfiles de zona del Worker. Dueño: ingesta.
// Van empaquetados (data/perfiles/index.ts, lo genera scripts/perfiles.ts) para que el
// reconocimiento funcione igual en replay, sin red ni R2.

import { PERFILES_EMPAQUETADOS } from "../../data/perfiles/index";
import type { CodigoComuna } from "../contrato";
import { Reconocedor } from "./reconocer";
import type { PerfilZona } from "./tipos";

export type { CuentaX, Cruce, Hito, PerfilZona, TipoHito, TramoVia } from "./tipos";
export { decidir, Reconocedor, reconocerComuna, type Evidencia, type Reconocimiento } from "./reconocer";

/** Todos los perfiles empaquetados. */
export const PERFILES: readonly PerfilZona[] = PERFILES_EMPAQUETADOS;

/** Perfil de una comuna, o null si no se generó. */
export function perfilDe(codigo: CodigoComuna, perfiles: readonly PerfilZona[] = PERFILES): PerfilZona | null {
  return perfiles.find((p) => p.codigo === codigo) ?? null;
}

let reconocedor: Reconocedor | null = null;

/** Reconocedor con los perfiles empaquetados (se arma una vez por isolate). */
export function reconocedorEmpaquetado(): Reconocedor {
  reconocedor ??= new Reconocedor(PERFILES);
  return reconocedor;
}
