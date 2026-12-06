// Cada cuánto se leen el tablero y el caso. Sin dependencias: lo prueba node --test.

import type { Tablero, VistaCaso } from "./tipos";

/** Refresco de lo que se mueve (patrullas, caso). */
export const CADA_MS = 5_000;
/** Refresco mientras hay una propuesta pendiente: la ventana de veto (D32) dura pocos segundos. */
export const CADA_MS_PENDIENTES = 1_000;

/** Cada cuánto refrescar el tablero: más seguido si algún incidente tiene propuestas pendientes. */
export function refrescoTablero(t: Tablero | undefined): number {
  return t?.incidentes.some((i) => i.pendientes.length > 0) ? CADA_MS_PENDIENTES : CADA_MS;
}

/** Cada cuánto refrescar el caso: más seguido si tiene propuestas pendientes. */
export function refrescoCaso(c: VistaCaso | undefined): number {
  return c?.propuestas.some((p) => p.estado === "pendiente") ? CADA_MS_PENDIENTES : CADA_MS;
}
