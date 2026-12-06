// Lectura del expediente para los especialistas: resumen para el prompt, IDs que sirven de
// evidencia y utilidades de tiempo. Dueño: playbook. Puro.

import type { Expediente, Senal } from "../contrato";

/** IDs que un hallazgo puede citar como evidencia: señales, hallazgos y consultas. */
export function idsEvidencia(expediente: Expediente): Set<string> {
  return new Set([
    ...expediente.senales.map((s) => s.id),
    ...expediente.hallazgos.map((h) => h.id),
    ...expediente.consultas.map((c) => c.id),
    ...expediente.propuestas.map((p) => p.id),
  ]);
}

/** Una señal, en una línea para el prompt. Solo el extracto (ya viene sin datos personales). */
function lineaSenal(s: Senal): string {
  const lugar = s.lat !== null && s.lon !== null ? ` (${s.lat.toFixed(4)}, ${s.lon.toFixed(4)})` : "";
  const hora = s.ocurrio_en ?? s.recibida_en;
  return `- [${s.id}] ${s.puerta}/${s.fuente}, ${hora}${lugar}, raíz ${s.fuente_raiz}: ${s.extracto.slice(0, 300)}`;
}

/** Resumen del expediente para el prompt del especialista. Corto y con IDs. */
export function resumirExpediente(expediente: Expediente, maxSenales = 20): string {
  const inc = expediente.incidente;
  const partes: string[] = [];
  if (inc) {
    partes.push(
      `Incidente ${inc.id} (versión ${inc.version}): tipo ${inc.tipo ?? "?"}, gravedad ${inc.gravedad ?? "?"}, ` +
        `arma ${inc.arma === null ? "?" : inc.arma ? "sí" : "no"}, comuna ${inc.comuna_actual ?? "?"}, ` +
        `origen ${inc.origen}, fuentes independientes ${inc.fuentes_independientes}.`,
    );
    if (inc.vehiculo) partes.push(`Vehículo: ${JSON.stringify(inc.vehiculo)}.`);
    if (inc.huida) partes.push(`Huida: ${JSON.stringify(inc.huida)}.`);
    partes.push(`Centrales sumadas: ${inc.centrales.map((c) => c.central).join(", ") || "ninguna"}.`);
  }
  const senales = expediente.senales.slice(-maxSenales);
  partes.push(`Señales (${expediente.senales.length}):`, ...senales.map(lineaSenal));
  if (expediente.hallazgos.length) {
    partes.push(
      "Hallazgos previos:",
      ...expediente.hallazgos.slice(-10).map((h) => `- [${h.id}] ${h.especialista}/${h.tipo}: ${h.texto}`),
    );
  }
  if (expediente.puntos.length) {
    partes.push(
      "Puntos de intercepción:",
      ...expediente.puntos.map(
        (p) => `- [${p.id}] (${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}) auto ${p.eta_auto}s, unidad ${p.unidad ?? "-"} margen ${p.margen ?? "-"}s`,
      ),
    );
  }
  return partes.join("\n");
}

/** Estado mínimo para Jev: el caso sin datos de personas. */
export function estadoJev(expediente: Expediente): Record<string, unknown> {
  const inc = expediente.incidente;
  return {
    incidente: inc
      ? { tipo: inc.tipo, gravedad: inc.gravedad, arma: inc.arma, vehiculo: inc.vehiculo, huida: inc.huida, comuna: inc.comuna_actual }
      : null,
    senales: expediente.senales.slice(-10).map((s) => ({ id: s.id, fuente: s.fuente, texto: s.extracto.slice(0, 400) })),
  };
}

/**
 * Duración de Workflows/Agents a segundos: "90 seconds", "2 minutes", "1 hour".
 * También acepta un número (segundos). Si no entiende el texto, devuelve `porDefecto`.
 */
export function duracionASegundos(duracion: string | number, porDefecto = 120): number {
  if (typeof duracion === "number") return Number.isFinite(duracion) && duracion > 0 ? duracion : porDefecto;
  const m = duracion.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|segundos?|m|min|mins|minute|minutes|minutos?|h|hour|hours|horas?)?$/);
  if (!m) return porDefecto;
  const n = Number(m[1]);
  const unidad = m[2] ?? "s";
  if (unidad.startsWith("h")) return n * 3600;
  if (unidad.startsWith("m")) return n * 60;
  return n;
}

/** Hora ISO + segundos. */
export function sumarSegundos(iso: string, segundos: number): string {
  return new Date(Date.parse(iso) + segundos * 1000).toISOString();
}

/** Distancia en metros entre dos puntos (haversine). */
export function distanciaM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
