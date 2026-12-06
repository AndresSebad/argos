// Lo que sale de MundoAgent hacia afuera (#39). Puro. La regla: la verdad (la huida sorteada)
// nunca sale por aquí. Solo /api/mundo/dios, con la clave, la muestra.
//
// - estadoPublico: móviles de todas las centrales e incidentes abiertos resumidos.
// - senalTerreno: un móvil ve el auto. Es una observación (dónde lo vio), no la ruta.
// - hallazgoFinal: atrapado o escapado, a la bitácora del incidente. Sin la ruta.

import type { DatosExtraidos, Hallazgo, ResumenIncidente, Senal, Unidad } from "../contrato";
import { idDeterminista } from "../ids";
import { comunaDe } from "../tactico";
import type { FinalCriminal } from "./criminal";

export const FUENTE_MUNDO = "Mundo vivo de la demo (simulado)";

export type FaseMovilPublica = "ronda" | "ida" | "atencion" | "otra";

export interface MovilPublico {
  id: string;
  central: string;
  fuerza: Unidad["fuerza"];
  comuna: string | null;
  lat: number;
  lon: number;
  fase: FaseMovilPublica;
  estado: Unidad["estado"];
  simulada: boolean;
}

export interface IncidentePublico {
  id: string;
  tipo: ResumenIncidente["tipo"];
  gravedad: ResumenIncidente["gravedad"];
  arma: boolean | null;
  comuna_actual: string | null;
  /** Último punto conocido por las señales (no la verdad). */
  lat: number | null;
  lon: number | null;
  centrales: string[];
  ultima_senal_en: string;
  simulada: boolean;
}

export interface EstadoMundo {
  generado_en: string;
  fuente: string;
  /** Lo que no incluye, para que nadie lo invente. */
  limites: string;
  moviles: MovilPublico[];
  incidentes: IncidentePublico[];
}

const FASE: Partial<Record<Unidad["estado"], FaseMovilPublica>> = { disponible: "ronda", en_ruta: "ida", ocupada: "atencion" };

/** El estado público del mundo: sin la ruta del criminal ni su posición. */
export function estadoPublico(unidades: readonly Unidad[], indice: readonly ResumenIncidente[], ahora: string): EstadoMundo {
  return {
    generado_en: ahora,
    fuente: FUENTE_MUNDO,
    limites:
      "Posiciones simuladas de los móviles a la hora actual. Los incidentes muestran solo lo que dicen sus señales: " +
      "la ruta real del auto no se publica.",
    moviles: [...unidades]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((u) => ({
        id: u.id,
        central: u.central,
        fuerza: u.fuerza,
        comuna: u.comuna,
        lat: u.lat,
        lon: u.lon,
        fase: FASE[u.estado] ?? "otra",
        estado: u.estado,
        simulada: u.simulada,
      })),
    incidentes: indice
      .filter((i) => i.estado === "abierto")
      .map((i) => ({
        id: i.id,
        tipo: i.tipo,
        gravedad: i.gravedad,
        arma: i.arma,
        comuna_actual: i.comuna_actual,
        lat: i.lat,
        lon: i.lon,
        centrales: [...i.centrales],
        ultima_senal_en: i.ultima_senal_en,
        simulada: i.simulada,
      })),
  };
}

/** Datos de la señal de terreno: lo que el móvil puede ver (tipo, vehículo), sin patente. */
function datosTerreno(base: DatosExtraidos | null): DatosExtraidos {
  return {
    tipo: base?.tipo ?? null,
    arma: base?.arma ?? null,
    vehiculo: base?.vehiculo ? { ...base.vehiculo, patente: null } : null,
    ocupantes: null,
    huida: null,
    lugar: null,
    incertidumbre: [],
  };
}

/**
 * Un móvil ve el auto: Señal { puerta: "monitoreo", fuente: "terreno" }, simulada. Lleva el
 * punto donde lo vio (redondeado a ~10 m), no la ruta.
 */
export async function senalTerreno(op: {
  crimen_id: string;
  unidad: Unidad;
  distancia_m: number;
  punto: number[];
  t: string;
  datos: DatosExtraidos | null;
}): Promise<Senal> {
  const id = await idDeterminista("sen", `terreno:${op.crimen_id}:${op.unidad.id}:${op.t}`);
  const lon = Math.round(op.punto[0] * 1e4) / 1e4;
  const lat = Math.round(op.punto[1] * 1e4) / 1e4;
  const vehiculo = op.datos?.vehiculo?.descripcion ?? op.datos?.vehiculo?.marca_modelo ?? "un auto";
  return {
    id,
    puerta: "monitoreo",
    fuente: "terreno",
    url: null,
    extracto: `Simulado: el móvil ${op.unidad.id} ve ${vehiculo} que calza con el aviso, a unos ${op.distancia_m} m.`,
    comuna: comunaDe([lon, lat]),
    comunas_posibles: [],
    lat,
    lon,
    ocurrio_en: op.t,
    recibida_en: op.t,
    confianza: 0.8,
    // Misma raíz que la llamada: el orquestador la une a su incidente (paso 1b) aunque el auto
    // vaya por una ruta que el motor no predijo, y nunca abre un incidente sin llamada.
    fuente_raiz: op.crimen_id,
    clasificacion: null,
    datos: datosTerreno(op.datos),
    simulada: true,
  };
}

/** El final del criminal como hallazgo de la bitácora. Sin la ruta. */
export async function hallazgoFinal(op: {
  crimen_id: string;
  incidente_id: string;
  final: FinalCriminal;
  evidencia: string[];
  t: string;
}): Promise<Hallazgo> {
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:final`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: op.final.texto,
    datos:
      op.final.resultado === "atrapado"
        ? { resultado: "atrapado", unidad: op.final.unidad, central: op.final.central, fuente: FUENTE_MUNDO }
        : { resultado: "escapado", fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: op.t,
    simulada: true,
  };
}
