// Lo que sale de MundoAgent hacia afuera (#39). Puro. La regla: la verdad (la huida sorteada)
// nunca sale por ninguna ruta.
//
// - estadoPublico: móviles de todas las centrales e incidentes abiertos resumidos.
// - senalTerreno: un móvil ve el auto. Es una observación (dónde lo vio), no la ruta.
// - senalPerdida: la unidad que lo seguía lo pierde de vista; el último punto donde lo vio.
// - senalCamara: el auto pasa frente a una cámara fija. Igual: un punto y una hora.
// - hallazgoFinal: atrapado o escapado, a la bitácora del incidente. Sin la ruta.
// - hallazgoVuelta: «<unidad> volvió a su ronda», el aviso del regreso automático (#42).

import type { DatosExtraidos, Hallazgo, ResumenIncidente, Senal, Unidad } from "../contrato";
import { idDeterminista } from "../ids";
import { comunaDe } from "../tactico";
import type { FinalCriminal } from "./criminal";
import type { IntentoDetencion } from "./detencion";
import type { Camara } from "../mundo/camaras";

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
  /** true si quedó en la escena tras la captura: solo el operador la libera (#42). */
  en_escena: boolean;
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
  /** Final de la persecución (#42). Null mientras sigue. Tras el final, el auto ya no existe. */
  resultado: FinalCriminal["resultado"] | null;
  /** Unidades que quedaron en la escena (captura). */
  en_escena: string[];
  simulada: boolean;
}

/** El final de un incidente, como lo ve el público: sin la ruta ni la posición del auto. */
export interface FinalPublico {
  resultado: FinalCriminal["resultado"];
  en_escena: string[];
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
export function estadoPublico(
  unidades: readonly Unidad[],
  indice: readonly ResumenIncidente[],
  ahora: string,
  finales: Readonly<Record<string, FinalPublico>> = {},
): EstadoMundo {
  const escena = new Set(Object.values(finales).flatMap((f) => f.en_escena));
  return {
    generado_en: ahora,
    fuente: FUENTE_MUNDO,
    limites:
      "Posiciones simuladas de los móviles a la hora actual. Los incidentes muestran solo lo que dicen sus señales: " +
      "la ruta real del auto no se publica. Tras la captura o el escape, el auto ya no existe en el mundo.",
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
        // En escena mientras sigue atendiendo: al liberarla, vuelve y deja de estarlo.
        en_escena: escena.has(u.id) && u.estado === "ocupada",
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
        resultado: finales[i.id]?.resultado ?? null,
        en_escena: [...(finales[i.id]?.en_escena ?? [])],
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
    extracto: `El móvil ${op.unidad.id} ve ${vehiculo} que calza con el aviso, a unos ${op.distancia_m} m.`,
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

/**
 * La unidad de contacto lo perdió de vista y avisa por radio. Es la última observación firme: el
 * punto donde lo vio por última vez (`punto`, a la hora `visto`), un poco antes del aviso (`t`).
 */
export async function senalPerdida(op: {
  crimen_id: string;
  unidad: Unidad;
  punto: number[];
  visto: string;
  t: string;
  datos: DatosExtraidos | null;
}): Promise<Senal> {
  const id = await idDeterminista("sen", `perdida:${op.crimen_id}:${op.unidad.id}:${op.t}`);
  const lon = Math.round(op.punto[0] * 1e4) / 1e4;
  const lat = Math.round(op.punto[1] * 1e4) / 1e4;
  const vehiculo = op.datos?.vehiculo?.descripcion ?? op.datos?.vehiculo?.marca_modelo ?? "el auto";
  return {
    id,
    puerta: "monitoreo",
    fuente: "terreno",
    url: null,
    extracto: `El móvil ${op.unidad.id} perdió de vista a ${vehiculo}. Lo vio por última vez en este punto, segundos antes del aviso.`,
    comuna: comunaDe([lon, lat]),
    comunas_posibles: [],
    lat,
    lon,
    ocurrio_en: op.visto,
    recibida_en: op.t,
    confianza: 0.8,
    fuente_raiz: op.crimen_id,
    clasificacion: null,
    datos: datosTerreno(op.datos),
    simulada: true,
  };
}

/** «<unidad> lo perdió de vista», a la bitácora del caso. */
export async function hallazgoPerdida(op: { crimen_id: string; incidente_id: string; unidad: string; central: string; visto: string; t: string; evidencia: string[] }): Promise<Hallazgo> {
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:perdida:${op.unidad}`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: `${op.unidad} perdió de vista el auto y dejó de seguirlo. El último punto es donde lo vio, segundos antes del aviso. Busca en esa zona unos minutos y después vuelve a su ronda.`,
    datos: { aviso: "perdida_contacto", unidad: op.unidad, central: op.central, visto_en: op.visto, fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: op.t,
    simulada: true,
  };
}

/** «<perdió> lo perdió de vista, pero <sigue>, que venía de apoyo, lo sigue teniendo». */
export async function hallazgoRelevo(op: { crimen_id: string; incidente_id: string; perdio: string; sigue: string; t: string; evidencia: string[] }): Promise<Hallazgo> {
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:relevo:${op.perdio}:${op.sigue}`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: `${op.perdio} perdió de vista el auto, pero ${op.sigue}, que venía de apoyo detrás, lo sigue teniendo y toma el contacto. ${op.perdio} vuelve a su ronda.`,
    datos: { aviso: "relevo_contacto", perdio: op.perdio, sigue: op.sigue, fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: op.t,
    simulada: true,
  };
}

/** «El auto ya pasó por el punto de <unidad>»: deja el corte y vuelve a su ronda. */
/** Qué hace una unidad cuyo corte ya no sirve (src/mundo/recorte.ts), en palabras de la bitácora. */
export type PasoTrasCorte = { tipo: "recorte"; ruta: string; margen_s: number } | { tipo: "apoyo"; de: string } | { tipo: "libre" };

function textoPaso(unidad: string, paso: PasoTrasCorte): string {
  if (paso.tipo === "recorte") return `${unidad} pasa a cortarlo más adelante en ${paso.ruta}: llega ${paso.margen_s} s antes.`;
  if (paso.tipo === "apoyo") return `${unidad} se suma de apoyo detrás de ${paso.de}.`;
  return `${unidad} vuelve a su ronda.`;
}

export async function hallazgoCortePasado(op: { crimen_id: string; incidente_id: string; unidad: string; informa: string; paso?: PasoTrasCorte; t: string; evidencia: string[] }): Promise<Hallazgo> {
  const paso = op.paso ?? { tipo: "libre" };
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:corte_pasado:${op.unidad}:${op.t}`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: `El auto ya pasó por el punto donde iba a cortarlo ${op.unidad} (lo informa ${op.informa}, que lo sigue). ${textoPaso(op.unidad, paso)}`,
    datos: { aviso: "corte_pasado", unidad: op.unidad, informa: op.informa, paso: paso.tipo, fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: op.t,
    simulada: true,
  };
}

/** Tras un intento fallido con otra unidad siguiéndolo: qué hace la que falló. */
export async function hallazgoTrasIntento(op: { crimen_id: string; incidente_id: string; unidad: string; paso: PasoTrasCorte; t: string; evidencia: string[] }): Promise<Hallazgo> {
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:tras_intento:${op.unidad}:${op.t}`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: textoPaso(op.unidad, op.paso),
    datos: { aviso: "tras_intento", unidad: op.unidad, paso: op.paso.tipo, fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: op.t,
    simulada: true,
  };
}

/**
 * El auto pasa frente a una cámara fija de televigilancia (src/mundo/camaras.ts): Señal { puerta:
 * "monitoreo", fuente: "camara" }, simulada. Lleva el punto de la cámara y la hora en que pasó,
 * nunca la ruta. Misma raíz que la llamada, como la de terreno: se une a su incidente.
 */
export async function senalCamara(op: {
  crimen_id: string;
  camara: Pick<Camara, "id" | "nombre" | "comuna" | "coord">;
  t: string;
  datos: DatosExtraidos | null;
  /** Lo que dijo la llamada del vehículo ("sedán gris"), si los datos no lo traen. */
  vehiculo?: string | null;
}): Promise<Senal> {
  const id = await idDeterminista("sen", `camara:${op.crimen_id}:${op.camara.id}`);
  const [lon, lat] = op.camara.coord;
  const dicho = op.datos?.vehiculo?.descripcion ?? op.datos?.vehiculo?.marca_modelo ?? op.vehiculo ?? "auto";
  const vehiculo = /^(un|una|el|la)\s/i.test(dicho) ? dicho : `un ${dicho}`;
  return {
    id,
    puerta: "monitoreo",
    fuente: "camara",
    url: null,
    extracto: `Cámara municipal en ${op.camara.nombre}: pasa ${vehiculo} que calza con el aviso.`,
    comuna: op.camara.comuna ?? comunaDe([lon, lat]),
    comunas_posibles: [],
    lat,
    lon,
    ocurrio_en: op.t,
    recibida_en: op.t,
    confianza: 0.9,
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
  /** Unidades que quedan en la escena (captura). */
  en_escena?: string[];
}): Promise<Hallazgo> {
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:final`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: op.final.texto,
    datos:
      op.final.resultado === "atrapado"
        ? { resultado: "atrapado", unidad: op.final.unidad, central: op.final.central, en_escena: op.en_escena ?? [op.final.unidad], ...(op.final.como ? { como: op.final.como } : {}), fuente: FUENTE_MUNDO }
        : { resultado: "escapado", ...(op.final.como ? { como: op.final.como } : {}), fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: op.t,
    simulada: true,
  };
}

/** El final de la persecución (hallazgoFinal), no el aviso de vuelta a ronda (hallazgoVuelta). */
export function esFinalDelMundo(h: Pick<Hallazgo, "especialista" | "datos">): boolean {
  return h.especialista === "mundo" && (h.datos.resultado === "atrapado" || h.datos.resultado === "escapado") && h.datos.aviso === undefined;
}

/** Aviso del regreso automático (#42): «<unidad> volvió a su ronda», sin aprobación. */
export async function hallazgoVuelta(op: {
  crimen_id: string;
  incidente_id: string;
  unidad: string;
  central: string;
  resultado: FinalCriminal["resultado"];
  evidencia: string[];
  t: string;
}): Promise<Hallazgo> {
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:vuelta:${op.unidad}`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: `${op.unidad} volvió a su ronda (regreso automático, el auto ${op.resultado === "atrapado" ? "quedó atrapado" : "escapó"}).`,
    datos: { aviso: "volvio_a_ronda", unidad: op.unidad, central: op.central, resultado: op.resultado, automatico: true, fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: op.t,
    simulada: true,
  };
}

/** Un intento de detención que falló (src/criminal/detencion.ts): el auto siguió. */
export async function hallazgoIntento(op: { crimen_id: string; incidente_id: string; intento: IntentoDetencion; evidencia: string[] }): Promise<Hallazgo> {
  const i = op.intento;
  return {
    id: await idDeterminista("hal", `mundo:${op.crimen_id}:intento:${i.unidad}:${i.hora}`),
    incidente_id: op.incidente_id,
    especialista: "mundo",
    tipo: "dato",
    texto: i.texto,
    datos: { aviso: "intento_detencion", unidad: i.unidad, central: i.central, resultado: i.resultado, probabilidad: i.probabilidad, entorno: i.entorno, encajonado: i.encajonado, fuente: FUENTE_MUNDO },
    evidencia: op.evidencia,
    confianza: 1,
    creado_en: i.hora,
    simulada: true,
  };
}
