// Modelo de recursos: tipos de unidad y su dotación.
// Supuestos de MVP (no hay datos públicos exactos):
// - Camioneta: 2 personas (conductor + copiloto)
// - Motocicleta / bicicleta / trimoto: 1 persona
// - Patrulla (Carabineros): 2 personas
// - Seguridad Ciudadana: cobertura solo su comuna
// - Carabineros: cobertura toda la región

export type TipoRecurso = "camioneta" | "motocicleta" | "bicicleta" | "trimoto" | "patrulla";
export type Fuerza = "seguridad-ciudadana" | "carabineros";

export interface TipoRecursoInfo {
  crew: number;
  label: string;
  cobertura: "comuna" | "region";
}

export const TIPOS_RECURSO: Record<TipoRecurso, TipoRecursoInfo> = {
  camioneta: { crew: 2, label: "Camioneta", cobertura: "comuna" },
  motocicleta: { crew: 1, label: "Motocicleta", cobertura: "comuna" },
  bicicleta: { crew: 1, label: "Bicicleta", cobertura: "comuna" },
  trimoto: { crew: 1, label: "Trimoto", cobertura: "comuna" },
  patrulla: { crew: 2, label: "Patrulla", cobertura: "region" },
};

/**
 * Unidades completas que se arman con N personas. Las que sobran no alcanzan para una
 * unidad y se informan aparte (no se inventan medias tripulaciones).
 */
export function unidadesPorTurno(
  personas: number,
  tipo: TipoRecurso,
): { unidades: number; sobran: number } {
  const crew = TIPOS_RECURSO[tipo].crew;
  return { unidades: Math.floor(personas / crew), sobran: personas % crew };
}
