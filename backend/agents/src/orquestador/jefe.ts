// Jefe de turno: lo que solo se ve mirando todos los incidentes a la vez. Puro.
// - conflicto.recurso: dos incidentes cuentan con la misma unidad.
// - serie.detectada: incidentes de distintas comunas con el mismo modus operandi y vehículo.

import type { ResumenIncidente, Serie } from "../contrato";
import { hashCorto } from "./geo";
import { PARAMETROS_ORQUESTADOR } from "./parametros";
import { compararVehiculos, textoVehiculo } from "./union";

export interface ConflictoRecurso {
  unidad: string;
  incidentes: string[];
  texto: string;
}

/** Unidades pedidas por dos o más incidentes abiertos. */
export function detectarConflictos(indice: readonly ResumenIncidente[]): ConflictoRecurso[] {
  const porUnidad = new Map<string, string[]>();
  for (const inc of indice) {
    if (inc.estado !== "abierto") continue;
    for (const u of new Set(inc.unidades_pedidas)) {
      const lista = porUnidad.get(u) ?? [];
      lista.push(inc.id);
      porUnidad.set(u, lista);
    }
  }
  const conflictos: ConflictoRecurso[] = [];
  for (const [unidad, incidentes] of [...porUnidad.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (incidentes.length < 2) continue;
    const ordenados = [...incidentes].sort();
    conflictos.push({
      unidad,
      incidentes: ordenados,
      texto: `La unidad ${unidad} está pedida en ${ordenados.length} incidentes (${ordenados.join(", ")}). Una persona decide cuál atiende.`,
    });
  }
  return conflictos;
}

/**
 * Incidente que lleva el playbook "banda" de una serie: el abierto con la señal más reciente.
 * Null si ninguno de la serie sigue abierto (no se lanza nada).
 */
export function incidenteParaBanda(serie: Pick<Serie, "incidentes">, indice: readonly ResumenIncidente[]): string | null {
  const abiertos = indice
    .filter((i) => i.estado === "abierto" && serie.incidentes.includes(i.id))
    .sort((a, b) => Date.parse(b.ultima_senal_en) - Date.parse(a.ultima_senal_en) || a.id.localeCompare(b.id));
  return abiertos[0]?.id ?? null;
}

/** Clave estable de un conflicto, para no emitirlo dos veces. */
export function claveConflicto(c: ConflictoRecurso): string {
  return `${c.unidad}|${c.incidentes.join(",")}`;
}

export interface ResultadoSeries {
  /** Todas las series vigentes. */
  series: Serie[];
  /** Las nuevas o las que sumaron incidentes: se emite serie.detectada. */
  cambiadas: Serie[];
}

/**
 * Agrupa incidentes en series. Dos incidentes se enlazan si son de comunas distintas, del
 * mismo tipo, con el vehículo que coincide y dentro de la ventana. Una serie es un grupo
 * conectado con al menos `min_incidentes` y `min_comunas`. Reusa el ID de la serie previa.
 */
export function detectarSeries(
  incidentes: readonly ResumenIncidente[],
  previas: readonly Serie[],
  parametros: { ventana_h: number; min_incidentes: number; min_comunas: number } = PARAMETROS_ORQUESTADOR.series,
): ResultadoSeries {
  const lista = [...incidentes].sort((a, b) => a.id.localeCompare(b.id));
  const padre = lista.map((_, i) => i);
  const raiz = (i: number): number => (padre[i] === i ? i : (padre[i] = raiz(padre[i])));
  const porPatente = new Set<string>();
  const ventanaMs = parametros.ventana_h * 3_600_000;

  for (let i = 0; i < lista.length; i++) {
    for (let j = i + 1; j < lista.length; j++) {
      const a = lista[i];
      const b = lista[j];
      if (!a.comuna_actual || !b.comuna_actual || a.comuna_actual === b.comuna_actual) continue;
      if (!a.tipo || a.tipo !== b.tipo) continue;
      if (compararVehiculos(a.vehiculo, b.vehiculo) !== "coincide") continue;
      const dt = Math.abs(Date.parse(a.ultima_senal_en) - Date.parse(b.ultima_senal_en));
      if (!(dt <= ventanaMs)) continue;
      padre[raiz(j)] = raiz(i);
      if (a.vehiculo?.patente && b.vehiculo?.patente) porPatente.add(`${a.id}|${b.id}`);
    }
  }

  const grupos = new Map<number, ResumenIncidente[]>();
  lista.forEach((inc, i) => {
    const r = raiz(i);
    grupos.set(r, [...(grupos.get(r) ?? []), inc]);
  });

  const series: Serie[] = [];
  const cambiadas: Serie[] = [];
  const usadas = new Set<string>();
  for (const grupo of grupos.values()) {
    const comunas = [...new Set(grupo.map((g) => g.comuna_actual as string))].sort();
    if (grupo.length < parametros.min_incidentes || comunas.length < parametros.min_comunas) continue;
    const ids = grupo.map((g) => g.id).sort();
    const previa = previas.find((s) => !usadas.has(s.id) && s.incidentes.some((id) => ids.includes(id)));
    const id = previa?.id ?? `ser_${hashCorto(ids[0])}`;
    usadas.add(id);
    const conPatente = ids.some((a) => ids.some((b) => porPatente.has(`${a}|${b}`)));
    const serie: Serie = {
      id,
      incidentes: [...new Set([...(previa?.incidentes ?? []), ...ids])].sort(),
      comunas: [...new Set([...(previa?.comunas ?? []), ...comunas])].sort(),
      criterio: {
        modus_operandi: grupo[0].tipo,
        vehiculo: textoVehiculo(grupo.find((g) => g.vehiculo)?.vehiculo),
      },
      probabilidad: conPatente ? 0.9 : 0.6,
      simulada: grupo.some((g) => g.simulada),
    };
    series.push(serie);
    if (!previa || serie.incidentes.length > previa.incidentes.length) cambiadas.push(serie);
  }
  // Una serie previa que ya no se ve (incidentes fuera de la ventana) se mantiene.
  for (const s of previas) if (!usadas.has(s.id)) series.push(s);
  return { series, cambiadas };
}
