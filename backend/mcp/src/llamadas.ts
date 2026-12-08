// Llamadas recibidas por la central, SOLO LECTURA. Las registra argos-voz (backend/voz) en la tabla
// crimenes_llamada de la D1 `argos` (su migración vive allá). Aquí se leen para las tools
// llamadas_recientes y llamar_denunciante y para mostrarlas en el mapa.

import { faltantes, type CrimenLlamada, type Precision } from "../../shared/voz/contrato";
import { distanciaM } from "./geo";
import type { Gravedad, Incidente } from "./incidentes";

export { faltantes, type CrimenLlamada };

/** Las últimas `n` llamadas, la actualizada más recién primero. */
export async function llamadasRecientes(db: D1Database, n: number): Promise<CrimenLlamada[]> {
  const { results } = await db
    .prepare("SELECT datos FROM crimenes_llamada ORDER BY actualizado_en DESC LIMIT ?")
    .bind(n)
    .all<{ datos: string }>();
  return results.map((r) => JSON.parse(r.datos) as CrimenLlamada);
}

/** Escala D11 (10/6/3/1) → gravedad del mapa. Sin categoría: media, para que se vea y se revise. */
export function gravedadMapa(g: number | null): Gravedad {
  if (g === null) return "media";
  return g >= 10 ? "critica" : g >= 6 ? "alta" : g >= 3 ? "media" : "baja";
}

/**
 * Las llamadas con punto, actualizadas desde `desde`, como incidentes del mapa. Estas NO son
 * simuladas por el mapa: vienen de una llamada (que en la demo es de prueba, `simulado: true`).
 */
export function incidentesDeLlamadas(
  crimenes: CrimenLlamada[],
  desde: number,
  cerca?: { lng: number; lat: number },
): (Incidente & { fuente: string; precision: Precision })[] {
  return crimenes
    .filter((c) => c.lugar.lat !== null && c.lugar.lon !== null && Date.parse(c.actualizado_en) >= desde)
    .map((c) => {
      const punto = { lng: c.lugar.lon!, lat: c.lugar.lat! };
      return {
        id: c.id,
        tipo: c.tipo,
        gravedad: gravedadMapa(c.gravedad),
        comuna: c.lugar.comuna ?? "",
        ...punto,
        reportado_en: c.recibido_en,
        reportado_por: "Llamada a la central",
        estado: "nuevo" as const,
        fuente: c.fuente,
        precision: c.lugar.precision,
        ...(cerca ? { distancia_m: Math.round(distanciaM(punto, cerca)) } : {}),
      };
    });
}

/** Lo que devuelve argos-voz por RPC (backend/voz/src/index.ts, `llamar`). */
export type ResultadoLlamar =
  | { ok: true; llamada: { llamada_sid: string; estado: string; a: string; desde: string } }
  | { ok: false; error: string };

/** argos-voz por service binding: solo el método RPC que usa el MCP. */
export interface ServicioVoz {
  llamar(numero?: string): Promise<ResultadoLlamar>;
}
