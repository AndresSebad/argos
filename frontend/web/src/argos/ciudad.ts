// La vista ciudad (sin caso), en datos: fuerza por central, la alerta de reportes graves, la franja
// del turno y el conteo por comuna. Puro (sin React ni Mapbox) para poder probarlo con node --test.
// Solo territorio y vehículos: nada de personas (Ley 21.719).

import { metros } from "./tactico.ts";
import type { CentralId, Nivel } from "./tipos.ts";

interface Movil { id: string; central: CentralId; comuna: string | null; estado: string; lon: number; lat: number; en_escena?: boolean }
interface Camara { comuna: string | null }
interface Reporte { id: string; tipo: string; gravedad: Nivel; lng: number; lat: number; reportado_en: string }
interface Incidente { id: string; tipo: string; comuna: string; desde: string; estado: string; resultado: "atrapado" | "escapado" | null; arma: boolean }

export const COMUNAS_SALA = ["13114", "13132", "13115", "13123"] as const;

// ─── Fuerza por central ─────────────────────────────────────────────────────

export interface FilaFuerza { central: CentralId; total: number; ronda: number; ocupadas: number }

/** Total, en ronda y ocupadas de cada central: Carabineros primero, después las municipales por tamaño. */
export function fuerzaPorCentral(moviles: readonly Movil[]): FilaFuerza[] {
  const filas = new Map<CentralId, FilaFuerza>();
  for (const m of moviles) {
    const f = filas.get(m.central) ?? { central: m.central, total: 0, ronda: 0, ocupadas: 0 };
    f.total += 1;
    if (m.estado === "disponible") f.ronda += 1;
    else f.ocupadas += 1;
    filas.set(m.central, f);
  }
  return [...filas.values()].sort((a, b) => (a.central === "carabineros" ? -1 : b.central === "carabineros" ? 1 : b.total - a.total));
}

// ─── Reportes graves ────────────────────────────────────────────────────────

export const VENTANA_GRAVES_MS = 2 * 3_600_000;

export interface AlertaReportes {
  n: number;
  tipos: string[];
  /** La patrulla en ronda más lejana de su reporte más cercano, redondeada a 100 m. Null sin patrullas. */
  cobertura_m: number | null;
}

/** Los reportes graves (crítica o alta) de las últimas 2 horas y qué tan cubiertos están. Null si no hay. */
export function alertaReportes(reportes: readonly Reporte[], moviles: readonly Movil[], ahora: number): AlertaReportes | null {
  const graves = reportes.filter((r) => (r.gravedad === "critica" || r.gravedad === "alta") && ahora - Date.parse(r.reportado_en) <= VENTANA_GRAVES_MS);
  if (!graves.length) return null;
  const ronda = moviles.filter((m) => m.estado === "disponible");
  let peor: number | null = ronda.length ? 0 : null;
  for (const r of graves) {
    if (!ronda.length) break;
    const cerca = Math.min(...ronda.map((m) => metros([m.lon, m.lat], [r.lng, r.lat])));
    peor = Math.max(peor ?? 0, cerca);
  }
  const tipos = [...new Set(graves.map((r) => r.tipo))];
  return { n: graves.length, tipos, cobertura_m: peor == null ? null : Math.max(100, Math.ceil(peor / 100) * 100) };
}

/** «hace 9 min», «hace 2 h». */
export function haceCorto(iso: string, ahora: number): string {
  const min = Math.max(0, Math.round((ahora - Date.parse(iso)) / 60_000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
}

// ─── Franja del turno ───────────────────────────────────────────────────────

/** Turnos de 8 horas: mañana 06–14, tarde 14–22, noche 22–06 (hora de Santiago). */
const TURNOS = [
  { desde: 6, nombre: "mañana" },
  { desde: 14, nombre: "tarde" },
  { desde: 22, nombre: "noche" },
] as const;

const HORA_SCL = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function horaMin(ms: number): string {
  return HORA_SCL.format(ms);
}

/** El turno en curso: nombre, cuándo empezó (ms) y el siguiente. */
export function turnoDe(ahora: number): { nombre: string; inicio: number; siguiente: { nombre: string; hora: string } } {
  const [h, m] = horaMin(ahora).split(":").map(Number);
  const i = h >= 22 || h < 6 ? 2 : h >= 14 ? 1 : 0;
  const t = TURNOS[i];
  const transcurrido = ((h - t.desde + 24) % 24) * 3_600_000 + m * 60_000;
  const sig = TURNOS[(i + 1) % 3];
  return { nombre: t.nombre, inicio: ahora - transcurrido - (ahora % 60_000), siguiente: { nombre: sig.nombre, hora: `${String(sig.desde).padStart(2, "0")}:00` } };
}

export interface PasoTurno { clave: string; cuando: string; detalle: string; tipo: "pasado" | "ahora" | "sigue" | "cierre" | "caso" }

/**
 * Lo que pasó en el turno, lo que pasa ahora y lo que sigue, en el mismo formato que la secuencia del
 * caso. Los casos del turno van por hora de apertura; un caso cerrado dice cómo terminó.
 */
export function franjaTurno(incidentes: readonly Incidente[], ronda: number, ahora: number, max = 6): PasoTurno[] {
  const turno = turnoDe(ahora);
  const delTurno = incidentes
    .filter((i) => Date.parse(i.desde) >= turno.inicio && Date.parse(i.desde) <= ahora)
    .sort((a, b) => Date.parse(a.desde) - Date.parse(b.desde));
  const pasados: PasoTurno[] = delTurno.map((i) => {
    const cuando = horaMin(Date.parse(i.desde));
    if (i.estado === "cerrado") {
      const fin = i.resultado === "atrapado" ? "ATRAPADO" : i.resultado === "escapado" ? "ESCAPÓ" : "CERRADO";
      return { clave: i.id, cuando: `${cuando} · ${fin}`, detalle: `${i.tipo} · ${i.comuna}`, tipo: i.resultado === "atrapado" ? "cierre" : "pasado" };
    }
    return { clave: i.id, cuando: `${cuando} · CASO`, detalle: `${i.tipo}${i.arma ? " con arma" : ""} · ${i.comuna}`, tipo: "caso" };
  });
  const enCurso = delTurno.filter((i) => i.estado !== "cerrado").length;
  const inicio: PasoTurno = { clave: "turno", cuando: `${horaMin(turno.inicio)} · TURNO`, detalle: `Empieza el turno ${turno.nombre}`, tipo: "pasado" };
  const ahoraPaso: PasoTurno = {
    clave: "ahora",
    cuando: `${horaMin(ahora)} · AHORA`,
    detalle: enCurso ? `${enCurso} ${enCurso === 1 ? "caso" : "casos"} en curso · ${ronda} en ronda` : `Ciudad en calma · ${ronda} en ronda`,
    tipo: "ahora",
  };
  const sigue: PasoTurno = { clave: "sigue", cuando: `${turno.siguiente.hora} · SIGUE`, detalle: `Cambio al turno ${turno.siguiente.nombre}`, tipo: "sigue" };
  // Caben `max`: el inicio del turno, los últimos casos, ahora y lo que sigue.
  const caben = Math.max(0, max - 3);
  return [inicio, ...pasados.slice(-caben), ahoraPaso, sigue];
}

// ─── Por comuna ─────────────────────────────────────────────────────────────

/** Patrullas en ronda y cámaras de cada comuna de la sala. */
export function conteoComunas(moviles: readonly Movil[], camaras: readonly Camara[]): Map<string, { ronda: number; camaras: number }> {
  const c = new Map<string, { ronda: number; camaras: number }>(COMUNAS_SALA.map((k) => [k, { ronda: 0, camaras: 0 }]));
  for (const m of moviles) if (m.comuna && m.estado === "disponible") { const x = c.get(m.comuna); if (x) x.ronda += 1; }
  for (const k of camaras) if (k.comuna) { const x = c.get(k.comuna); if (x) x.camaras += 1; }
  return c;
}

/** Centroide (por área) del anillo exterior de un polígono: dónde va el nombre de la comuna. */
export function centroide(anillo: readonly (readonly number[])[]): [number, number] {
  let a = 0, x = 0, y = 0;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [x0, y0] = anillo[j];
    const [x1, y1] = anillo[i];
    const f = x0 * y1 - x1 * y0;
    a += f;
    x += (x0 + x1) * f;
    y += (y0 + y1) * f;
  }
  if (!a) return [anillo[0][0], anillo[0][1]];
  return [x / (3 * a), y / (3 * a)];
}
