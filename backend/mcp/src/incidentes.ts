// Contrato de un incidente en el mapa (llamadas a la central y replay del caso) y la escala de
// gravedad. Ya no genera incidentes inventados: el mapa en vivo solo muestra llamadas reales.

/** Los mismos 4 niveles de la escala validada (D11: crítico 10, alto 6, medio 3, bajo 1). */
export type Gravedad = "critica" | "alta" | "media" | "baja";
export const GRAVEDADES: Gravedad[] = ["critica", "alta", "media", "baja"];

export function contarPorGravedad(lista: { gravedad: Gravedad }[]): Record<Gravedad, number> {
  const n: Record<Gravedad, number> = { critica: 0, alta: 0, media: 0, baja: 0 };
  for (const i of lista) n[i.gravedad]++;
  return n;
}

const ORDEN: Record<Gravedad, number> = { critica: 0, alta: 1, media: 2, baja: 3 };

/** Los `n` incidentes abiertos más graves; a igual gravedad, el más reciente primero. */
export function masGraves<T extends Incidente>(lista: T[], n = 3): T[] {
  return lista
    .filter((i) => i.estado !== "cerrado")
    .sort((a, b) => ORDEN[a.gravedad] - ORDEN[b.gravedad] || b.reportado_en.localeCompare(a.reportado_en))
    .slice(0, n);
}

/** Comunas con `umbral` o más incidentes abiertos: lo que la central debería mirar primero. */
export function alertasPorComuna(lista: Incidente[], umbral = 3): { comuna: string; abiertos: number; por_gravedad: Record<Gravedad, number> }[] {
  const grupos = new Map<string, Incidente[]>();
  for (const i of lista) {
    if (i.estado === "cerrado") continue;
    grupos.set(i.comuna, [...(grupos.get(i.comuna) ?? []), i]);
  }
  return [...grupos]
    .filter(([, l]) => l.length >= umbral)
    .map(([comuna, l]) => ({ comuna, abiertos: l.length, por_gravedad: contarPorGravedad(l) }))
    .sort((a, b) => b.abiertos - a.abiertos);
}

export type EstadoIncidente = "nuevo" | "en_atencion" | "cerrado";

export interface Incidente {
  id: string;
  tipo: string;
  gravedad: Gravedad;
  comuna: string;
  lng: number;
  lat: number;
  reportado_en: string; // ISO
  reportado_por: string;
  estado: EstadoIncidente;
  /** Metros al lugar pedido (solo si se pidió uno). */
  distancia_m?: number;
}
