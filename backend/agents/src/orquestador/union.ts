// Regla de unión de una señal con un incidente abierto (doc 12, "Regla de unión"). Puro.
//
// Una señal se une si cumple TODO:
// - está dentro de la ventana de tiempo desde la última señal del incidente (D18);
// - está a una distancia compatible con la ruta probable o el último punto (D18);
// - el tipo de hecho es compatible;
// - si la señal describe un vehículo, la descripción coincide.
// Si falta un dato para decidir (sin coordenadas, vehículo sin comparar), la regla no decide
// ("dudoso") y Jev desempata con "¿la señal describe el mismo hecho que el incidente?".

import { CONFIG } from "../config";
import type { RazonUnion, ResumenIncidente, Senal, TipoIncidente, Vehiculo } from "../contrato";
import { msSenal } from "./eco";
import { distanciaAPolilinea, distanciaM } from "./geo";
import { PARAMETROS_ORQUESTADOR } from "./parametros";

export type EstadoVehiculo = "coincide" | "no_coincide" | "sin_dato";
export type EstadoDistancia = "ok" | "lejos" | "sin_dato";
export type VeredictoUnion = "unir" | "no_unir" | "dudoso";

export interface EvaluacionUnion {
  incidente_id: string;
  veredicto: VeredictoUnion;
  ventana_ok: boolean;
  tipo_ok: boolean;
  distancia: EstadoDistancia;
  vehiculo: EstadoVehiculo;
  /** true si la señal describe un vehículo. */
  senal_con_vehiculo: boolean;
  minutos: number | null;
  distancia_m: number | null;
  misma_comuna: boolean;
  mismo_tipo: boolean;
  /** P(mismo hecho) según las reglas. Es el respaldo si Jev no responde. */
  p_reglas: number;
}

export interface ParametrosUnion {
  ventana_min: number;
  distancia_m: number;
  tipos_compatibles: readonly (readonly [TipoIncidente, TipoIncidente])[];
}

export const PARAMETROS_UNION: ParametrosUnion = {
  ventana_min: CONFIG.union.ventana_min,
  distancia_m: CONFIG.union.distancia_m,
  tipos_compatibles: PARAMETROS_ORQUESTADOR.tipos_compatibles,
};

// ─── Tipo ────────────────────────────────────────────────────────────────────

/** Tipo de hecho de una señal: lo que dijo Jev en la ingesta o lo que extrajo el LLM. */
export function tipoDeSenal(s: Senal): TipoIncidente | null {
  return s.clasificacion?.tipo ?? s.datos?.tipo ?? null;
}

export function tiposCompatibles(
  a: TipoIncidente | null,
  b: TipoIncidente | null,
  tabla: ParametrosUnion["tipos_compatibles"] = PARAMETROS_UNION.tipos_compatibles,
): boolean {
  if (a === null || b === null || a === b || a === "otro" || b === "otro") return true;
  return tabla.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

// ─── Vehículo ────────────────────────────────────────────────────────────────

const FAMILIAS_COLOR: Record<string, string> = {
  gris: "gris",
  plateado: "gris",
  plata: "gris",
  plomo: "gris",
  negro: "negro",
  blanco: "blanco",
  rojo: "rojo",
  granate: "rojo",
  burdeo: "rojo",
  azul: "azul",
  celeste: "azul",
  verde: "verde",
  amarillo: "amarillo",
  cafe: "cafe",
  beige: "cafe",
  naranjo: "naranjo",
};

function limpiar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/** Familia del color ("plateada" → "gris"). Null si no se reconoce. */
export function familiaColor(color: string | null): string | null {
  if (!color) return null;
  for (const palabra of limpiar(color).split(/\s+/)) {
    // Quita el género y el plural: "plateada", "grises".
    const raiz = palabra.replace(/(as|os|es|a|o)$/, "");
    for (const [clave, familia] of Object.entries(FAMILIAS_COLOR)) {
      if (palabra === clave || raiz === clave.replace(/(a|o|e)$/, "")) return familia;
    }
  }
  return null;
}

function patenteNormal(p: string | null): string | null {
  if (!p) return null;
  const limpia = p.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return limpia.length >= 4 ? limpia : null;
}

function marcaNormal(m: string | null): Set<string> {
  if (!m) return new Set();
  return new Set(
    limpiar(m)
      .split(/[^a-z0-9]+/)
      .filter((p) => p.length > 1),
  );
}

/** true si la señal trae algún dato del vehículo. */
export function tieneVehiculo(v: Vehiculo | null | undefined): v is Vehiculo {
  return !!v && !!(v.patente || v.color || v.marca_modelo || v.descripcion);
}

/**
 * Compara dos vehículos. La patente manda. Sin patente, el color (por familia) y la marca.
 * "sin_dato": no hay campos comparables en ambos.
 */
export function compararVehiculos(a: Vehiculo | null | undefined, b: Vehiculo | null | undefined): EstadoVehiculo {
  if (!tieneVehiculo(a) || !tieneVehiculo(b)) return "sin_dato";
  const pa = patenteNormal(a.patente);
  const pb = patenteNormal(b.patente);
  if (pa && pb) return pa === pb ? "coincide" : "no_coincide";

  let comparados = 0;
  const ca = familiaColor(a.color);
  const cb = familiaColor(b.color);
  if (ca && cb) {
    if (ca !== cb) return "no_coincide";
    comparados += 1;
  }
  const ma = marcaNormal(a.marca_modelo);
  const mb = marcaNormal(b.marca_modelo);
  if (ma.size > 0 && mb.size > 0) {
    // La marca se informa mal seguido: no coincidir no descarta, solo no suma.
    if ([...ma].some((p) => mb.has(p))) comparados += 1;
  }
  return comparados > 0 ? "coincide" : "sin_dato";
}

/** Texto corto del vehículo para la razón y las series ("Toyota Yaris gris"). */
export function textoVehiculo(v: Vehiculo | null | undefined): string | null {
  if (!tieneVehiculo(v)) return null;
  const partes = [v.marca_modelo, v.color, v.patente ? `patente ${v.patente}` : null].filter(Boolean);
  return partes.length > 0 ? partes.join(" ") : v.descripcion;
}

// ─── Evaluación ──────────────────────────────────────────────────────────────

function acotar(p: number): number {
  return Math.max(0, Math.min(1, p));
}

/** Evalúa la regla de unión de una señal contra un incidente del índice. */
export function evaluarUnion(
  senal: Senal,
  inc: ResumenIncidente,
  parametros: ParametrosUnion = PARAMETROS_UNION,
): EvaluacionUnion {
  // Ventana: desde la última señal del incidente. Vale antes o después (reportes tardíos).
  const ultima = Date.parse(inc.ultima_senal_en);
  const minutos = Number.isFinite(ultima) ? (msSenal(senal) - ultima) / 60_000 : null;
  const ventana_ok = minutos !== null && Math.abs(minutos) <= parametros.ventana_min;

  // Tipo.
  const tipoSenal = tipoDeSenal(senal);
  const tipo_ok = tiposCompatibles(tipoSenal, inc.tipo, parametros.tipos_compatibles);
  const mismo_tipo = tipoSenal !== null && tipoSenal === inc.tipo;

  // Distancia: a la ruta probable o al último punto, la menor.
  let distancia_m: number | null = null;
  if (senal.lat !== null && senal.lon !== null) {
    const p = { lat: senal.lat, lon: senal.lon };
    const candidatas: number[] = [];
    if (inc.lat !== null && inc.lon !== null) candidatas.push(distanciaM(p, { lat: inc.lat, lon: inc.lon }));
    if (inc.ruta_probable && inc.ruta_probable.length > 0) candidatas.push(distanciaAPolilinea(p, inc.ruta_probable));
    if (candidatas.length > 0) distancia_m = Math.round(Math.min(...candidatas));
  }
  const distancia: EstadoDistancia =
    distancia_m === null ? "sin_dato" : distancia_m <= parametros.distancia_m ? "ok" : "lejos";

  const comunasSenal = senal.comuna ? [senal.comuna] : senal.comunas_posibles;
  const misma_comuna = inc.comuna_actual !== null && comunasSenal.includes(inc.comuna_actual);

  // Vehículo: solo cuenta si la señal describe uno.
  const senal_con_vehiculo = tieneVehiculo(senal.datos?.vehiculo);
  const vehiculo = senal_con_vehiculo ? compararVehiculos(senal.datos?.vehiculo, inc.vehiculo) : "sin_dato";

  let veredicto: VeredictoUnion;
  if (!ventana_ok || !tipo_ok || distancia === "lejos" || vehiculo === "no_coincide") veredicto = "no_unir";
  else if (distancia === "ok" && (!senal_con_vehiculo || vehiculo === "coincide")) veredicto = "unir";
  else veredicto = "dudoso";

  // P(mismo hecho) por reglas: respaldo determinista si Jev no responde.
  let p = 0.5;
  if (distancia === "ok") p += 0.15;
  if (vehiculo === "coincide") p += 0.15;
  if (mismo_tipo) p += 0.1;
  if (misma_comuna) p += 0.1;
  else if (distancia === "sin_dato") p -= 0.15;
  if (veredicto === "no_unir") p = Math.min(p, 0.2);

  return {
    incidente_id: inc.id,
    veredicto,
    ventana_ok,
    tipo_ok,
    distancia,
    vehiculo,
    senal_con_vehiculo,
    minutos: minutos === null ? null : Math.round(minutos * 10) / 10,
    distancia_m,
    misma_comuna,
    mismo_tipo,
    p_reglas: Math.round(acotar(p) * 100) / 100,
  };
}

/** Candidatos a unir, del mejor al peor. Excluye los "no_unir". */
export function candidatosUnion(
  senal: Senal,
  indice: readonly ResumenIncidente[],
  parametros: ParametrosUnion = PARAMETROS_UNION,
): EvaluacionUnion[] {
  const orden: Record<VeredictoUnion, number> = { unir: 0, dudoso: 1, no_unir: 2 };
  return indice
    .filter((inc) => inc.estado === "abierto")
    .map((inc) => evaluarUnion(senal, inc, parametros))
    .filter((e) => e.veredicto !== "no_unir")
    .sort(
      (a, b) =>
        orden[a.veredicto] - orden[b.veredicto] ||
        b.p_reglas - a.p_reglas ||
        (a.distancia_m ?? Number.POSITIVE_INFINITY) - (b.distancia_m ?? Number.POSITIVE_INFINITY) ||
        Math.abs(a.minutos ?? 0) - Math.abs(b.minutos ?? 0) ||
        a.incidente_id.localeCompare(b.incidente_id),
    );
}

/** La razón de la unión, visible en el incidente. */
export function razonUnion(e: EvaluacionUnion, decidio: "regla" | "jev", jev_p: number | null): RazonUnion {
  const partes: string[] = [];
  partes.push(e.minutos === null ? "sin hora comparable" : `${Math.abs(Math.round(e.minutos))} min desde la última señal`);
  if (e.distancia_m !== null) partes.push(`a ${e.distancia_m} m de la ruta o del último punto`);
  else partes.push(e.misma_comuna ? "sin coordenadas, misma comuna" : "sin coordenadas");
  partes.push(e.mismo_tipo ? "mismo tipo de hecho" : "tipo compatible");
  if (e.senal_con_vehiculo) partes.push(e.vehiculo === "coincide" ? "el vehículo coincide" : "vehículo sin comparar");
  const quien =
    decidio === "regla"
      ? "Unida por la regla"
      : `Unida por Jev (P mismo hecho = ${(jev_p ?? 0).toFixed(2)})`;
  return {
    ventana_ok: e.ventana_ok,
    distancia_ok: e.distancia === "ok",
    tipo_ok: e.tipo_ok,
    vehiculo_ok: e.senal_con_vehiculo ? e.vehiculo === "coincide" : null,
    minutos: e.minutos,
    distancia_m: e.distancia_m,
    decidio,
    jev_p,
    texto: `${quien}: ${partes.join(", ")}.`,
  };
}
