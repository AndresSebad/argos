// Fase "durante": a partir de un incidente ya extraído (lo extrae el modelo del host desde la
// llamada o el mensaje), predice la ruta de huida, detecta el cruce de límite comunal y
// propone qué unidad sigue, quién corta la ruta y qué central se suma. No despacha: propone.
// Las alertas solo se arman con confirmación explícita del operador.
//
// Tiempos y márgenes salen del motor táctico compartido (backend/shared/tactico, el mismo de
// hack-agents): ruta del auto por calle (Mapbox Directions) e intercepción con la matriz de
// tiempos de cada unidad (Mapbox Matrix). Además, `plan` es el mismo planTactico que usa
// hack-agents (rutas probables D26, zona con isócronas, D19 e intercepción). En la demo se leen
// fixtures grabadas: sin red.

import {
  FUENTE_RUTAS,
  comunaDe,
  conParametros,
  crearClienteRutas,
  etasADestinos,
  intercepcion,
  leerFixture,
  leerRuta,
  nombreComuna,
  peticionRuta,
  planTactico,
  type ClienteRutas,
  type CruceVia,
  type DireccionHuida,
  type ExpedienteMotor,
  type ResultadoPlanTactico,
  type ErrorRutas,
  type PropuestaIntercepcion,
  type ResultadoIntercepcion,
  type RutaCalle,
  type UnidadMotor,
} from "../../shared/tactico";
import { normalizar, DatoNoEncontrado } from "./datos";
import { distanciaM, type Punto } from "./geo";
import { GRAVEDAD } from "./prevencion";
import {
  CENTRALES,
  CORREDORES,
  LUGARES,
  UNIDADES,
  type Central,
  type Corredor,
  type Lugar,
  type Unidad,
} from "./escenario";

const PARAMETROS = conParametros();

/** Supuestos del modelo (declarados en cada respuesta). */
export const SUPUESTOS = {
  /** El auto va al tiempo de Mapbox (perfil driving, sin tráfico en vivo). */
  fuente_tiempos: FUENTE_RUTAS,
  /** Una unidad en emergencia tarda esta fracción del tiempo de Mapbox. */
  factor_unidad_emergencia: PARAMETROS.factor_unidad_emergencia,
  /**
   * Un tramo del corredor más largo que línea recta × esto es un rodeo (el punto quedó en la
   * calzada contraria): se dibuja recto y se acota el tiempo. Más estricto que el del motor
   * (2×) porque los tramos del corredor van por una misma avenida.
   */
  max_rodeo_corredor: 1.5,
  /** Respaldo sin ruta de Mapbox. */
  respaldo_velocidad_kmh: 40,
  respaldo_factor_calles: 1.3,
} as const;

export const SUPUESTOS_NOTA =
  `Tiempos por calle de Mapbox (${FUENTE_RUTAS}): el vehículo va al tiempo de Mapbox y una ` +
  `unidad en emergencia tarda ${String(SUPUESTOS.factor_unidad_emergencia).replace(".", ",")} × ese tiempo. ` +
  `Sin ruta de Mapbox, respaldo en línea recta × ${String(SUPUESTOS.respaldo_factor_calles).replace(".", ",")} a ` +
  `${SUPUESTOS.respaldo_velocidad_kmh} km/h (se avisa). La ruta es la más probable según el corredor ` +
  "indicado, no una certeza.";

export class FaltaConfirmacion extends DatoNoEncontrado {}

export { distanciaM };

/** Minutos en recorrer `metros` en línea recta a `kmh`, corregido por calles (respaldo). */
export function minutos(metros: number, kmh: number): number {
  return (metros * SUPUESTOS.respaldo_factor_calles) / ((kmh * 1000) / 60);
}

function coincide(entrada: string, textos: string[]): boolean {
  const e = normalizar(entrada);
  return textos.some((t) => {
    const n = normalizar(t);
    return e.includes(n) || n.includes(e);
  });
}

/** Un lugar como opción para que el modelo pregunte cuál (sin coordenadas de más). */
export interface OpcionLugar {
  id: string;
  nombre: string;
  comuna: string;
}

/** El lugar coincide con varios del escenario: la tool devuelve las opciones en vez de adivinar. */
export class LugarAmbiguo extends DatoNoEncontrado {
  constructor(
    mensaje: string,
    readonly entrada: string,
    readonly opciones: OpcionLugar[],
    /** Qué entrada hay que precisar ("lugar", "senales[0].lugar"). */
    readonly campo: string = "lugar",
  ) {
    super(mensaje);
  }
}

const opcion = (l: Lugar): OpcionLugar => ({ id: l.id, nombre: l.nombre, comuna: l.comuna });

/**
 * Texto de un lugar en forma comparable: sin tildes, sin "Av."/"avenida", y con "y", "esquina" o
 * "/" como "con" ("Av. Kennedy y Manquehue" = "kennedy con manquehue").
 */
export function normalizarLugar(texto: string): string {
  return normalizar(texto)
    .replace(/[.,;:()]/g, " ")
    .replace(/\b(AVENIDA|AVDA|AV|CALLE|PASAJE)\b/g, " ")
    .replace(/\s*\/\s*|\s+(Y|E|ESQUINA|ESQ|CON)\s+/g, " CON ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "-70.57,-33.40" → punto (lng, lat). Si no son coordenadas válidas de Santiago, null. */
export function puntoDeTexto(texto: string): Punto | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(texto);
  if (!m) return null;
  let [a, b] = [Number(m[1]), Number(m[2])];
  // Tolerante al orden: en Santiago la longitud es ~-70 y la latitud ~-33.
  if (Math.abs(a) < 50 && Math.abs(b) > 50) [a, b] = [b, a];
  if (a < -76 || a > -66 || b < -56 || b > -17) return null;
  return { lng: a, lat: b };
}

/**
 * Lugar por nombre o parte ("kennedy con manquehue", "parque arauco", "Av. Kennedy y Manquehue"),
 * por coordenadas o por texto "lng,lat". Si coincide con varios, lanza LugarAmbiguo con las
 * opciones; si con ninguno, DatoNoEncontrado con los lugares conocidos.
 */
export function resolverLugar(entrada: string | Punto): Lugar {
  const punto = typeof entrada === "string" ? puntoDeTexto(entrada) : entrada;
  if (punto) {
    const cercano = [...LUGARES].sort((a, b) => distanciaM(punto, a) - distanciaM(punto, b))[0];
    return { ...cercano, id: "coordenadas", nombre: `Coordenadas ${punto.lng}, ${punto.lat}`, lng: punto.lng, lat: punto.lat };
  }
  const texto = entrada as string;
  const e = normalizarLugar(texto);
  const exacto = LUGARES.find((l) => normalizarLugar(l.nombre) === e || l.id === texto);
  if (exacto) return exacto;
  // El alias más específico (más largo) gana: "apoquindo con manquehue" antes que "manquehue".
  const candidatos = LUGARES.map((l) => ({
    l,
    largo: Math.max(0, ...[l.nombre, ...l.alias].map(normalizarLugar).filter((a) => e.includes(a)).map((a) => a.length)),
  })).filter((c) => c.largo > 0);
  const mejor = Math.max(0, ...candidatos.map((c) => c.largo));
  const empatados = candidatos.filter((c) => c.largo === mejor).map((c) => c.l);
  // Nada contiene un alias: lugares cuyo nombre o alias contiene todas las palabras dichas
  // ("kennedy" → las tres esquinas de Kennedy: hay que preguntar cuál).
  const palabras = e.split(" ").filter((p) => p.length >= 3 && p !== "CON");
  const parciales = empatados.length
    ? empatados
    : palabras.length
      ? LUGARES.filter((l) => {
          const t = [l.nombre, ...l.alias].map(normalizarLugar).join(" ");
          return palabras.every((p) => t.includes(p));
        })
      : [];
  if (parciales.length === 1) return parciales[0];
  if (parciales.length > 1) {
    throw new LugarAmbiguo(
      `"${texto}" coincide con varios lugares: ${parciales.map((l) => l.nombre).join("; ")}. Pregunta cuál.`,
      texto,
      parciales.map(opcion),
    );
  }
  throw new DatoNoEncontrado(
    `No ubico "${texto}" en el escenario. Lugares conocidos: ${LUGARES.map((l) => l.nombre).join("; ")}.`,
  );
}

/** Corredor de huida a partir de un texto ("por Kennedy hacia el poniente"). */
export function resolverCorredor(entrada: string): Corredor | null {
  return CORREDORES.find((c) => coincide(entrada, c.alias)) ?? null;
}

export interface PuntoRuta {
  lugar: string;
  comuna: string;
  lng: number;
  lat: number;
  minutos: number; // desde el inicio de la huida
}

/** Ruta del corredor por calle: los lugares, el trazado y el tiempo del auto en cada vértice. */
export interface RutaCorredor {
  puntos: PuntoRuta[];
  /** Trazado [lon, lat]. */
  linea: number[][];
  /** Segundos del auto desde el origen hasta cada vértice de `linea`. */
  tiempos_s: number[];
  /** Tramos con ruta de Mapbox / total (los de largo cero no cuentan). */
  tramos_con_ruta: number;
  tramos_total: number;
  avisos: string[];
}

const coord = (p: Punto): number[] => [p.lng, p.lat];

/** Lugares del corredor desde el más cercano al origen, y los tramos a pedir (origen → lugar). */
function tramosCorredor(corredor: Corredor, origen: Punto): { lugares: Lugar[]; pares: [Punto, Punto][] } {
  const todos = corredor.puntos.map((id) => LUGARES.find((l) => l.id === id)!);
  let inicio = 0;
  todos.forEach((l, i) => {
    if (distanciaM(origen, l) < distanciaM(origen, todos[inicio])) inicio = i;
  });
  const lugares = todos.slice(inicio);
  const pares: [Punto, Punto][] = [];
  let previo: Punto = origen;
  for (const l of lugares) {
    pares.push([previo, l]);
    previo = l;
  }
  return { lugares, pares };
}

/** Un tramo de menos de esto es el mismo punto: no se pide ruta. */
const MISMO_PUNTO_M = 30;

function armarRuta(lugares: Lugar[], pares: [Punto, Punto][], respuestas: (RutaCalle | ErrorRutas | null)[]): RutaCorredor {
  const linea: number[][] = [];
  const tiempos: number[] = [];
  const puntos: PuntoRuta[] = [];
  const avisos = new Set<string>();
  let acumulado = 0;
  let conRuta = 0;
  let total = 0;
  const empujar = (c: number[], t: number) => {
    const u = linea[linea.length - 1];
    if (u && u[0] === c[0] && u[1] === c[1]) {
      tiempos[tiempos.length - 1] = t;
      return;
    }
    linea.push(c);
    tiempos.push(t);
  };
  pares.forEach(([a, b], i) => {
    const recta = distanciaM(a, b);
    if (i === 0) empujar(coord(a), 0);
    if (recta >= MISMO_PUNTO_M) {
      total += 1;
      const r = respuestas[i];
      let tramo: number[][];
      let segundos: number;
      if (r && !("ok" in r && r.ok === false)) {
        const ruta = r as RutaCalle;
        if (ruta.metros > SUPUESTOS.max_rodeo_corredor * recta) {
          // Rodeo (calzada de un sentido o autopista): se dibuja recto y se acota el tiempo.
          tramo = [coord(a), coord(b)];
          segundos = ruta.segundos * ((recta * PARAMETROS.tortuosidad) / ruta.metros);
          avisos.add(
            `Algún tramo de Mapbox daba un rodeo de más de ${String(SUPUESTOS.max_rodeo_corredor).replace(".", ",")}× la línea recta (vuelta en U por calzada de un sentido): se dibuja recto con la velocidad de Mapbox.`,
          );
        } else {
          tramo = [coord(a), ...ruta.linea, coord(b)];
          segundos = ruta.segundos;
        }
        conRuta += 1;
      } else {
        tramo = [coord(a), coord(b)];
        segundos = minutos(recta, SUPUESTOS.respaldo_velocidad_kmh) * 60;
        avisos.add(
          r && "mensaje" in r
            ? `${r.mensaje} Ese tramo usa línea recta × ${SUPUESTOS.respaldo_factor_calles} a ${SUPUESTOS.respaldo_velocidad_kmh} km/h.`
            : "Sin ruta de Mapbox para un tramo: línea recta (respaldo).",
        );
      }
      // Reparte el tiempo del tramo según la distancia recorrida en su trazado.
      const largos = [0];
      for (let k = 1; k < tramo.length; k++) largos.push(largos[k - 1] + distanciaM({ lng: tramo[k - 1][0], lat: tramo[k - 1][1] }, { lng: tramo[k][0], lat: tramo[k][1] }));
      const largo = largos[largos.length - 1] || 1;
      tramo.forEach((c, k) => empujar(c, acumulado + (segundos * largos[k]) / largo));
      acumulado += segundos;
    }
    const l = lugares[i];
    puntos.push({ lugar: l.nombre, comuna: l.comuna, lng: l.lng, lat: l.lat, minutos: redondear1(acumulado / 60) });
  });
  return { puntos, linea, tiempos_s: tiempos.map((t) => Math.round(t * 10) / 10), tramos_con_ruta: conRuta, tramos_total: total, avisos: [...avisos] };
}

/** Ruta por calle del corredor, con el cliente de rutas (Mapbox o fixtures). */
export async function trazarRuta(corredor: Corredor, origen: Punto, cliente: ClienteRutas): Promise<RutaCorredor> {
  const { lugares, pares } = tramosCorredor(corredor, origen);
  const respuestas = await Promise.all(
    pares.map(async ([a, b]) => {
      if (distanciaM(a, b) < MISMO_PUNTO_M) return null;
      return await cliente.ruta(coord(a), coord(b));
    }),
  );
  return armarRuta(lugares, pares, respuestas);
}

/** Igual que trazarRuta, pero síncrono y solo con las fixtures empaquetadas (replay). */
export function trazarRutaFixtures(corredor: Corredor, origen: Punto): RutaCorredor {
  const { lugares, pares } = tramosCorredor(corredor, origen);
  const respuestas = pares.map(([a, b]): RutaCalle | ErrorRutas | null => {
    if (distanciaM(a, b) < MISMO_PUNTO_M) return null;
    const crudo = leerFixture(peticionRuta(coord(a), coord(b)));
    if (!crudo.ok) return crudo;
    return leerRuta(crudo.respuesta);
  });
  return armarRuta(lugares, pares, respuestas);
}

/** Puntos del corredor desde el más cercano al origen, con el tiempo estimado del vehículo. */
export function rutaDesde(corredor: Corredor, origen: Punto): PuntoRuta[] {
  return trazarRutaFixtures(corredor, origen).puntos;
}

function redondear1(x: number): number {
  return Math.round(x * 10) / 10;
}

export function sumarMinutos(hora: string | undefined, min: number): string | undefined {
  if (!hora || !/^\d{1,2}:\d{2}$/.test(hora)) return undefined;
  const [h, m] = hora.split(":").map(Number);
  const total = Math.round(h * 60 + m + min);
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export interface IncidenteEntrada {
  tipo: string;
  categoria?: string; // categoría de Carabineros ya resuelta
  lugar: string | Punto;
  huida?: string;
  vehiculo?: string;
  personas?: number;
  arma: "si" | "no" | "no_se_sabe";
  hora?: string;
  /** Señales posteriores a la llamada (avistamientos, cámaras, avisos): mueven las rutas y la zona. */
  senales?: SenalEntrada[];
}

/** Tipos de señal que entiende el motor. */
export const TIPOS_SENAL = ["llamada", "camara", "patrulla", "vecino", "red_social", "otro"] as const;
export type TipoSenal = (typeof TIPOS_SENAL)[number];

/**
 * Confianza por defecto de cada tipo (0 a 1), la misma escala de hack-agents: una llamada 0,9
 * (`confianza_llamada`), una publicación en redes 0,4 (`x`). Bajo 0,6 una señal no ancla la zona.
 */
export const CONFIANZA_SENAL: Record<TipoSenal, number> = {
  llamada: 0.9,
  camara: 0.85,
  patrulla: 0.9,
  vecino: 0.6,
  red_social: 0.4,
  otro: 0.5,
};

/** Cómo se llama la fuente en el motor (las fuentes "firmes" re-anclan las rutas). */
const FUENTE_MOTOR: Record<TipoSenal, string> = {
  llamada: "llamada",
  camara: "camara",
  patrulla: "unidad",
  vecino: "vecino",
  red_social: "red_social",
  otro: "otro",
};

/** Una señal que llega después de la llamada: dónde y cuándo se vio el vehículo. */
export interface SenalEntrada {
  tipo: TipoSenal;
  /** "HH:MM" o "HH:MM:SS" del mismo día del incidente. */
  hora?: string;
  /** Esquina o lugar ("Kennedy con Alonso de Córdova") o "lng,lat". */
  lugar?: string;
  lng?: number;
  lat?: number;
  /** Hacia dónde iba ("hacia el norte"). */
  huida?: string;
  /** 0 a 1. Sin esto, la de su tipo (CONFIANZA_SENAL). */
  confianza?: number;
  /** De dónde viene, para citarla ("Cámara municipal de Las Condes"). */
  fuente?: string;
}

/** La señal tal como entró al motor y qué hizo con las rutas. */
export interface SenalUsada {
  id: string;
  tipo: TipoSenal;
  hora: string | null;
  lugar: string | null;
  lng: number | null;
  lat: number | null;
  direccion: DireccionHuida | null;
  confianza: number;
  confianza_por_defecto: boolean;
  fuente: string;
  /** aplicada, eco, no_compatible o sin_lugar (#19). Null: la llamada (es el origen). */
  efecto: string | null;
  explicacion: string | null;
}

export interface Accion {
  orden: number;
  accion: "seguir" | "observar" | "acudir" | "avisar_carabineros" | "cortar_ruta" | "sumar_central";
  unidad?: string;
  fuerza: string;
  /** Rol del motor: interceptar, seguir u observar. */
  rol?: string;
  donde: string;
  /** Punto de la propuesta [lon, lat]. */
  punto?: { lat: number; lon: number };
  motivo: string;
  minutos_unidad?: number;
  minutos_vehiculo?: number;
  /** Segundos: ETA de la unidad, ETA del vehículo y margen (vehículo − unidad). */
  eta_unidad_s?: number;
  eta_vehiculo_s?: number;
  margen_s?: number;
  llega_antes?: boolean;
}

export interface Propuesta {
  incidente: {
    tipo: string;
    categoria?: string;
    gravedad: number;
    arma: string;
    vehiculo?: string;
    personas?: number;
    lugar: string;
    comuna: string;
    hora?: string;
  };
  ruta: PuntoRuta[];
  /** Trazado por calle de la ruta [lon, lat]. */
  linea: number[][];
  ruta_conocida: boolean;
  cruce: { comuna: string; lugar: string; minutos: number; hora_estimada?: string } | null;
  acciones: Accion[];
  centrales: Central[];
  /** El plan táctico del motor compartido (el mismo de hack-agents), resumido para el chat. */
  plan: PlanCaso | null;
  /** Puntos, márgenes positivos, tramos sin cobertura y centrales a sumar del motor (#21). */
  intercepcion: Pick<ResultadoIntercepcion, "puntos" | "margenes" | "tramos_sin_cobertura" | "centrales_a_sumar"> | null;
  /** Las señales posteriores que entraron al motor y qué hizo cada una con las rutas (#19). */
  senales: SenalUsada[];
  supuestos: {
    nota: string;
    fuente_tiempos: string;
    proveedor_rutas: string;
    tramos_con_ruta: number;
    tramos_total: number;
    factor_unidad_emergencia: number;
    intercepcion: ResultadoIntercepcion["supuestos"] | null;
    avisos: string[];
  };
  origen_datos: { calles: "real"; limites_comunales: "real"; unidades: "demo"; incidente: "extraido_por_el_modelo" };
}

/** Resumen del planTactico compartido: sin polilíneas para no llenar el chat. */
export interface PlanCaso {
  rutas: { id: string; hacia: string; minutos: number; probabilidad: number; explicacion: string }[];
  zona: string | null;
  propuestas: { unidad: string | null; central: string; rol: string; donde: string | null; eta_s: number | null; margen_s: number | null; motivo: string }[];
  centrales_a_sumar: ResultadoPlanTactico["centrales_a_sumar"];
  supuestos: ResultadoPlanTactico["supuestos"];
  notas: string[];
  origen_datos: ResultadoPlanTactico["origen_datos"];
  fuente: string;
}

/** Dirección cardinal en el texto de la huida ("hacia el poniente"). Null si no dice. */
export function direccionDe(texto: string | undefined): DireccionHuida | null {
  if (!texto) return null;
  // Sinónimos: "oeste" es poniente, "este" es oriente ("noreste" → nororiente).
  const t = normalizar(texto)
    .toLowerCase()
    .replace(/\bnor-?oeste\b/g, "norponiente")
    .replace(/\bnor-?este\b/g, "nororiente")
    .replace(/\bsur-?oeste\b/g, "surponiente")
    .replace(/\bsur-?este\b/g, "suroriente")
    .replace(/\boeste\b/g, "poniente")
    .replace(/\b(hacia el|al) este\b/g, "$1 oriente")
    .replace(/\b(hacia la|a la) cordillera\b/g, "$1 oriente")
    .replace(/\b(hacia la|a la) costa\b/g, "$1 poniente");
  for (const d of ["nororiente", "norponiente", "suroriente", "surponiente", "oriente", "poniente", "norte", "sur"] as const) {
    if (new RegExp(`\\b${d}\\b`).test(t)) return d;
  }
  return null;
}

const HORA_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;

/** "21:04" o "21:04:30" → "21:04:00". */
function horaLarga(hora: string): string {
  const [h, m, s] = hora.split(":");
  return `${h.padStart(2, "0")}:${m}:${s ?? "00"}`;
}

/** Hora ISO de una fecha "YYYY-MM-DD" y una hora de Chile (la demo es en verano: −03:00). */
export function isoDe(fecha: string, hora: string): string {
  return `${fecha}T${horaLarga(hora)}-03:00`;
}

/** Fecha de hoy en Santiago, "YYYY-MM-DD". */
function hoy(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(ahora);
}

/** Hora ISO de hoy en Santiago para "HH:MM" (la demo es en verano: −03:00). Sin hora, ahora al minuto. */
function horaIso(hora: string | undefined, ahora: Date = new Date()): string {
  if (hora && HORA_RE.test(hora)) return isoDe(hoy(ahora), hora);
  return new Date(Math.floor(ahora.getTime() / 60_000) * 60_000).toISOString();
}

/** Señal con lo que lee el motor (confianza y fuente incluidas: actualizar y la zona las usan). */
export type SenalMcp = ExpedienteMotor["senales"][number] & { confianza: number; fuente: string };

/**
 * Señales de la persona o del escenario → señales del motor. `fecha` es el día del incidente.
 * Lanza LugarAmbiguo / DatoNoEncontrado si un lugar no se ubica (con las opciones).
 */
export function senalesAlMotor(
  senales: SenalEntrada[],
  fecha: string,
  opciones: { prefijo?: string; recibida_en?: string } = {},
): { motor: SenalMcp[]; usadas: SenalUsada[] } {
  const motor: SenalMcp[] = [];
  const usadas: SenalUsada[] = [];
  senales.forEach((s, i) => {
    const id = `${opciones.prefijo ?? "senal"}-${i + 1}`;
    const tipo: TipoSenal = (TIPOS_SENAL as readonly string[]).includes(s.tipo) ? s.tipo : "otro";
    let lugar: Lugar | null = null;
    if (s.lng != null && s.lat != null) lugar = resolverLugar({ lng: s.lng, lat: s.lat });
    else if (s.lugar) {
      try {
        lugar = resolverLugar(s.lugar);
      } catch (error) {
        const campo = `senales[${i}].lugar`;
        if (error instanceof LugarAmbiguo) throw new LugarAmbiguo(`Señal ${i + 1}: ${error.message}`, error.entrada, error.opciones, campo);
        if (error instanceof DatoNoEncontrado) throw new DatoNoEncontrado(`Señal ${i + 1} (${campo}): ${error.message}`);
        throw error;
      }
    }
    const hora = s.hora && HORA_RE.test(s.hora) ? isoDe(fecha, s.hora) : null;
    const direccion = direccionDe(s.huida);
    const confianza = s.confianza ?? CONFIANZA_SENAL[tipo];
    motor.push({
      id,
      lat: lugar?.lat ?? null,
      lon: lugar?.lng ?? null,
      ocurrio_en: hora,
      recibida_en: hora ?? opciones.recibida_en ?? new Date(0).toISOString(),
      datos: direccion ? { huida: { direccion } } : null,
      confianza,
      fuente: FUENTE_MOTOR[tipo],
    });
    usadas.push({
      id,
      tipo,
      hora: s.hora ?? null,
      lugar: lugar?.nombre ?? null,
      lng: lugar?.lng ?? null,
      lat: lugar?.lat ?? null,
      direccion,
      confianza,
      confianza_por_defecto: s.confianza == null,
      fuente: s.fuente ?? `Señal de tipo ${tipo} (sin fuente declarada)`,
      efecto: null,
      explicacion: null,
    });
  });
  return { motor, usadas };
}

/** Completa cada señal usada con lo que el motor hizo con ella (los cambios de #19). */
export function conEfecto(usadas: SenalUsada[], cambios: ResultadoPlanTactico["cambios"]): SenalUsada[] {
  return usadas.map((u) => {
    const c = cambios.find((x) => x.senal_id === u.id);
    return c ? { ...u, efecto: c.estado, explicacion: c.explicacion } : u;
  });
}

/** La más tarde de dos horas ISO (sin la segunda, la primera). */
function masTarde(a: string, b: string | null | undefined): string {
  return b && Date.parse(b) > Date.parse(a) ? b : a;
}

/** El incidente del chat como expediente del motor: la llamada es la primera señal. */
function expedienteDe(inc: IncidenteEntrada, origen: Lugar, hora: string, extra: SenalMcp[] = []): ExpedienteMotor {
  const direccion = direccionDe(inc.huida);
  const ultima = [...extra].reverse().find((s) => s.ocurrio_en) ?? null;
  return {
    incidente: {
      id: "caso",
      version: 1 + extra.length,
      arma: ARMA_MOTOR[inc.arma],
      huida: direccion ? { direccion, lat: null, lon: null, hora } : null,
      comuna_actual: comunaDe(coord(origen)),
      senales: ["llamada", ...extra.map((s) => s.id)],
      procedencia: { huida: ["llamada"] },
      centrales: [],
      actualizado_en: masTarde(hora, ultima?.ocurrio_en),
      // Campo del motor compartido (backend/shared): conserva su nombre.
      simulada: true,
    },
    senales: [
      { id: "llamada", lat: origen.lat, lon: origen.lng, ocurrio_en: hora, recibida_en: hora, datos: direccion ? { huida: { direccion } } : null },
      ...extra,
    ],
  };
}

function resumirPlan(r: ResultadoPlanTactico): PlanCaso {
  return {
    rutas: r.rutas.map((x) => ({ id: x.id, hacia: x.salida.nombre, minutos: x.minutos, probabilidad: x.probabilidad, explicacion: x.explicacion })),
    zona: r.resumen_zona,
    propuestas: r.propuestas_base.map((p) => ({
      unidad: p.unidad,
      central: p.central,
      rol: p.rol,
      donde: p.destino.nombre,
      eta_s: p.eta,
      margen_s: p.margen,
      motivo: p.motivo,
    })),
    centrales_a_sumar: r.centrales_a_sumar,
    supuestos: r.supuestos,
    notas: r.notas,
    origen_datos: r.origen_datos,
    fuente: r.fuente_tiempos,
  };
}

const FUERZA_MOTOR: Record<Unidad["fuerza"], UnidadMotor["fuerza"]> = {
  carabineros: "carabineros",
  "sc-las-condes": "seguridad_municipal",
  "sc-vitacura": "seguridad_municipal",
};

/** Unidad del escenario → unidad del motor (comuna con código CUT; Carabineros sin comuna). */
export function aMotor(u: Unidad): UnidadMotor {
  const fuerza = FUERZA_MOTOR[u.fuerza];
  return {
    id: u.id,
    fuerza,
    central: u.fuerza,
    comuna: fuerza === "seguridad_municipal" ? comunaDe([u.lng, u.lat]) : null,
    lat: u.lat,
    lon: u.lng,
    estado: u.estado === "disponible" ? "disponible" : "ocupada",
    simulada: true,
  };
}

/** Central del escenario para un código de comuna ("13132" → sc-vitacura). */
function centralDeComuna(codigo: string | null): Central | undefined {
  if (!codigo) return undefined;
  const nombre = normalizar(nombreComuna(codigo));
  return CENTRALES.find((c) => normalizar(c.jurisdiccion) === nombre);
}

export function nombreCentral(id: string): string {
  return CENTRALES.find((c) => c.id === id)?.nombre.replace("Central de monitoreo de ", "") ?? id;
}

const ARMA_MOTOR = { si: true, no: false, no_se_sabe: null } as const;

/** La unidad elegible que llega antes al punto, con su ETA (matriz o respaldo). */
async function masRapida(cliente: ClienteRutas, punto: Punto, filtro: (u: Unidad) => boolean) {
  const candidatas = UNIDADES.filter((u) => u.estado === "disponible" && filtro(u));
  if (!candidatas.length) return null;
  const etas = await etasADestinos(cliente, candidatas.map(aMotor), [coord(punto)], PARAMETROS);
  const lista = candidatas
    .map((u) => ({ unidad: u, s: etas.porUnidad.get(u.id)?.[0]?.segundos ?? Infinity }))
    .sort((a, b) => a.s - b.s || (a.unidad.id < b.unidad.id ? -1 : 1));
  const u = lista[0];
  return { unidad: u.unidad, min: redondear1(u.s / 60), s: Math.round(u.s), avisos: etas.avisos };
}

function desdePropuesta(p: PropuestaIntercepcion, accion: Accion["accion"], motivo?: string): Accion {
  return {
    orden: 0,
    accion,
    unidad: p.unidad,
    fuerza: nombreCentral(p.central),
    rol: p.rol,
    donde: p.punto.nombre,
    punto: { lat: p.punto.lat, lon: p.punto.lon },
    motivo: motivo ?? p.motivo,
    minutos_unidad: redondear1(p.eta_unidad_s / 60),
    minutos_vehiculo: redondear1(p.eta_auto_s / 60),
    eta_unidad_s: p.eta_unidad_s,
    eta_vehiculo_s: p.eta_auto_s,
    margen_s: p.margen_s,
    llega_antes: p.margen_s > 0,
  };
}

/**
 * Propuesta de respuesta. Cliente de rutas por defecto: fixtures (sin red). El servidor pasa el
 * de RUTAS_PROVEEDOR (clienteRutasMcp).
 */
export async function proponer(inc: IncidenteEntrada, opciones: { cliente?: ClienteRutas; ahora?: string } = {}): Promise<Propuesta> {
  const cliente = opciones.cliente ?? crearClienteRutas();
  const origen = resolverLugar(inc.lugar);
  // El mismo plan táctico de hack-agents (rutas probables, zona, D19 e intercepción).
  const horaLlamada = horaIso(inc.hora);
  // Las señales son del mismo día que la llamada; el plan se calcula a la hora de la última.
  const fecha = hoy();
  const { motor: extra, usadas } = senalesAlMotor(inc.senales ?? [], fecha, { recibida_en: horaLlamada });
  const hora = opciones.ahora ?? extra.reduce((h, s) => masTarde(h, s.ocurrio_en), horaLlamada);
  const plan = await planTactico(expedienteDe(inc, origen, horaLlamada, extra), UNIDADES.map(aMotor), null, hora, { cliente });
  const corredor = inc.huida ? resolverCorredor(inc.huida) : null;
  const trazado = corredor ? await trazarRuta(corredor, origen, cliente) : null;
  const ruta = trazado?.puntos ?? [];
  const gravedadBase = inc.categoria ? (GRAVEDAD[inc.categoria] ?? 3) : 3;
  const gravedad = inc.arma === "si" ? Math.max(gravedadBase, 6) : gravedadBase;
  const conArma = inc.arma === "si";
  const grave = conArma || gravedad >= 6;
  const comunaOrigen = comunaDe(coord(origen));
  const avisos: string[] = [...(trazado?.avisos ?? [])];

  const iCruce = ruta.findIndex((p) => p.comuna !== origen.comuna);
  const cruce =
    iCruce >= 0
      ? {
          comuna: ruta[iCruce].comuna,
          lugar: ruta[iCruce].lugar,
          minutos: ruta[iCruce].minutos,
          hora_estimada: sumarMinutos(inc.hora, ruta[iCruce].minutos),
        }
      : null;

  // Motor compartido: puntos cada ~300 m y en los cruces, márgenes y roles (#21).
  const res =
    trazado && corredor && trazado.linea.length >= 2
      ? await intercepcion(
          [{ id: "R1", nombre: corredor.nombre, probabilidad: 1, senales: [], polilinea: trazado.linea, tiempos_s: trazado.tiempos_s }],
          UNIDADES.map(aMotor),
          {
            cliente,
            incidente_id: "caso",
            arma: ARMA_MOTOR[inc.arma],
            transcurrido_s: 0,
            comuna_actual: comunaOrigen,
            cruces: ruta.map((p): CruceVia => ({ nombre: p.lugar, coord: [p.lng, p.lat] })),
          },
        )
      : null;
  if (res) avisos.push(...res.supuestos.avisos);
  const propuestas = res?.propuestas ?? [];
  const acciones: Accion[] = [];
  const enCruce = (p: PropuestaIntercepcion) => cruce && centralDeComuna(p.punto.comuna)?.jurisdiccion === cruce.comuna;

  // 1. La seguridad municipal de la comuna de origen sigue a distancia (o acude, sin ruta).
  const sigue = propuestas.find((p) => p.rol === "seguir" && p.punto.comuna === comunaOrigen);
  if (sigue) {
    acciones.push(desdePropuesta(sigue, "seguir"));
  } else {
    const local = await masRapida(cliente, origen, (u) => u.jurisdiccion === origen.comuna);
    if (local) {
      avisos.push(...local.avisos);
      acciones.push({
        orden: 0,
        accion: ruta.length ? "seguir" : "acudir",
        unidad: local.unidad.id,
        fuerza: nombreCentral(local.unidad.fuerza),
        rol: ruta.length ? "seguir" : undefined,
        donde: ruta.length ? `Desde ${origen.nombre}, por ${corredor!.nombre}` : origen.nombre,
        motivo: conArma
          ? "Hay un arma a la vista: seguir a distancia y reportar posición, sin interceptar."
          : ruta.length
            ? "Es la unidad disponible que llega antes al origen; mantiene contacto visual y reporta posición."
            : "Es la unidad disponible que llega antes; se desconoce la ruta de huida.",
        minutos_unidad: local.min,
        eta_unidad_s: local.s,
      });
    }
  }

  // 2. Cortar la ruta (con arma o delito grave). Con arma solo Carabineros; sin arma, cualquier
  //    fuerza (#21). Si nadie llega antes, se avisa a Carabineros.
  if (grave) {
    const corte = propuestas.find((p) => p.rol === "interceptar");
    if (corte) {
      acciones.push(
        desdePropuesta(
          corte,
          "cortar_ruta",
          `${corte.motivo}${conArma ? " Arma a la vista: la intervención corresponde a Carabineros." : ""}`,
        ),
      );
    } else {
      const cb = await masRapida(cliente, origen, (u) => u.fuerza === "carabineros");
      acciones.push({
        orden: 0,
        accion: "avisar_carabineros",
        unidad: cb?.unidad.id,
        fuerza: "Carabineros",
        donde: origen.nombre,
        motivo: conArma
          ? "Arma a la vista: la intervención corresponde a Carabineros. Ninguna patrulla llega antes que el vehículo a la ruta."
          : "Delito de gravedad alta: se avisa a Carabineros.",
        minutos_unidad: cb?.min,
        eta_unidad_s: cb?.s,
      });
    }
  }

  // 3. Cruce de límite comunal: la central vecina se suma al incidente compartido (no hay
  //    traspaso) y una unidad suya toma el seguimiento del otro lado.
  if (cruce) {
    const local = acciones[0]?.unidad;
    const esCruce = (c: { central: string }) => centralDeComuna(c.central.replace("municipal-", ""))?.jurisdiccion === cruce.comuna;
    const d19 = res?.centrales_a_sumar.find(esCruce) ?? plan.centrales_a_sumar.find(esCruce);
    acciones.push({
      orden: 0,
      accion: "sumar_central",
      fuerza: nombreCentral(centralDeComuna(comunaOrigen)?.id ?? ""),
      donde: cruce.lugar,
      motivo:
        `La central de ${cruce.comuna} se suma al mismo incidente antes de que el vehículo cruce ` +
        `(≈ ${cruce.minutos} min).${local ? ` La unidad ${local} no sigue fuera de ${origen.comuna}.` : ""}` +
        (d19 ? ` ${d19.motivo}` : ` D19: se suma sola cuando falten ≤${PARAMETROS.sumar_central.minutos_al_limite} min; ahora la propone el operador.`),
      minutos_vehiculo: cruce.minutos,
    });
    const vecina = propuestas.find((p) => p.fuerza === "seguridad_municipal" && enCruce(p) && p.unidad !== local);
    if (vecina) {
      acciones.push(
        desdePropuesta(
          vecina,
          "seguir",
          `${vecina.motivo} Toma el seguimiento en ${cruce.comuna}.`,
        ),
      );
    }
  }

  // 4. El resto de las propuestas del motor (observar en otros puntos).
  for (const p of propuestas) {
    if (acciones.some((a) => a.unidad === p.unidad)) continue;
    if (p.rol === "interceptar" && !grave) continue;
    acciones.push(desdePropuesta(p, p.rol === "interceptar" ? "cortar_ruta" : p.rol === "seguir" ? "seguir" : "observar"));
  }
  acciones.forEach((a, i) => (a.orden = i + 1));

  const fuerzasInvolucradas = new Set<string>();
  for (const u of UNIDADES) if (acciones.some((a) => a.unidad === u.id)) fuerzasInvolucradas.add(u.fuerza);
  CENTRALES.filter((c) => c.jurisdiccion === origen.comuna || c.jurisdiccion === cruce?.comuna).forEach((c) =>
    fuerzasInvolucradas.add(c.id),
  );
  if (grave) fuerzasInvolucradas.add("carabineros");

  return {
    incidente: {
      tipo: inc.tipo,
      categoria: inc.categoria,
      gravedad,
      arma: inc.arma,
      vehiculo: inc.vehiculo,
      personas: inc.personas,
      lugar: origen.nombre,
      comuna: origen.comuna,
      hora: inc.hora,
    },
    ruta,
    linea: trazado?.linea ?? [],
    ruta_conocida: corredor != null,
    cruce,
    acciones,
    centrales: CENTRALES.filter((c) => fuerzasInvolucradas.has(c.id)),
    plan: resumirPlan(plan),
    senales: conEfecto(usadas, plan.cambios),
    intercepcion: res
      ? { puntos: res.puntos, margenes: res.margenes, tramos_sin_cobertura: res.tramos_sin_cobertura, centrales_a_sumar: res.centrales_a_sumar }
      : null,
    supuestos: {
      nota: SUPUESTOS_NOTA,
      fuente_tiempos: res?.supuestos.fuente_tiempos ?? (trazado?.tramos_con_ruta ? FUENTE_RUTAS : "línea recta (respaldo)"),
      proveedor_rutas: cliente.proveedor,
      tramos_con_ruta: trazado?.tramos_con_ruta ?? 0,
      tramos_total: trazado?.tramos_total ?? 0,
      factor_unidad_emergencia: PARAMETROS.factor_unidad_emergencia,
      intercepcion: res?.supuestos ?? null,
      avisos: [...new Set(avisos)],
    },
    origen_datos: { calles: "real", limites_comunales: "real", unidades: "demo", incidente: "extraido_por_el_modelo" },
  };
}

export interface AlertaEntrada {
  confirmado_por_operador: boolean;
  centrales: string[];
  resumen: string;
  tipo: string;
  lugar: string;
  arma: "si" | "no" | "no_se_sabe";
  vehiculo?: string;
  huida?: string;
  hora?: string;
  acciones?: string[];
}

/** Arma la misma alerta para cada central. Sin confirmación del operador, no hace nada. */
export function armarAlertas(a: AlertaEntrada, ahora: Date = new Date()) {
  if (a.confirmado_por_operador !== true) {
    throw new FaltaConfirmacion(
      "No se envió nada: falta la confirmación explícita del operador. Muéstrale la propuesta y " +
        "vuelve a llamar con confirmado_por_operador = true solo si la aprueba.",
    );
  }
  const centrales = a.centrales.map((entrada) => {
    const c = CENTRALES.find((x) => x.id === entrada || coincide(entrada, [x.nombre, x.jurisdiccion, x.fuerza]));
    if (!c) {
      throw new DatoNoEncontrado(
        `No conozco la central "${entrada}". Centrales: ${CENTRALES.map((x) => `${x.id} (${x.nombre})`).join("; ")}.`,
      );
    }
    return c;
  });
  const unicas = [...new Map(centrales.map((c) => [c.id, c])).values()];
  const id = `ALR-${ahora.getTime().toString(36).toUpperCase()}`;
  const contenido = {
    tipo: a.tipo,
    lugar: a.lugar,
    arma: a.arma,
    vehiculo: a.vehiculo,
    huida: a.huida,
    hora: a.hora,
    resumen: a.resumen,
    acciones: a.acciones ?? [],
  };
  return {
    id,
    enviada_en: ahora.toISOString(),
    demo: true,
    contenido,
    destinatarios: unicas.map((c) => ({ central: c.id, nombre: c.nombre, fuerza: c.fuerza, estado: "no enviado" })),
  };
}
