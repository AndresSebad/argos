// Zona de búsqueda viva: el área que el auto puede alcanzar desde la última señal confiable.
// Con cada señal nueva se calcula desde ese punto: la zona se cierra y vuelve a crecer.

import type { Coordenada, Isocrona, Origen, Poligono } from "./tipos";
import { FUENTE_RUTAS, type ClienteRutas } from "./rutas/cliente";

// ─── Zona de búsqueda con isócronas de Mapbox (issue #20) ────────────────────

/** Una señal con lugar y hora. La confianza viene de la fusión (Jev). */
export interface SenalZona {
  id: string;
  lat: number | null;
  lon: number | null;
  /** Hora del hecho (ISO). */
  hora: string | null;
  confianza: number | null;
}

/** Origen del incidente: se usa si ninguna señal llega a la confianza mínima. */
export interface OrigenZona {
  id?: string | null;
  lat: number;
  lon: number;
  hora: string;
}

export interface OpcionesZona {
  /** Minutos de las isócronas. Por defecto 1, 2, 3 y 4. */
  minutos?: number[];
  /** Confianza mínima de la señal. Por defecto 0,6. */
  confianza_min?: number;
  /** Velocidad del respaldo sin Mapbox (círculo), km/h. */
  velocidad_respaldo_kmh?: number;
  incidente_id?: string;
  simulada?: boolean;
}

export const ZONA_ISOCRONAS = { minutos: [1, 2, 3, 4], confianza_min: 0.6, velocidad_respaldo_kmh: 25 } as const;

export interface IsocronaMarcada extends Isocrona {
  /** La isócrona del tiempo transcurrido. */
  marcada: boolean;
  fuente: "mapbox" | "circulo";
}

export interface ZonaIsocronas {
  incidente_id: string | null;
  /** Desde qué señal (o el origen) se calcula y a qué hora. */
  desde: { tipo: "senal" | "origen"; senal_id: string | null; lat: number; lon: number; hora: string; confianza: number | null };
  ahora: string;
  transcurrido_s: number;
  isocronas: IsocronaMarcada[];
  /** Minutos de la isócrona marcada. */
  marcada_min: number;
  /** Pasó más que la isócrona mayor: la zona real es más amplia. */
  zona_amplia: boolean;
  /** Frase corta para el chat. */
  resumen: string;
  fuente: string;
  proveedor: string;
  supuestos: { minutos: number[]; confianza_min: number; marca: string; velocidad_respaldo_kmh: number };
  origen_datos: { calles: Origen; senal: Origen };
  avisos: string[];
  simulada: boolean;
}

const horaCorta = (iso: string) => {
  const m = /T(\d{2}:\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : iso;
};

/** La última señal con lugar, hora y confianza ≥ mínima; si no hay, null. */
export function ultimaSenalConfiable(senales: SenalZona[], confianza_min: number = ZONA_ISOCRONAS.confianza_min): SenalZona | null {
  const validas = senales.filter(
    (s) => s.lat !== null && s.lon !== null && s.hora && Number.isFinite(Date.parse(s.hora)) && (s.confianza ?? 0) >= confianza_min,
  );
  validas.sort((a, b) => Date.parse(b.hora!) - Date.parse(a.hora!) || (a.id < b.id ? 1 : -1));
  return validas[0] ?? null;
}

/** Círculo de respaldo (sin isócrona de Mapbox). */
function circulo(centro: Coordenada, radio_m: number, lados = 32): Poligono {
  const anillo: Coordenada[] = [];
  const kx = 111320 * Math.cos((centro[1] * Math.PI) / 180);
  for (let i = 0; i < lados; i++) {
    const a = (2 * Math.PI * i) / lados;
    anillo.push([+(centro[0] + (radio_m * Math.sin(a)) / kx).toFixed(6), +(centro[1] + (radio_m * Math.cos(a)) / 110540).toFixed(6)]);
  }
  anillo.push(anillo[0]);
  return [anillo];
}

/**
 * Zona de búsqueda: isócronas de 1, 2, 3 y 4 min por calle (Mapbox) desde la última señal con
 * confianza ≥ 0,6, o desde el origen. Marca la del tiempo transcurrido (redondeado hacia
 * arriba). Pasados 4 min, marca la de 4 y avisa "más de 4 min: zona amplia".
 */
export async function zonaBusquedaIsocronas(
  cliente: ClienteRutas,
  senales: SenalZona[],
  origen: OrigenZona,
  ahora: string,
  o: OpcionesZona = {},
): Promise<ZonaIsocronas> {
  const minutos = [...new Set(o.minutos ?? ZONA_ISOCRONAS.minutos)].sort((a, b) => a - b);
  const confianza_min = o.confianza_min ?? ZONA_ISOCRONAS.confianza_min;
  const vel = o.velocidad_respaldo_kmh ?? ZONA_ISOCRONAS.velocidad_respaldo_kmh;
  const s = ultimaSenalConfiable(senales, confianza_min);
  const desde = s
    ? { tipo: "senal" as const, senal_id: s.id, lat: s.lat!, lon: s.lon!, hora: s.hora!, confianza: s.confianza }
    : { tipo: "origen" as const, senal_id: origen.id ?? null, lat: origen.lat, lon: origen.lon, hora: origen.hora, confianza: null };
  const avisos: string[] = [];
  if (!s) avisos.push(`Ninguna señal con lugar y confianza ≥ ${String(confianza_min).replace(".", ",")}: la zona parte del origen.`);

  const centro: Coordenada = [desde.lon, desde.lat];
  const r = await cliente.isocronas(centro, minutos);
  const isocronas: IsocronaMarcada[] = r.ok
    ? r.isocronas.map((x) => ({ ...x, marcada: false, fuente: "mapbox" as const }))
    : minutos.map((m) => ({ minutos: m, poligono: circulo(centro, (vel / 3.6) * m * 60), marcada: false, fuente: "circulo" as const }));
  if (!r.ok) avisos.push(`${r.mensaje} Zona en círculos de ${vel} km/h (respaldo).`);

  let transcurrido_s = Math.round((Date.parse(ahora) - Date.parse(desde.hora)) / 1000);
  if (!Number.isFinite(transcurrido_s)) {
    avisos.push("Hora inválida: se toma 0 s transcurridos.");
    transcurrido_s = 0;
  }
  if (transcurrido_s < 0) {
    avisos.push("La señal es posterior a la hora pedida: se toma 0 s transcurridos.");
    transcurrido_s = 0;
  }
  const mayor = minutos[minutos.length - 1];
  const zona_amplia = transcurrido_s > mayor * 60;
  const marcada_min = minutos.find((m) => transcurrido_s <= m * 60) ?? mayor;
  for (const x of isocronas) x.marcada = x.minutos === marcada_min;

  const etiqueta = desde.tipo === "senal" ? `la señal ${desde.senal_id}` : "el origen";
  const resumen = zona_amplia
    ? `Desde ${etiqueta} de las ${horaCorta(desde.hora)} pasaron ${formatoMin(transcurrido_s)}: más de ${mayor} min: zona amplia.`
    : `Desde ${etiqueta} de las ${horaCorta(desde.hora)} pasaron ${formatoMin(transcurrido_s)}: zona de ${marcada_min} min.`;
  return {
    incidente_id: o.incidente_id ?? null,
    desde,
    ahora,
    transcurrido_s,
    isocronas,
    marcada_min,
    zona_amplia,
    resumen,
    fuente: r.ok ? FUENTE_RUTAS : `círculo de ${vel} km/h (respaldo)`,
    proveedor: cliente.proveedor,
    supuestos: { minutos, confianza_min, marca: "minuto siguiente al tiempo transcurrido", velocidad_respaldo_kmh: vel },
    origen_datos: { calles: "real", senal: o.simulada === false ? "real" : "simulado" },
    avisos,
    simulada: o.simulada ?? true,
  };
}

function formatoMin(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m ? `${m} min` : ""}${m && r ? " " : ""}${r || !m ? `${r} s` : ""}`;
}
