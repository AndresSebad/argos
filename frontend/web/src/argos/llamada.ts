// Llamada entrante (C1): qué incidentes son nuevos desde la última lectura del tablero y qué se
// dice de ellos en el aviso. Puro, sin React, para probarlo con node --test.
//
// La primera lectura del tablero solo registra lo que ya existe: abrir o recargar la página no
// muestra avisos. Solo avisa un incidente abierto por una llamada y todavía sin resultado.

import type { IncidenteTablero, VistaCaso } from "./tipos.ts";

export interface Novedades {
  vistos: Set<string>;
  /** Incidentes nuevos, el más reciente primero. */
  nuevos: IncidenteTablero[];
}

/** Un incidente recién abierto sin su llamada registrada todavía se espera hasta esto. */
export const ESPERA_LLAMADA_MS = 60_000;

/**
 * `previos` null = primera lectura: todo queda como visto y no hay novedades. Un incidente recién
 * abierto puede llegar antes que el registro de su llamada: no se marca como visto hasta que la
 * trae (o pasa ESPERA_LLAMADA_MS), para no perder el aviso.
 */
export function novedades(previos: ReadonlySet<string> | null, incidentes: readonly IncidenteTablero[], ahora = Date.now()): Novedades {
  const vistos = new Set(previos ?? []);
  const nuevos: IncidenteTablero[] = [];
  for (const i of incidentes) {
    const nuevo = previos !== null && !vistos.has(i.id) && !i.resultado;
    if (nuevo && i.llamadas.length > 0) nuevos.push(i);
    else if (nuevo && ahora - (Date.parse(i.abierto_en ?? i.ultima_senal_en) || 0) < ESPERA_LLAMADA_MS) continue;
    vistos.add(i.id);
  }
  const desde = (i: IncidenteTablero) => Date.parse(i.abierto_en ?? i.ultima_senal_en) || 0;
  nuevos.sort((a, b) => desde(b) - desde(a));
  return { vistos, nuevos };
}

/** La primera señal de la llamada que abrió el caso. */
function senalLlamada(caso: VistaCaso | null) {
  return caso?.senales.find((s) => s.puerta === "llamada") ?? null;
}

/**
 * El lugar que dijo quien llamó ("Kennedy con Manquehue"), del texto de la señal de la llamada
 * ("portonazo. en Kennedy con Manquehue. huyen por …"). Null si no viene.
 */
export function lugarDeLlamada(caso: VistaCaso | null): string | null {
  const texto = senalLlamada(caso)?.texto ?? "";
  const m = /(?:^|\.\s*)en ([^.]{3,80})\./i.exec(texto);
  return m ? m[1].trim() : null;
}

/** Lo que ayuda a buscar el auto: hacia dónde huye y cómo es (sin patente). */
export function pistasDeLlamada(caso: VistaCaso | null): string[] {
  const inc = caso?.incidente;
  if (!inc) return [];
  const pistas: string[] = [];
  if (inc.huida?.direccion) pistas.push(`huye al ${inc.huida.direccion}`);
  const v = inc.vehiculo;
  const auto = [v?.descripcion ?? (v?.marca_modelo ? null : v?.color ? "vehículo" : null), v?.marca_modelo, v?.color].filter(Boolean).join(" ");
  if (auto) pistas.push(auto);
  return pistas;
}
