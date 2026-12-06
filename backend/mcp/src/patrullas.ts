// Patrullas del mundo vivo (D22, D27): posición, estado y central de cada unidad a la hora
// actual. Es simulado (no tenemos el GPS de las fuerzas) y siempre se marca así. Reusa el
// cliente de hack-agents: la posición se calcula en el Durable Object (función pura del tiempo).
//
// No se importa de backend/agents: cada Worker compila solo (ver agentes_cliente.ts).

import type { ClienteAgentes, CentralId, Unidad } from "./agentes_cliente";

/** Centrales del mundo vivo: las municipalidades de D23 + Carabineros. */
export const CENTRALES_MUNDO: readonly CentralId[] = [
  "municipal-13114", // Las Condes
  "municipal-13132", // Vitacura
  "municipal-13115", // Lo Barnechea
  "municipal-13123", // Providencia
  "carabineros",
];

/** Texto legible del estado de una unidad (del contrato de hack-agents). */
export function estadoTexto(estado: string): string {
  switch (estado) {
    case "disponible":
      return "en ronda";
    case "en_ruta":
      return "asignada, en ruta";
    case "ocupada":
      return "asignada, en atención";
    default:
      return estado;
  }
}

/** ¿La unidad está con una misión (no en ronda)? */
export function conMision(estado: string): boolean {
  return estado === "en_ruta" || estado === "ocupada";
}

/** Resumen de una unidad para el chat: sin datos personales, con su fuente. */
export function resumenUnidad(u: Unidad, nombreCentral: (id: CentralId) => string) {
  return {
    id: u.id,
    central: u.central,
    central_nombre: nombreCentral(u.central),
    comuna: u.comuna,
    lat: u.lat,
    lon: u.lon,
    estado: u.estado,
    estado_texto: estadoTexto(u.estado),
    actualizada_en: u.actualizada_en,
    simulado: u.simulada,
  };
}

/** Unidades de las centrales dadas (o de todas las del mundo), con su resumen. */
export async function unidadesDelMundo(
  agentes: ClienteAgentes,
  centrales: readonly CentralId[],
  nombreCentral: (id: CentralId) => string,
): Promise<{ unidades: ReturnType<typeof resumenUnidad>[]; actualizado_en: string }> {
  const listas = await Promise.all(centrales.map((c) => agentes.unidadesDe(c)));
  const unidades = listas.flat().map((u) => resumenUnidad(u, nombreCentral));
  const actualizado = unidades.map((u) => u.actualizada_en).sort().at(-1) ?? new Date().toISOString();
  return { unidades, actualizado_en: actualizado };
}
