// Cada cuánto se leen el tablero y el caso. Sin dependencias: lo prueba node --test.

import type { Tablero, VistaCaso } from "./tipos";

/** Refresco de lo que se mueve (patrullas, caso) sin nada en curso. */
export const CADA_MS = 5_000;
/** Refresco con un caso en curso: las patrullas se deslizan entre lecturas y 2 s se ve continuo. */
export const CADA_MS_EN_CURSO = 2_000;
/** Refresco mientras hay una propuesta pendiente: la ventana de veto (D32) dura pocos segundos. */
export const CADA_MS_PENDIENTES = 1_000;

/** Cada cuánto refrescar el tablero: 1 s con propuestas pendientes; 2 s con un caso en curso; si no, 5 s. */
export function refrescoTablero(t: Tablero | undefined): number {
  if (t?.incidentes.some((i) => i.pendientes.length > 0)) return CADA_MS_PENDIENTES;
  if (t?.incidentes.some((i) => i.resultado == null)) return CADA_MS_EN_CURSO;
  return CADA_MS;
}

/** Cada cuánto refrescar el caso: 1 s con propuestas pendientes; 2 s mientras sigue abierto; si no, 5 s. */
export function refrescoCaso(c: VistaCaso | undefined): number {
  if (c?.propuestas.some((p) => p.estado === "pendiente")) return CADA_MS_PENDIENTES;
  if (c && c.incidente.estado === "abierto" && c.resultado == null) return CADA_MS_EN_CURSO;
  return CADA_MS;
}
