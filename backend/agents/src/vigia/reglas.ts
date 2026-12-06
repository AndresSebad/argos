// Reglas locales de un vigía (flujo 3). Puro: sin LLM, sin fuentes, sin bindings.
//
// - Concentración: N señales del mismo tipo en el mismo sector dentro de la ventana.
// - Fuera de lo normal: más señales de un tipo que lo habitual para esa comuna y esa hora.
// - Señal sin incidente: una señal suelta que lleva X minutos sin respaldo. Solo si su P llega
//   a CONFIG.autonomia.preguntar_operador (D16): es la pregunta al operador de la comuna.
//
// Las copias de un relato (misma fuente_raiz) cuentan una sola vez.

import type { AlertaVigia, CodigoComuna, EstadoVigia, ReglaVigia, Senal, TipoIncidente } from "../contrato";
import { CONFIG } from "../config";
import { msSenal } from "../orquestador/eco";
import { pDelito } from "../orquestador/recepcion";
import { hashCorto, sectorGrilla } from "../orquestador/geo";
import { tipoDeSenal } from "../orquestador/union";
import { diaHoraLocal, type LineaBase } from "./linea-base";
import { PARAMETROS_VIGIA, type ParametrosVigia } from "./parametros";

/** Estado de una señal para el vigía. */
export type EstadoRegistroVigia =
  | "pendiente" // de monitoreo, aún sin saber si tiene respaldo
  | "respaldada" // se unió a un incidente, abrió uno, o era eco o ruido
  | "avisada" // ya se emitió "señal sin incidente"
  | "baja" // P bajo preguntar_operador (D16): espera otra fuente, no se le pregunta a nadie
  | "llamada"; // entró por llamada: siempre abre o se une

export interface RegistroVigia {
  id: string;
  tipo: TipoIncidente | null;
  sector: string | null;
  t_ms: number;
  fuente_raiz: string;
  simulada: boolean;
  estado: EstadoRegistroVigia;
}

/** Una alerta antes de emitirla, con su clave para no repetirla. */
export interface AlertaCandidata {
  alerta: AlertaVigia;
  /** Misma clave = misma alerta. */
  clave: string;
  /** Hasta cuándo queda activa (ms). */
  vigente_hasta_ms: number;
}

const NOMBRE_TIPO: Record<TipoIncidente, string> = {
  robo_vehiculo: "robo de vehículo",
  robo_telefono: "robo de teléfono",
  disparos: "disparos",
  secuestro: "secuestro",
  robo_sin_urgencia: "robo sin urgencia",
  nino_perdido: "niño perdido",
  otro: "otro hecho",
};

/**
 * Registro del vigía para una señal. Una señal de monitoreo con P(hecho delictual) bajo
 * `preguntarOperador` (CONFIG.autonomia.preguntar_operador, POR DEFINIR D16) queda "baja": cuenta
 * para las reglas de concentración, pero nunca genera la pregunta "señal sin incidente".
 */
export function registroDesdeSenal(
  senal: Senal,
  sectorM: number = PARAMETROS_VIGIA.sector_m,
  preguntarOperador: number = CONFIG.autonomia.preguntar_operador,
): RegistroVigia {
  return {
    id: senal.id,
    tipo: tipoDeSenal(senal),
    sector: sectorGrilla(senal.lat, senal.lon, sectorM),
    t_ms: msSenal(senal),
    fuente_raiz: senal.fuente_raiz,
    simulada: senal.simulada,
    estado: senal.puerta === "llamada" ? "llamada" : pDelito(senal) < preguntarOperador ? "baja" : "pendiente",
  };
}

/**
 * Reloj del vigía. En vivo es la hora real. En replay, la hora simulada de la última señal más
 * el tiempo real que pasó desde que llegó. Así las reglas usan el mismo reloj que las señales.
 */
export function relojVigia(ultimaSenalMs: number | null, recibidaRealMs: number | null, ahoraRealMs: number): number {
  if (ultimaSenalMs === null || recibidaRealMs === null) return ahoraRealMs;
  return ultimaSenalMs + Math.max(0, ahoraRealMs - recibidaRealMs);
}

function idAlerta(comuna: CodigoComuna, clave: string): string {
  return `ale_${hashCorto(`${comuna}|${clave}`)}`;
}

function crearAlerta(
  comuna: CodigoComuna,
  regla: ReglaVigia,
  clave: string,
  datos: { sector: string | null; tipo: TipoIncidente | null; senales: string[]; texto: string; simulada: boolean },
  ahoraMs: number,
  vigenteMin: number,
): AlertaCandidata {
  return {
    clave,
    vigente_hasta_ms: ahoraMs + vigenteMin * 60_000,
    alerta: {
      id: idAlerta(comuna, clave),
      comuna,
      regla,
      sector: datos.sector,
      tipo: datos.tipo,
      senales: datos.senales,
      texto: datos.texto,
      emitida_en: new Date(ahoraMs).toISOString(),
      simulada: datos.simulada,
    },
  };
}

/** Una señal por fuente raíz (la primera). */
function unaPorFuente(registros: readonly RegistroVigia[]): RegistroVigia[] {
  const vistos = new Set<string>();
  return [...registros]
    .sort((a, b) => a.t_ms - b.t_ms || a.id.localeCompare(b.id))
    .filter((r) => (vistos.has(r.fuente_raiz) ? false : (vistos.add(r.fuente_raiz), true)));
}

/** Concentración: N señales del mismo tipo en el mismo sector dentro de la ventana. */
export function reglaConcentracion(
  registros: readonly RegistroVigia[],
  ahoraMs: number,
  comuna: CodigoComuna,
  p: Pick<ParametrosVigia, "concentracion_n" | "concentracion_ventana_min"> = PARAMETROS_VIGIA,
): AlertaCandidata[] {
  const desde = ahoraMs - p.concentracion_ventana_min * 60_000;
  const grupos = new Map<string, RegistroVigia[]>();
  for (const r of unaPorFuente(registros.filter((x) => x.t_ms >= desde && x.t_ms <= ahoraMs))) {
    if (!r.tipo || !r.sector) continue;
    const k = `${r.tipo}|${r.sector}`;
    grupos.set(k, [...(grupos.get(k) ?? []), r]);
  }
  const salida: AlertaCandidata[] = [];
  for (const [k, grupo] of [...grupos.entries()].sort()) {
    if (grupo.length < p.concentracion_n) continue;
    const tipo = grupo[0].tipo as TipoIncidente;
    const sector = grupo[0].sector;
    // La clave cambia por ventana: si la concentración sigue en la ventana siguiente, se avisa de nuevo.
    const bloque = Math.floor(grupo[0].t_ms / (p.concentracion_ventana_min * 60_000));
    salida.push(
      crearAlerta(
        comuna,
        "concentracion",
        `concentracion|${k}|${bloque}`,
        {
          sector,
          tipo,
          senales: grupo.map((g) => g.id),
          texto: `${grupo.length} señales de ${NOMBRE_TIPO[tipo]} en el mismo sector en ${p.concentracion_ventana_min} min.`,
          simulada: grupo.some((g) => g.simulada),
        },
        ahoraMs,
        p.concentracion_ventana_min,
      ),
    );
  }
  return salida;
}

/** Fuera de lo normal: más señales de un tipo en la última hora que `factor` × lo habitual. */
export function reglaFueraDeLoNormal(
  registros: readonly RegistroVigia[],
  ahoraMs: number,
  comuna: CodigoComuna,
  base: (tipo: TipoIncidente, hora: number) => LineaBase,
  p: Pick<
    ParametrosVigia,
    "fuera_de_lo_normal_factor" | "fuera_de_lo_normal_minimo" | "fuera_de_lo_normal_ventana_min" | "alerta_vigente_min" | "zona_horaria"
  > = PARAMETROS_VIGIA,
): AlertaCandidata[] {
  const desde = ahoraMs - p.fuera_de_lo_normal_ventana_min * 60_000;
  const porTipo = new Map<TipoIncidente, RegistroVigia[]>();
  for (const r of unaPorFuente(registros.filter((x) => x.t_ms >= desde && x.t_ms <= ahoraMs))) {
    if (!r.tipo) continue;
    porTipo.set(r.tipo, [...(porTipo.get(r.tipo) ?? []), r]);
  }
  const { dia, hora } = diaHoraLocal(ahoraMs, p.zona_horaria);
  const salida: AlertaCandidata[] = [];
  for (const [tipo, grupo] of [...porTipo.entries()].sort()) {
    const lb = base(tipo, hora);
    const umbral = Math.max(p.fuera_de_lo_normal_minimo, p.fuera_de_lo_normal_factor * lb.esperado);
    if (grupo.length < umbral) continue;
    salida.push(
      crearAlerta(
        comuna,
        "fuera_de_lo_normal",
        `fuera|${tipo}|${dia}|${hora}`,
        {
          sector: null,
          tipo,
          senales: grupo.map((g) => g.id),
          texto:
            `${grupo.length} señales de ${NOMBRE_TIPO[tipo]} en ${p.fuera_de_lo_normal_ventana_min} min; ` +
            `lo habitual a esta hora es ${lb.esperado.toFixed(1)} (${lb.detalle}).`,
          simulada: grupo.some((g) => g.simulada),
        },
        ahoraMs,
        p.alerta_vigente_min,
      ),
    );
  }
  return salida;
}

/** Señales pendientes que ya cumplieron el plazo: hay que preguntar si tienen respaldo. */
export function pendientesVencidas(
  registros: readonly RegistroVigia[],
  ahoraMs: number,
  minutos: number = PARAMETROS_VIGIA.senal_sin_incidente_min,
): RegistroVigia[] {
  return registros.filter((r) => r.estado === "pendiente" && ahoraMs - r.t_ms >= minutos * 60_000);
}

/** Lo que el orquestador dijo de cada señal ("en_espera", "unida", ...). */
export type EstadosOrquestador = Record<string, string>;

/**
 * Señal sin incidente: de las pendientes vencidas, las que el orquestador sigue teniendo en
 * espera generan una alerta. Las demás quedan respaldadas. Si el orquestador no la conoce aún,
 * sigue pendiente.
 */
export function reglaSinIncidente(
  vencidas: readonly RegistroVigia[],
  estados: EstadosOrquestador,
  ahoraMs: number,
  comuna: CodigoComuna,
  p: Pick<ParametrosVigia, "senal_sin_incidente_min" | "alerta_vigente_min"> = PARAMETROS_VIGIA,
): { alertas: AlertaCandidata[]; cambios: Record<string, EstadoRegistroVigia> } {
  const alertas: AlertaCandidata[] = [];
  const cambios: Record<string, EstadoRegistroVigia> = {};
  for (const r of vencidas) {
    const estado = estados[r.id];
    if (!estado || estado === "desconocida") continue;
    if (estado !== "en_espera") {
      cambios[r.id] = "respaldada";
      continue;
    }
    cambios[r.id] = "avisada";
    const minutos = Math.round((ahoraMs - r.t_ms) / 60_000);
    alertas.push(
      crearAlerta(
        comuna,
        "senal_sin_incidente",
        `sin_incidente|${r.id}`,
        {
          sector: r.sector,
          tipo: r.tipo,
          senales: [r.id],
          texto: `Señal suelta sin respaldo hace ${minutos} min: conviene que alguien la mire.`,
          simulada: r.simulada,
        },
        ahoraMs,
        p.alerta_vigente_min,
      ),
    );
  }
  return { alertas, cambios };
}

export interface AlertaGuardada {
  clave: string;
  vigente_hasta_ms: number;
  alerta: AlertaVigia;
}

/** Quita las candidatas que ya se emitieron (misma clave). */
export function soloNuevas(candidatas: readonly AlertaCandidata[], emitidas: readonly Pick<AlertaGuardada, "clave">[]): AlertaCandidata[] {
  const claves = new Set(emitidas.map((e) => e.clave));
  const salida: AlertaCandidata[] = [];
  for (const c of candidatas) {
    if (claves.has(c.clave)) continue;
    claves.add(c.clave);
    salida.push(c);
  }
  return salida;
}

/** Alertas que siguen activas a la hora `ahoraMs`. */
export function alertasActivas(guardadas: readonly AlertaGuardada[], ahoraMs: number): AlertaVigia[] {
  return guardadas
    .filter((g) => g.vigente_hasta_ms > ahoraMs)
    .map((g) => g.alerta)
    .sort((a, b) => a.emitida_en.localeCompare(b.emitida_en) || a.id.localeCompare(b.id));
}

/** Señales de la última hora (una por fuente raíz). */
export function senalesUltimaHora(registros: readonly RegistroVigia[], ahoraMs: number): number {
  return unaPorFuente(registros.filter((r) => r.t_ms > ahoraMs - 3_600_000 && r.t_ms <= ahoraMs)).length;
}

/** Estado del vigía para el mapa. */
export function estadoVigia(
  comuna: CodigoComuna,
  registros: readonly RegistroVigia[],
  guardadas: readonly AlertaGuardada[],
  ahoraMs: number,
): EstadoVigia {
  return {
    comuna,
    senales_ultima_hora: senalesUltimaHora(registros, ahoraMs),
    alertas_activas: alertasActivas(guardadas, ahoraMs),
    actualizado_en: new Date(ahoraMs).toISOString(),
  };
}
