// Estado de una llamada y la Señal que emite el copiloto. Dueño: central.
//
// Con lugar y tipo, el copiloto emite UNA Señal { puerta: "llamada" } a la Queue "senales".
// Después, si cambian los datos (arma, huida, vehículo...), emite una actualización: una Señal
// nueva con la misma `fuente_raiz` (es el mismo relato: no suma una fuente independiente).
// Los IDs son deterministas (ID de la llamada + número): si la Queue o el DO repiten un envío,
// el orquestador lo descarta por ID.
//
// Puro salvo idDeterminista (crypto.subtle, existe en Workers y en Node).

import { COMUNAS_SANTIAGO, CONFIG } from "../config";
import type { CentralId, CodigoComuna, DatosExtraidos, EstadoLlamada, Senal } from "../contrato";
import { comunaDeCentral, idDeterminista } from "../ids";
import { plegar, sanear } from "./reglas";
import { ubicarLugar } from "./ubicar";

/** Límites del copiloto: CONFIG.copiloto (src/config.ts). */
export const LIMITES_COPILOTO = CONFIG.copiloto;

export interface OpcionesNuevaLlamada {
  id: string;
  central: CentralId;
  t: string;
  simulada: boolean;
}

export function nuevaLlamada(op: OpcionesNuevaLlamada): EstadoLlamada {
  return {
    id: op.id,
    central: op.central,
    iniciada_en: op.t,
    terminada_en: null,
    transcripcion: [],
    sugerencia: null,
    senal_id: null,
    simulada: op.simulada,
  };
}

/** true si la llamada sigue en curso. */
export function enCurso(llamada: EstadoLlamada | null): boolean {
  return llamada !== null && llamada.terminada_en === null;
}

/** Agrega un segmento final, saneado. Un texto vacío no cambia nada. */
export function agregarSegmento(llamada: EstadoLlamada, texto: string, t: string): EstadoLlamada {
  const limpio = sanear(texto).trim();
  if (!limpio) return llamada;
  return { ...llamada, transcripcion: [...llamada.transcripcion, { texto: limpio, t }] };
}

export function terminar(llamada: EstadoLlamada, t: string): EstadoLlamada {
  return { ...llamada, terminada_en: t };
}

/** Los textos de la transcripción, en orden. */
export function textos(llamada: EstadoLlamada): string[] {
  return llamada.transcripcion.map((s) => s.texto);
}

/** Lo que identifica a los datos para decidir si hay que actualizar la Señal. */
export function firmaDatos(d: DatosExtraidos): string {
  return JSON.stringify([
    d.tipo,
    d.lugar,
    d.arma,
    d.ocupantes,
    d.vehiculo ? [d.vehiculo.marca_modelo, d.vehiculo.color, d.vehiculo.patente] : null,
    d.huida ? [d.huida.direccion, d.huida.punto] : null,
  ]);
}

/** Comunas cuyo nombre aparece en el texto (para `comunas_posibles`). */
export function comunasMencionadas(texto: string): CodigoComuna[] {
  const plegado = ` ${plegar(texto).replace(/[^a-z0-9]+/g, " ")} `;
  return COMUNAS_SANTIAGO.filter((c) => plegado.includes(` ${plegar(c.nombre)} `)).map((c) => c.codigo);
}

/** Extracto de la Señal: la transcripción saneada y recortada. */
export function extracto(llamada: EstadoLlamada): string {
  const texto = sanear(textos(llamada).join(" ")).replace(/\s+/g, " ").trim();
  const max = LIMITES_COPILOTO.max_caracteres_extracto;
  return texto.length > max ? `${texto.slice(0, max - 1)}…` : texto;
}

/** ID determinista de la Señal número `n` de una llamada (0 = la primera). */
export function idSenalLlamada(llamadaId: string, n: number): Promise<string> {
  return idDeterminista("sen", `llamada:${llamadaId}:${n}`);
}

/** Qué Señal toca emitir: la primera, una actualización o ninguna. */
export type TurnoSenal = { emitir: false } | { emitir: true; n: number };

export interface MemoriaSenal {
  /** Firma de los datos de la última Señal emitida. Null si no se sabe. */
  ultima_firma: string | null;
  /** Actualizaciones emitidas después de la primera. */
  actualizaciones: number;
}

/** Decide si toca emitir. La primera Señal sale con lugar y tipo; luego, si cambian los datos. */
export function turnoSenal(
  llamada: EstadoLlamada,
  datos: DatosExtraidos,
  memoria: MemoriaSenal,
  lista: boolean,
): TurnoSenal {
  if (!lista) return { emitir: false };
  if (llamada.senal_id === null) return { emitir: true, n: 0 };
  if (memoria.actualizaciones >= LIMITES_COPILOTO.max_actualizaciones) return { emitir: false };
  if (memoria.ultima_firma === firmaDatos(datos)) return { emitir: false };
  return { emitir: true, n: memoria.actualizaciones + 1 };
}

export interface DatosSenalLlamada {
  llamada: EstadoLlamada;
  datos: DatosExtraidos;
  /** 0 = primera Señal; 1, 2... = actualizaciones. */
  n: number;
  /** Hora de recepción (la del último segmento; en replay, la simulada). */
  t: string;
}

/**
 * Arma la Señal de una llamada. La comuna es la de la central que atiende (una llamada a la
 * central de Las Condes es de Las Condes). Si la central no es municipal (Carabineros), la
 * comuna queda null y `comunas_posibles` lleva las comunas que se nombran.
 * Las coordenadas no las decide el LLM: salen del perfil de zona o de la red troncal
 * (src/copiloto/ubicar.ts), y solo si el punto cae en la comuna de la central.
 */
export async function construirSenal(op: DatosSenalLlamada): Promise<Senal> {
  const { llamada, datos } = op;
  const comuna = comunaDeCentral(llamada.central);
  const texto = extracto(llamada);
  const id = await idSenalLlamada(llamada.id, op.n);
  const raiz = op.n === 0 ? id : await idSenalLlamada(llamada.id, 0);
  const lugar = ubicarLugar(datos.lugar, comuna) ?? ubicarLugar(texto, comuna);
  const punto = datos.huida?.punto ? ubicarLugar(datos.huida.punto, null) : null;
  const conHuida =
    datos.huida && punto && datos.huida.lat === null
      ? { ...datos, huida: { ...datos.huida, lat: punto.coord[1], lon: punto.coord[0] } }
      : datos;
  return {
    id,
    puerta: "llamada",
    fuente: "llamada",
    url: null,
    extracto: texto,
    comuna,
    comunas_posibles: comuna ? [] : comunasMencionadas(texto),
    lat: lugar ? lugar.coord[1] : null,
    lon: lugar ? lugar.coord[0] : null,
    // La llamada informa un hecho en curso: la hora del hecho es la del inicio de la llamada.
    ocurrio_en: llamada.iniciada_en,
    recibida_en: op.t,
    confianza: LIMITES_COPILOTO.confianza_llamada,
    fuente_raiz: raiz,
    clasificacion: null,
    datos: conHuida,
    simulada: llamada.simulada,
  };
}
