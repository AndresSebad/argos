// Perfil de zona de una comuna: hitos, cruces y cuentas. Dueño: ingesta.
// Lo genera scripts/perfiles.ts (DPA + OpenStreetMap) y se guarda en data/perfiles/<codigo>.json.
// Los hitos no se usan para buscar: se usan para reconocer la comuna en un texto, sin costo.

import type { CodigoComuna, Coordenada, Poligono } from "../contrato";

/**
 * Tipo de hito:
 * - via: avenida o calle principal (con tramo de numeración si OSM lo tiene).
 * - calle: calle menor. Solo cuenta en un cruce "X con Y", nunca sola.
 * - mall, metro, parque, plaza, barrio: lugares con nombre.
 */
export type TipoHito = "via" | "calle" | "mall" | "metro" | "parque" | "plaza" | "barrio";

/** Numeración de una vía dentro de la comuna (de las direcciones de OSM). */
export interface TramoVia {
  desde: number;
  hasta: number;
  /** Si casi todas las direcciones de la comuna son pares o impares (vía límite). */
  paridad: "par" | "impar" | null;
  /** Direcciones de OSM que respaldan el tramo. */
  muestras: number;
}

export interface Hito {
  /** Clave normalizada. Para vías, el nombre sin prefijo ni sufijo ("padre hurtado"). */
  clave: string;
  /** Nombre tal como viene de OSM. */
  nombre: string;
  tipo: TipoHito;
  /** Formas normalizadas con que un texto lo nombra. */
  alias: string[];
  /** [lon, lat] de un punto del hito dentro de la comuna. */
  coord: Coordenada;
  tramo: TramoVia | null;
}

/** Cruce entre dos vías dentro de la comuna. `a` y `b` son claves de vía, en orden alfabético. */
export interface Cruce {
  a: string;
  b: string;
  coord: Coordenada;
}

/** Cuenta pública de X del municipio o de su seguridad municipal. Se revisa a mano. */
export interface CuentaX {
  /** Sin @. */
  usuario: string;
  tipo: "municipio" | "seguridad";
  estado: "verificada" | "por_verificar";
  /** Cómo se verificó (ej. enlace desde el sitio oficial). */
  evidencia: string;
}

export interface PerfilZona {
  version: 1;
  codigo: CodigoComuna;
  nombre: string;
  generado_en: string;
  /** Fuentes y fecha, para citarlas. */
  fuentes: string[];
  /** [oeste, sur, este, norte]. */
  bbox: number[];
  /** Límite comunal (DPA). Polígono o multipolígono como lista de polígonos. */
  poligonos: Poligono[];
  hitos: Hito[];
  cruces: Cruce[];
  cuentas: CuentaX[];
}
