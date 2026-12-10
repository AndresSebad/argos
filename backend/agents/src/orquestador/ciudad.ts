// Estado de la ciudad (EstadoCiudad) para la sala de situación. Reductores puros.

import type {
  AlertaVigia,
  CodigoComuna,
  EstadoCiudad,
  EstadoVigia,
  Incidente,
  ResumenIncidente,
  Senal,
  Unidad,
} from "../contrato";
import { horaSenal } from "./eco";

/** Un vigía vacío por comuna, para que todos aparezcan en el mapa desde el inicio. */
export function vigiasIniciales(comunas: readonly CodigoComuna[], t: string): EstadoVigia[] {
  return comunas.map((comuna) => ({ comuna, senales_ultima_hora: 0, alertas_activas: [], actualizado_en: t }));
}

export function estadoInicial(comunas: readonly CodigoComuna[], t = new Date(0).toISOString()): EstadoCiudad {
  return { incidentes_activos: [], unidades: [], vigias: vigiasIniciales(comunas, t), series: [], actualizado_en: t };
}

function mayorFecha(a: string, b: string): string {
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/**
 * Pone o reemplaza un resumen en el índice. Uno cerrado sale del índice. Una versión vieja no
 * pisa a una nueva. Si la nueva no trae punto, se conserva el anterior. La hora de la última
 * señal nunca retrocede.
 */
export function upsertResumen(indice: readonly ResumenIncidente[], r: ResumenIncidente): ResumenIncidente[] {
  const previo = indice.find((i) => i.id === r.id);
  const resto = indice.filter((i) => i.id !== r.id);
  if (r.estado === "cerrado") return resto;
  if (previo && previo.version > r.version) return [...indice];
  const combinado: ResumenIncidente = previo
    ? {
        ...r,
        lat: r.lat ?? previo.lat,
        lon: r.lon ?? previo.lon,
        rutas_probables: r.rutas_probables ?? previo.rutas_probables,
        ultima_senal_en: mayorFecha(previo.ultima_senal_en, r.ultima_senal_en),
      }
    : r;
  return [...resto, combinado].sort((a, b) => a.id.localeCompare(b.id));
}

/** Resumen de un incidente para el índice, a partir del Incidente y la señal que llegó. */
export function resumenDesdeIncidente(
  inc: Incidente,
  previo: ResumenIncidente | null,
  senal: Senal | null,
): ResumenIncidente {
  const horaUltima = senal ? horaSenal(senal) : (previo?.ultima_senal_en ?? inc.actualizado_en);
  return {
    id: inc.id,
    version: inc.version,
    estado: inc.estado,
    tipo: inc.tipo,
    gravedad: inc.gravedad,
    prioridad: inc.prioridad,
    arma: inc.arma,
    vehiculo: inc.vehiculo,
    comuna_actual: inc.comuna_actual,
    lat: senal?.lat ?? inc.huida?.lat ?? previo?.lat ?? null,
    lon: senal?.lon ?? inc.huida?.lon ?? previo?.lon ?? null,
    ruta_probable: inc.ruta_probable,
    // El Incidente no trae las rutas con su hora: se conservan las del índice (D18).
    ...(previo?.rutas_probables ? { rutas_probables: previo.rutas_probables } : {}),
    ultima_senal_en: previo ? mayorFecha(previo.ultima_senal_en, horaUltima) : horaUltima,
    abierto_en: inc.abierto_en,
    centrales: inc.centrales.map((c) => c.central),
    unidades_pedidas: previo?.unidades_pedidas ?? [...new Set(inc.centrales.flatMap((c) => c.unidades))],
    origen: inc.origen,
    fuentes_independientes: inc.fuentes_independientes,
    simulada: inc.simulada,
    // El Incidente no trae los hallazgos: se conserva el final que ya conocía el índice.
    ...(previo?.persecucion ? { persecucion: previo.persecucion } : {}),
  };
}

/** Pone o reemplaza una unidad. Un GPS viejo no pisa a uno nuevo. */
export function upsertUnidad(unidades: readonly Unidad[], u: Unidad): Unidad[] {
  const previa = unidades.find((x) => x.id === u.id);
  if (previa && Date.parse(previa.actualizada_en) > Date.parse(u.actualizada_en)) return [...unidades];
  return [...unidades.filter((x) => x.id !== u.id), u].sort((a, b) => a.id.localeCompare(b.id));
}

/** Pone o reemplaza el estado de un vigía. */
export function upsertVigia(vigias: readonly EstadoVigia[], e: EstadoVigia): EstadoVigia[] {
  return [...vigias.filter((v) => v.comuna !== e.comuna), e].sort((a, b) => a.comuna.localeCompare(b.comuna));
}

/** Suma una alerta al vigía de su comuna (sin duplicar por ID). */
export function agregarAlerta(vigias: readonly EstadoVigia[], a: AlertaVigia): EstadoVigia[] {
  const previo = vigias.find((v) => v.comuna === a.comuna) ?? {
    comuna: a.comuna,
    senales_ultima_hora: 0,
    alertas_activas: [],
    actualizado_en: a.emitida_en,
  };
  if (previo.alertas_activas.some((x) => x.id === a.id)) return [...vigias];
  return upsertVigia(vigias, {
    ...previo,
    alertas_activas: [...previo.alertas_activas, a],
    actualizado_en: mayorFecha(previo.actualizado_en, a.emitida_en),
  });
}
