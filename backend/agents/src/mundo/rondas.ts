// Rondas de patrullaje del mundo vivo (D27): una por unidad, en bucle por calles reales.
// Datos simulados en data/rondas/ (reemplazables por el plan de despliegue, #30).

import type { CentralId, CodigoComuna, TipoFuerza } from "../contrato";
import { trazado, type Punto, type Trazado } from "./geo";
import rondasJson from "../../data/rondas/rondas.json";
import trazadosJson from "../../data/rondas/trazados.json";

export type TipoVehiculo = "auto" | "moto";

/** Velocidad de ronda por tipo de vehículo, en km/h. */
export const VELOCIDAD_KMH: Record<TipoVehiculo, number> = { auto: 25, moto: 30 };

export interface Esquina {
  nombre: string;
  lat: number;
  lon: number;
}

export interface Ronda {
  unidad: string;
  fuerza: TipoFuerza;
  central: CentralId;
  comuna: CodigoComuna | null;
  tipo: TipoVehiculo;
  velocidad_kmh: number;
  sector: string;
  esquinas: Esquina[];
  fuente: string;
  simulada: boolean;
}

/** Ronda lista para calcular posiciones: con su bucle por calles. */
export interface RondaConTrazado extends Ronda {
  trazado: Trazado;
}

export interface ArchivoRondas {
  fuente: string;
  descripcion?: string;
  rondas: Ronda[];
}

export interface ArchivoTrazados {
  fuente: string;
  tolerancia_m: number;
  trazados: Record<string, Trazado>;
}

/**
 * Une rondas y trazados. Si falta el trazado de una ronda, usa el bucle recto por sus esquinas
 * (así funciona aunque no se haya grabado Mapbox).
 */
export function unirRondas(rondas: ArchivoRondas, trazados: ArchivoTrazados | null): RondaConTrazado[] {
  return rondas.rondas.map((r) => ({ ...r, trazado: trazados?.trazados[r.unidad] ?? bucleRecto(r.esquinas) }));
}

export function bucleRecto(esquinas: Esquina[]): Trazado {
  return trazado([...esquinas, esquinas[0]].map((e) => [e.lon, e.lat] as Punto));
}

/** Rondas de la demo (Las Condes y Vitacura) con los trazados grabados por scripts/rondas.ts. */
export function rondasDemo(): RondaConTrazado[] {
  return unirRondas(rondasJson as unknown as ArchivoRondas, trazadosJson as unknown as ArchivoTrazados);
}
