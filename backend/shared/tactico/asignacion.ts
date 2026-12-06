// Unidades elegibles y cobertura mínima (las unidades que se quedan, según el PlanTurno).
// La intercepción y los roles están en intercepcion.ts (#21).

import { comunaDe, comunaDeCentral, nombreComuna } from "./comunas";
import { distanciaM } from "./geo";
import { PARAMETROS, type Parametros } from "./parametros";
import type {
  CentralId,
  CodigoComuna,
  Coordenada,
  IncidenteMotor as Incidente,
  PlanTurnoMotor as PlanTurno,
  TipoFuerza,
  UnidadMotor as Unidad,
} from "./tipos";

/** Una unidad que se queda cubriendo su comuna. */
export interface CoberturaUnidad {
  unidad: string;
  central: CentralId;
  comuna: CodigoComuna | null;
  motivo: string;
}

const fmt = (s: number) => {
  const a = Math.round(Math.abs(s));
  const m = Math.floor(a / 60);
  const r = a % 60;
  return `${s < 0 ? "-" : ""}${m ? `${m} min ` : ""}${r} s`.trim();
};
export const formatoTiempo = fmt;

export function comunaDeUnidad(u: Unidad): CodigoComuna | null {
  return u.comuna ?? comunaDeCentral(u.central) ?? comunaDe([u.lon, u.lat]);
}

export function nombreFuerza(f: TipoFuerza): string {
  return f === "carabineros" ? "Carabineros" : f === "pdi" ? "PDI" : "Seguridad municipal";
}

/** Unidades que pueden tomar un rol: disponibles, o ya asignadas a este incidente. */
export function unidadesElegibles(unidades: Unidad[], incidente: Incidente): Unidad[] {
  const delIncidente = new Set(incidente.centrales.flatMap((c) => c.unidades));
  return unidades
    .filter((u) => u.estado === "disponible" || (delIncidente.has(u.id) && u.estado !== "fuera_de_servicio"))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

// ─── Cobertura mínima ────────────────────────────────────────────────────────

/**
 * Unidades municipales que se quedan en cada comuna involucrada.
 * - Con PlanTurno de la comuna: una por sector con daño esperado, empezando por el de más daño.
 * - Sin PlanTurno: p.cobertura_sin_plan, la más lejana al incidente.
 * Siempre queda al menos una unidad libre para seguir u observar.
 */
export function coberturaMinima(
  elegibles: Unidad[],
  comunas: CodigoComuna[],
  planes: PlanTurno[],
  punto: Coordenada,
  p: Parametros = PARAMETROS,
): CoberturaUnidad[] {
  const salida: CoberturaUnidad[] = [];
  for (const comuna of comunas) {
    const propias = elegibles.filter((u) => u.fuerza === "seguridad_municipal" && comunaDeUnidad(u) === comuna);
    const cupo = Math.max(0, propias.length - 1);
    if (cupo === 0) continue;
    const plan = planes.find((p) => p.comuna === comuna);
    const elegidas: CoberturaUnidad[] = [];
    if (plan) {
      const sectores = [...plan.sectores]
        .filter((s) => (s.dano_esperado ?? 0) > 0)
        .sort((a, b) => (b.dano_esperado ?? 0) - (a.dano_esperado ?? 0) || (a.sector < b.sector ? -1 : 1));
      for (const s of sectores) {
        if (elegidas.length >= cupo) break;
        const u = s.unidades.map((id) => propias.find((p) => p.id === id)).find((p) => p && !elegidas.some((e) => e.unidad === p.id));
        if (u)
          elegidas.push({
            unidad: u.id,
            central: u.central,
            comuna,
            motivo: `Se queda en el sector ${s.sector} (daño esperado ${s.dano_esperado}, ${plan.fuente}).`,
          });
      }
    } else {
      const lejanas = [...propias].sort((a, b) => distanciaM([b.lon, b.lat], punto) - distanciaM([a.lon, a.lat], punto) || (a.id < b.id ? -1 : 1));
      for (const u of lejanas.slice(0, Math.min(cupo, p.cobertura_sin_plan))) {
        elegidas.push({
          unidad: u.id,
          central: u.central,
          comuna,
          motivo: `Se queda cubriendo ${nombreComuna(comuna)} para no dejar la comuna vacía (sin plan de turno: la más lejana al hecho).`,
        });
      }
    }
    salida.push(...elegidas);
  }
  return salida;
}
