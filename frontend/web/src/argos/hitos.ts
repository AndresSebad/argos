// Hitos del caso para la línea de tiempo bajo el mapa y la ficha del objetivo en el panel.
// Puro: sale todo de la vista del caso (VistaCaso), sin estado propio.

import type { IntentoCaso, VistaCaso } from "./tipos.ts";

export type TipoHito = "llamada" | "despacho" | "vista" | "camara" | "cruce" | "intento" | "atrapado" | "escapo";

export interface Hito {
  tipo: TipoHito;
  hora: string;
  /** Segundos desde que se abrió el caso. */
  s: number;
  texto: string;
}

type ConExtras = VistaCaso & {
  final?: { resultado: "atrapado" | "escapado"; hora: string; unidad: string | null } | null;
  intentos?: (IntentoCaso & { hora?: string })[];
};

const ms = (h: string | null | undefined) => (h ? Date.parse(h) : NaN);

/**
 * Lo que pasó en el caso, en orden: la llamada, el primer despacho, la primera vez que una patrulla
 * lo tuvo a la vista, cada cámara que lo vio, el cruce de comuna, los intentos fallidos y el cierre.
 * Las cámaras que se repiten a menos de 5 s cuentan una vez.
 */
export function hitosDelCaso(c: VistaCaso): Hito[] {
  const x = c as ConExtras;
  const t0 = ms(c.incidente.abierto_en);
  if (!Number.isFinite(t0)) return [];
  const hitos: Omit<Hito, "s">[] = [{ tipo: "llamada", hora: c.incidente.abierto_en, texto: "Llamada" }];

  const despachos = c.decisiones
    .filter((d) => d.resultado === "confirmada" || d.resultado === "cambiada")
    .map((d) => d.hora)
    .filter((h) => Number.isFinite(ms(h)))
    .sort((a, b) => ms(a) - ms(b));
  if (despachos[0]) hitos.push({ tipo: "despacho", hora: despachos[0], texto: "Despacho" });

  const ordenadas = [...c.senales].filter((s) => Number.isFinite(ms(s.hora))).sort((a, b) => ms(a.hora) - ms(b.hora));
  const vista = ordenadas.find((s) => s.fuente === "terreno");
  if (vista) hitos.push({ tipo: "vista", hora: vista.hora, texto: "A la vista" });
  let ultimaCamara = -Infinity;
  for (const s of ordenadas) {
    if (s.fuente !== "camara") continue;
    if (ms(s.hora) - ultimaCamara < 5000) continue;
    ultimaCamara = ms(s.hora);
    hitos.push({ tipo: "camara", hora: s.hora, texto: "Cámara" });
  }

  // El razonamiento repite la línea del cruce en cada lectura: un cruce por comuna de destino, el primero.
  const cruces = new Set<string>();
  for (const l of [...(c.pensamiento ?? [])].sort((a, b) => ms(a.hora) - ms(b.hora))) {
    const m = /cruza de .+? a ([^.]+)/i.exec(l.texto);
    if (!m || !Number.isFinite(ms(l.hora))) continue;
    const destino = m[1].trim();
    if (cruces.has(destino.toLowerCase())) continue;
    cruces.add(destino.toLowerCase());
    hitos.push({ tipo: "cruce", hora: l.hora, texto: `Cruza a ${destino}` });
  }

  for (const i of x.intentos ?? []) {
    if (i.resultado === "atrapado" || !i.hora || !Number.isFinite(ms(i.hora))) continue;
    hitos.push({ tipo: "intento", hora: i.hora, texto: i.resultado === "esquivo" ? "Pasó sin detenerse" : "No intervino" });
  }

  const final = x.final;
  if (final?.hora && Number.isFinite(ms(final.hora))) {
    hitos.push(final.resultado === "atrapado"
      ? { tipo: "atrapado", hora: final.hora, texto: "Atrapado" }
      : { tipo: "escapo", hora: final.hora, texto: "Escapó" });
  }

  return hitos
    .map((h) => ({ ...h, s: Math.max(0, (ms(h.hora) - t0) / 1000) }))
    .sort((a, b) => a.s - b.s);
}

/** Rumbo de `a` a `b` en grados (0 = norte, 90 = oriente). Null si son el mismo punto. */
export function rumbo(a: readonly [number, number], b: readonly [number, number]): number | null {
  const rad = Math.PI / 180;
  const dLon = (b[0] - a[0]) * rad;
  const y = Math.sin(dLon) * Math.cos(b[1] * rad);
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dLon);
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return null;
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

const CARDINALES = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"] as const;

/** 182 → «S». Oeste es «O», como en Chile. */
export function cardinal(grados: number): (typeof CARDINALES)[number] {
  return CARDINALES[Math.round((((grados % 360) + 360) % 360) / 45) % 8];
}

/** Rumbo del auto según lo último que se vio: los dos últimos puntos distintos del recorrido. */
export function rumboDelRecorrido(recorrido: readonly (readonly [number, number])[]): number | null {
  for (let i = recorrido.length - 1; i > 0; i--) {
    const r = rumbo(recorrido[i - 1], recorrido[i]);
    if (r != null) return r;
  }
  return null;
}

export type Confianza = "alta" | "media" | "baja";

/** Qué tan fresca es la posición: a la vista de una patrulla, alta; visto hace ≤ 45 s, media; si no, baja. */
export function confianzaPosicion(aLaVista: boolean, edadS: number | null): Confianza {
  if (aLaVista) return "alta";
  if (edadS != null && edadS <= 45) return "media";
  return "baja";
}

/** Identificador corto del objetivo: «OBJ-AL0Y» a partir del id del incidente. */
export function idObjetivo(incidenteId: string): string {
  const limpio = incidenteId.replace(/^inc_/, "").replace(/[^a-z0-9]/gi, "");
  return `OBJ-${limpio.slice(0, 4).toUpperCase()}`;
}
