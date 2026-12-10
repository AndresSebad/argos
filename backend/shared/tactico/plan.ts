// planTactico: el plan táctico completo de un incidente. Determinista (código, no LLM): con la
// misma entrada, la misma salida y los mismos IDs. Un solo motor para argos-agents y argos-mcp:
// 1. rutasProbables (#18) desde el origen (la llamada) y actualizar (#19) con cada señal unida,
//    en orden de hora.
// 2. zonaBusquedaIsocronas (#20) desde la última señal confiable.
// 3. centralesPorRutas (D19): qué centrales se suman al incidente compartido.
// 4. intercepcion (#21): puntos, márgenes y roles por unidad. Cada propuesta espera a la central
//    dueña de la unidad: el motor propone, la persona decide.
// Los tiempos por calle salen del cliente de rutas (D20: fixtures por defecto, sin red).

import { coberturaMinima, comunaDeUnidad, formatoTiempo, unidadesElegibles, type CoberturaUnidad } from "./asignacion";
import { avistamientos, msDe, normalizarEntrada, velocidadEstimada, type Avistamiento } from "./avistamientos";
import { comunaDe, nombreComuna } from "./comunas";
import { redondearCoord } from "./geo";
import { etasADestinos, intercepcion, rolesPermitidos, type ResultadoIntercepcion } from "./intercepcion";
import { centralesPorRutas, detectarCruce, type ComunaEnRuta } from "./limites";
import { conParametros, PARAMETROS, type CambiosParametros, type Parametros } from "./parametros";
import type { Grafo } from "./red";
import { crearClienteRutas, FUENTE_RUTAS, type ClienteRutas } from "./rutas/cliente";
import {
  actualizar,
  aRutaProbable,
  normalizarProbabilidades,
  raizDeEco,
  posicionEnRuta,
  rutaJSON,
  rutasProbables,
  type CambioRutas,
  type HechoHistorial,
  type RutaHuida,
  type SenalRutas,
} from "./rutas/motor";
import type {
  CentralASumar,
  EntradaMotor,
  IncidenteMotor,
  LimiteCruzado,
  Origen,
  PlanTactico,
  PlanTurnoMotor,
  Prediccion,
  PropuestaMotor,
  PuntoIntercepcion,
  SenalMotor,
  Supuestos,
  TramoSinCobertura,
  UnidadMotor,
  ZonaBusqueda,
} from "./tipos";
import { ZONA_ISOCRONAS, zonaBusquedaIsocronas, type SenalZona, type ZonaIsocronas } from "./zona";

export interface OpcionesPlan {
  /** Cliente de rutas (D20). Por defecto, fixtures: sin red. */
  cliente?: ClienteRutas;
  /** Grafo de la red troncal (puntos clave en cada ruta). Por defecto, el empaquetado. */
  grafo?: Grafo;
  /** Respaldo que decidió Jev: ID de ruta ("R1") → IDs de señales que la respaldan. */
  respaldo?: Record<string, string[]>;
  /** Velocidad del auto para la zona, km/h. Por defecto, la estimada con los avistamientos. */
  velocidad_kmh?: number;
  /** Cambios a los parámetros por defecto (D19, D26, umbrales). Salen en `supuestos`. */
  parametros?: CambiosParametros;
  /** Hechos del historial (D1) para el término historial de D26. */
  hechos?: HechoHistorial[];
  /**
   * Ajuste externo de la distribución de rutas (agente de IA de argos-agents, T28). No elige una
   * ruta: devuelve la probabilidad por ID de ruta (las que falten conservan la del motor) y una
   * nota para citar, o null para dejar la del motor. Si falla, queda la del motor. El motor
   * sigue puro: sin esta opción, la salida es la misma de siempre.
   */
  ajustarRutas?: (rutas: RutaHuida[]) => Promise<AjusteRutas | null>;
}

/** Lo que devuelve `OpcionesPlan.ajustarRutas`. */
export interface AjusteRutas {
  probabilidades: Record<string, number>;
  nota: string;
}

/** Aplica un ajuste externo sobre la distribución. Ignora IDs desconocidos y valores no válidos. */
async function aplicarAjusteExterno(
  rutas: RutaHuida[],
  ajustar: OpcionesPlan["ajustarRutas"],
  notas: string[],
): Promise<RutaHuida[]> {
  if (!ajustar || rutas.length === 0) return rutas;
  let ajuste: AjusteRutas | null;
  try {
    ajuste = await ajustar(rutas);
  } catch {
    return rutas;
  }
  if (!ajuste) return rutas;
  const exactas = rutas.map((r) => {
    const p = ajuste.probabilidades[r.id];
    return typeof p === "number" && Number.isFinite(p) && p >= 0 ? p : r.probabilidad_exacta;
  });
  if (!(exactas.reduce((s, x) => s + x, 0) > 0)) return rutas;
  notas.push(ajuste.nota);
  return normalizarProbabilidades(rutas, exactas);
}

/** Qué es real y qué es simulado en esta salida. */
export interface OrigenDatos {
  /** Calles, tiempos y límites comunales (Mapbox, OSM, BCN). */
  calles: Origen;
  limites_comunales: Origen;
  /** "simulado" si alguna unidad es simulada. */
  unidades: Origen;
  /** "simulado" si el incidente es simulado. */
  avistamientos: Origen;
}

export interface ResultadoPlanTactico {
  prediccion: Prediccion;
  zona: ZonaBusqueda | null;
  intercepciones: PuntoIntercepcion[];
  /** Propuestas listas para proponer. Todas piden aprobación de su central. */
  propuestas_base: PropuestaMotor[];
  tramos_sin_cobertura: TramoSinCobertura[];
  comunas_en_ruta: ComunaEnRuta[];
  /** Centrales a sumar al incidente compartido (D19), con su motivo. */
  centrales_a_sumar: CentralASumar[];
  cobertura_minima: CoberturaUnidad[];
  /** Payload de limite.cruzado si el último avistamiento está en otra comuna. */
  limite_cruzado: LimiteCruzado | null;
  /** Dónde estaría el auto ahora en la ruta más probable. */
  posicion_estimada: { lat: number; lon: number } | null;
  /** El PlanTactico (payload de plan_tactico.propuesto). */
  plan: PlanTactico;
  /** Rutas con salida, términos D26 y explicación (JSON plano, para tools y paneles). */
  rutas: ReturnType<typeof rutaJSON>[];
  /** Cómo movió cada señal las probabilidades (#19), en orden. */
  cambios: CambioRutas[];
  /** Frase corta de la zona de búsqueda (#20). */
  resumen_zona: string | null;
  /** De dónde salen los tiempos (D20). Para citar. */
  fuente_tiempos: string;
  /** Pesos, umbrales, velocidades y fuentes usados. Para citar y no presentarlos como certezas. */
  supuestos: Supuestos;
  origen_datos: OrigenDatos;
  /** Límites de este cálculo, para que nadie invente lo que no está. */
  notas: string[];
}

/** Hash FNV-1a de 32 bits en base 36: IDs deterministas sin async. */
export function hashCorto(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).padStart(7, "0");
}

/** "3 minutes" → milisegundos. Acepta seconds, minutes y hours. */
export function duracionMs(texto: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(second|minute|hour)s?$/.exec(texto.trim());
  if (!m) return 3 * 60_000;
  const n = Number(m[1]);
  return n * (m[2] === "second" ? 1000 : m[2] === "minute" ? 60_000 : 3_600_000);
}

interface PiezasSupuestos {
  cliente: ClienteRutas;
  vel: { kmh: number; estimada: boolean };
  inter: ResultadoIntercepcion | null;
  avisos: string[];
  hay_rutas: boolean;
}

function supuestosDe(p: Parametros, s: PiezasSupuestos): Supuestos {
  return {
    fuente_rutas: s.hay_rutas ? FUENTE_RUTAS : "Sin rutas por calle",
    proveedor_rutas: s.cliente.proveedor,
    etas_con_matriz: s.inter?.supuestos.etas_con_matriz ?? 0,
    etas_total: s.inter?.supuestos.etas_total ?? 0,
    velocidad_auto_kmh: s.vel.kmh,
    velocidad_estimada: s.vel.estimada,
    factor_unidad_emergencia: p.factor_unidad_emergencia,
    pesos: { ...p.pesos },
    sigma_m: p.sigma_m,
    radio_candidatas_m: p.radio_candidatas_m,
    sumar_central: { ...p.sumar_central },
    avisos: [...new Set(s.avisos)],
  };
}

function origenDatos(incidente: IncidenteMotor | null, unidades: UnidadMotor[]): OrigenDatos {
  return {
    calles: "real",
    limites_comunales: "real",
    unidades: unidades.some((u) => u.simulada) ? "simulado" : "real",
    avistamientos: incidente?.simulada ? "simulado" : "real",
  };
}

function vacio(
  incidente: IncidenteMotor | null,
  unidades: UnidadMotor[],
  ahora: string,
  p: Parametros,
  cliente: ClienteRutas,
  nota: string,
): ResultadoPlanTactico {
  const id = incidente?.id ?? "";
  const simulada = incidente?.simulada ?? false;
  const prediccion: Prediccion = { incidente_id: id, rutas: [], area_alcanzable: null, calculada_en: ahora, simulada };
  const fuente = "Sin rutas por calle";
  return {
    prediccion,
    zona: null,
    intercepciones: [],
    propuestas_base: [],
    tramos_sin_cobertura: [],
    comunas_en_ruta: [],
    centrales_a_sumar: [],
    cobertura_minima: [],
    limite_cruzado: null,
    posicion_estimada: null,
    plan: {
      incidente_id: id,
      version: incidente?.version ?? 0,
      prediccion,
      zona: null,
      puntos: [],
      propuestas: [],
      cobertura_minima: [],
      sin_cobertura: [],
      fuente_tiempos: fuente,
      calculado_en: ahora,
      simulada,
    },
    rutas: [],
    cambios: [],
    resumen_zona: null,
    fuente_tiempos: fuente,
    supuestos: supuestosDe(p, { cliente, vel: { kmh: p.velocidad_auto_kmh, estimada: false }, inter: null, avisos: [], hay_rutas: false }),
    origen_datos: origenDatos(incidente, unidades),
    notas: [nota],
  };
}

/** Lo que actualizar y la zona leen de una señal (la Senal de argos-agents trae todo). */
type SenalPlan = SenalMotor & Partial<Pick<SenalRutas, "confianza" | "fuente" | "puerta" | "fuente_raiz" | "eco_de" | "extracto">>;

/** Señales unidas que mueven las probabilidades: todas menos la del origen. */
function senalesParaActualizar(senales: SenalPlan[], incidente: IncidenteMotor, origen_id: string | null): SenalRutas[] {
  const propias = new Set(incidente.senales);
  return senales
    .filter((s) => s.id !== origen_id && (!propias.size || propias.has(s.id)))
    .map((s) => ({
      id: s.id,
      lat: s.lat,
      lon: s.lon,
      ocurrio_en: s.ocurrio_en,
      recibida_en: s.recibida_en,
      confianza: s.confianza ?? null,
      fuente: s.fuente ?? null,
      puerta: s.puerta ?? null,
      fuente_raiz: s.fuente_raiz ?? null,
      eco_de: s.eco_de ?? null,
      extracto: s.extracto ?? null,
    }));
}

/** Fuentes de un avistamiento firme: re-ancla las rutas si no calza con ninguna (a más de 3σ). */
const FUENTES_ANCLA = new Set(["llamada", "telefono", "terreno", "unidad", "patrulla", "radio", "camara", "cámara", "camaras"]);

/** Un avistamiento firme con lugar, hora y confianza suficiente (la de la zona, #20). */
function esAncla(s: SenalRutas): boolean {
  const f = (s.fuente ?? s.puerta ?? "").toLowerCase();
  const eco = raizDeEco(s) !== null;
  return (
    !eco &&
    (FUENTES_ANCLA.has(f) || s.puerta === "llamada") &&
    s.lat !== null &&
    s.lon !== null &&
    msDe(s.ocurrio_en) !== null &&
    (s.confianza ?? 1) >= ZONA_ISOCRONAS.confianza_min
  );
}

/** Señales por hora del hecho (las sin hora, al final), estable. */
function ordenPorHora(senales: SenalRutas[]): SenalRutas[] {
  return senales
    .map((s, i) => ({ s, i, t: msDe(s.ocurrio_en ?? s.recibida_en ?? null) ?? Infinity }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.s);
}

/** Avistamientos como señales de la zona. Sin confianza declarada, cuentan como confirmados. */
function senalesZona(vistos: Avistamiento[], senales: SenalPlan[]): SenalZona[] {
  const porId = new Map(senales.map((s) => [s.id, s]));
  return vistos.map((v) => ({ id: v.senal_id, lat: v.coord[1], lon: v.coord[0], hora: v.hora, confianza: porId.get(v.senal_id)?.confianza ?? 1 }));
}

/** El respaldo de Jev: suma la señal a la ruta y sube su peso (× (1 + peso_respaldo)). */
function aplicarRespaldo(rutas: RutaHuida[], respaldo: Record<string, string[]> | undefined, p: Parametros): RutaHuida[] {
  if (!respaldo || !rutas.some((r) => respaldo[r.id]?.length)) return rutas;
  const exactas = rutas.map((r) => r.probabilidad_exacta * (respaldo[r.id]?.length ? 1 + p.peso_respaldo : 1));
  return normalizarProbabilidades(rutas, exactas).map((r) =>
    respaldo[r.id]?.length ? { ...r, senales: [...new Set([...r.senales, ...respaldo[r.id]])] } : r,
  );
}

function zonaContrato(z: ZonaIsocronas, incidente_id: string, kmh: number): ZonaBusqueda {
  return {
    incidente_id,
    ultimo_avistamiento: { lat: z.desde.lat, lon: z.desde.lon, hora: z.desde.hora, senal_id: z.desde.senal_id ?? "" },
    velocidad_estimada: kmh,
    isocronas: z.isocronas.map((i) => ({ minutos: i.minutos, poligono: i.poligono })),
    simulada: z.simulada,
  };
}

/**
 * Plan táctico de un incidente.
 * @param entrada El incidente o, mejor, el expediente (trae las señales con su lugar y hora).
 * @param unidades Las unidades con su GPS (de todas las centrales).
 * @param planTurno El plan de patrullaje del turno (uno o varios, por comuna), si hay.
 * @param ahora Hora ISO del cálculo. En replay, la hora del evento.
 */
export async function planTactico(
  entrada: EntradaMotor,
  unidades: UnidadMotor[],
  planTurno: PlanTurnoMotor | PlanTurnoMotor[] | null | undefined,
  ahora: string,
  opciones: OpcionesPlan = {},
): Promise<ResultadoPlanTactico> {
  const p = opciones.parametros ? conParametros(opciones.parametros) : PARAMETROS;
  const cliente = opciones.cliente ?? crearClienteRutas();
  const datos = normalizarEntrada(entrada);
  if (!datos) return vacio(null, unidades, ahora, p, cliente, "El expediente no tiene incidente.");
  const { incidente } = datos;
  const senales = datos.senales as SenalPlan[];
  const vistos = avistamientos(datos);
  const ultimo = vistos[vistos.length - 1];
  if (!ultimo) {
    return vacio(incidente, unidades, ahora, p, cliente, "Sin último punto conocido (ninguna señal trae lugar): no hay rutas ni zona.");
  }
  const simulada = incidente.simulada;
  const notas: string[] = [];
  const avisos: string[] = [];

  // 1. Rutas probables desde el origen (#18) y actualización con cada señal unida (#19). Un
  //    avistamiento firme (otra llamada, terreno, cámara) con lugar y hora re-ancla las rutas
  //    solo si no es compatible con ninguna.
  const opcionesRutas = {
    cliente,
    grafo: opciones.grafo,
    parametros: opciones.parametros,
    hechos: opciones.hechos,
    ajustes: { max_rutas: p.max_rutas, min_rutas: Math.min(3, p.max_rutas), factor_velocidad: p.factor_velocidad_huida },
  };
  let base = await rutasProbables(entrada, opcionesRutas);
  const origen = vistos[0];
  const posteriores = ordenPorHora(senalesParaActualizar(senales, incidente, origen.senal_id));
  // Cada señal, en orden de hora, mueve las probabilidades (actualizar). Un avistamiento firme
  // compatible con alguna ruta (a ≤ 3σ) también solo las mueve: con confianza alta, concentra
  // la probabilidad en la ruta que pasa por ahí. Re-ancla solo si no calza con ninguna ruta (o
  // no hay rutas): el auto tomó un camino que el motor no predijo.
  let act: { rutas: RutaHuida[]; historial: CambioRutas[] } = { rutas: base.rutas, historial: [] };
  for (const senal of posteriores) {
    const r = actualizar(act.rutas, senal, { parametros: opciones.parametros, historial: act.historial });
    const reAnclar = esAncla(senal) && (r.cambio.estado === "no_compatible" || !act.rutas.length);
    if (!reAnclar) {
      act = { rutas: r.rutas, historial: r.historial };
      continue;
    }
    const s = senales.find((x) => x.id === senal.id);
    const dir = s?.datos?.huida?.direccion ?? null;
    base = await rutasProbables(
      { id: incidente.id, origen: { lat: senal.lat!, lon: senal.lon! }, hora: senal.ocurrio_en!, direccion: dir, senal_id: senal.id, simulada },
      opcionesRutas,
    );
    act = { rutas: base.rutas, historial: act.historial };
    notas.push(
      `Rutas re-ancladas en la señal ${senal.id} (${senal.fuente ?? senal.puerta ?? "avistamiento"}): no calza con ninguna ruta, parten desde ese punto y hora.`,
    );
  }
  avisos.push(...base.supuestos.avisos);
  const conRespaldo = aplicarRespaldo(act.rutas, opciones.respaldo, p);
  const rutas = (await aplicarAjusteExterno(conRespaldo, opciones.ajustarRutas, notas)).sort(
    (a, b) => b.probabilidad_exacta - a.probabilidad_exacta || (a.id < b.id ? -1 : 1),
  );
  if (!rutas.length) notas.push("Sin rutas por calle desde el origen: no hay puntos de intercepción.");
  if (!base.supuestos.direccion) notas.push("Dirección de huida desconocida: las rutas reparten la probabilidad.");
  const ahoraMs = msDe(ahora) ?? msDe(ultimo.hora) ?? 0;
  const origenMs = msDe(rutas[0]?.hora_origen ?? base.supuestos.origen.hora ?? origen.hora) ?? ahoraMs;
  const transcurrido = Math.max(0, (ahoraMs - origenMs) / 1000);
  const vel = opciones.velocidad_kmh !== undefined ? { kmh: opciones.velocidad_kmh, estimada: false } : velocidadEstimada(vistos, p);
  if (vel.estimada) notas.push(`Velocidad del auto estimada con los dos últimos avistamientos: ${vel.kmh} km/h.`);

  // 2. Zona de búsqueda con isócronas desde la última señal confiable (#20).
  const z = await zonaBusquedaIsocronas(
    cliente,
    senalesZona(vistos, senales),
    { id: origen.senal_id, lat: origen.coord[1], lon: origen.coord[0], hora: origen.hora },
    ahora,
    { minutos: [...p.isocronas_min], incidente_id: incidente.id, simulada },
  );
  avisos.push(...z.avisos);
  const zona = zonaContrato(z, incidente.id, vel.kmh);
  const marcada = z.isocronas.find((i) => i.marcada) ?? z.isocronas[z.isocronas.length - 1];

  const prediccion: Prediccion = {
    incidente_id: incidente.id,
    rutas: rutas.map(aRutaProbable),
    area_alcanzable: marcada?.poligono ?? null,
    calculada_en: ahora,
    simulada,
  };

  // 3. D19: centrales a sumar. La del lugar del último avistamiento, siempre.
  const principal = rutas[0] ?? null;
  const posicion = principal ? redondearCoord(posicionEnRuta(principal, ahora).punto) : ultimo.coord;
  const comunaAuto = comunaDe(ultimo.coord) ?? comunaDe(posicion) ?? incidente.comuna_actual;
  const inicio: [number, number] = base.supuestos.origen.hora ? [base.supuestos.origen.lon, base.supuestos.origen.lat] : [origen.coord[0], origen.coord[1]];
  const d19 = centralesPorRutas(rutas, { origen: inicio, hora: base.supuestos.origen.hora || origen.hora, transcurrido_s: transcurrido, arma: incidente.arma, parametros: p });
  const comunas_en_ruta = d19.comunas;
  const centrales_a_sumar = [...d19.centrales];
  if (comunaAuto) {
    const c = comunas_en_ruta.find((x) => x.comuna === comunaAuto);
    if (c && !c.actual) Object.assign(c, { actual: true, sumar: true, distancia_limite_m: 0, eta_limite_s: 0, punto_limite: null, motivo: `El último avistamiento está en ${c.nombre}.` });
    const central = c?.central ?? `municipal-${comunaAuto}`;
    if (!centrales_a_sumar.some((x) => x.central === central)) {
      centrales_a_sumar.unshift({ central, motivo: `El último avistamiento está en ${nombreComuna(comunaAuto)}.` });
    }
    comunas_en_ruta.sort((a, b) => Number(b.comuna === comunaAuto) - Number(a.comuna === comunaAuto));
  }
  const limite_cruzado = detectarCruce(vistos, incidente.comuna_actual);

  // Cobertura mínima en las comunas involucradas.
  const elegibles = unidadesElegibles(unidades, incidente);
  const involucradas = [...new Set([comunaAuto, ...comunas_en_ruta.filter((c) => c.sumar).map((c) => c.comuna)].filter((c): c is string => !!c))];
  const planes = planTurno ? (Array.isArray(planTurno) ? planTurno : [planTurno]) : [];
  if (!planes.length) notas.push("Sin plan de turno: la cobertura mínima deja una unidad por comuna involucrada.");
  const cobertura_minima = coberturaMinima(elegibles, involucradas, planes, ultimo.coord, p);
  const quedan = new Set(cobertura_minima.map((c) => c.unidad));

  // 4. Intercepción (#21): las del incidente cuentan como disponibles para este plan.
  const libres = elegibles.filter((u) => !quedan.has(u.id)).map((u) => ({ ...u, estado: "disponible" as const }));
  const inter = rutas.length
    ? await intercepcion(rutas, libres, {
        cliente,
        incidente_id: incidente.id,
        arma: incidente.arma,
        transcurrido_s: transcurrido,
        comuna_actual: comunaAuto,
        parametros: opciones.parametros,
        reglas: { margen_min_s: p.margen_min_s, prob_min_ruta: p.prob_min_tramo },
      })
    : null;
  if (inter) avisos.push(...inter.supuestos.avisos);
  if (incidente.arma !== false) notas.push("Arma posible: solo Carabineros intercepta; la seguridad municipal sigue y observa a distancia.");

  const semilla = `${incidente.id}|${incidente.version}|${ultimo.senal_id}`;
  const porUnidad = new Map(unidades.map((u) => [u.id, u]));
  const evidencia = vistos.map((v) => v.senal_id);
  const vence = new Date(ahoraMs + p.plazo_aprobacion_s * 1000).toISOString();
  const intercepciones: PuntoIntercepcion[] = [];
  const propuestas_base: PropuestaMotor[] = [];
  for (const x of inter?.propuestas ?? []) {
    const clave = `${semilla}|${x.unidad}|${x.rol}|${x.punto.id}`;
    const u = porUnidad.get(x.unidad);
    const ruta = rutas.find((r) => r.id === x.punto.ruta);
    if (x.rol !== "seguir") {
      intercepciones.push({
        id: `pi_${hashCorto(clave)}`,
        incidente_id: incidente.id,
        ruta: x.punto.ruta,
        lat: x.punto.lat,
        lon: x.punto.lon,
        eta_auto: x.eta_auto_s,
        unidad: x.unidad,
        eta_unidad: x.eta_unidad_s,
        margen: x.eta_auto_s - x.eta_unidad_s,
        simulada,
      });
    }
    propuestas_base.push({
      id: `pro_${hashCorto(clave)}`,
      incidente_id: incidente.id,
      central: x.central,
      unidad: x.unidad,
      rol: x.rol,
      destino: { lat: x.punto.lat, lon: x.punto.lon, nombre: x.punto.nombre },
      ruta: u ? [[u.lon, u.lat], [x.punto.lon, x.punto.lat]] : [[x.punto.lon, x.punto.lat], [x.punto.lon, x.punto.lat]],
      eta: x.eta_unidad_s,
      // Seguir no compite con el auto: el margen no aplica.
      margen: x.rol === "seguir" ? null : x.eta_auto_s - x.eta_unidad_s,
      motivo: x.motivo,
      evidencia: [...new Set([...(ruta?.senales ?? []), ...evidencia])],
      accion: x.rol === "interceptar" ? "ruta.cortar" : "unidad.despachar",
      autonomia: "aprobacion",
      estado: "pendiente",
      version_plan: incidente.version,
      creada_en: ahora,
      vence_en: vence,
      simulada: simulada || x.simulada,
    });
  }

  // Sin unidad que siga (nadie llega antes a un punto de la ruta): la municipal de la comuna del
  // auto que llega antes a su posición estimada sigue a distancia, sin competir con el auto.
  if (principal && comunaAuto && !propuestas_base.some((x) => x.rol === "seguir")) {
    const usadas = new Set(propuestas_base.map((x) => x.unidad));
    const candidatas = libres.filter(
      (u) => u.fuerza === "seguridad_municipal" && comunaDeUnidad(u) === comunaAuto && !usadas.has(u.id) && rolesPermitidos(u.fuerza, incidente.arma, p).includes("seguir"),
    );
    // La municipal trabaja solo en su comuna: si la posición estimada ya está en otra, va al
    // último punto conocido.
    const enComuna = comunaDe(posicion) === comunaAuto;
    const destino = enComuna ? posicion : ultimo.coord;
    const nombreDestino = enComuna ? "Posición estimada del auto" : "Último punto conocido del auto";
    if (candidatas.length) {
      const etas = await etasADestinos(cliente, candidatas, [destino], p);
      const mejor = candidatas
        .map((u) => ({ u, e: etas.porUnidad.get(u.id)?.[0]?.segundos ?? Infinity }))
        .sort((a, b) => a.e - b.e || (a.u.id < b.u.id ? -1 : 1))[0];
      if (Number.isFinite(mejor.e)) {
        const clave = `${semilla}|${mejor.u.id}|seguir|posicion`;
        propuestas_base.push({
          id: `pro_${hashCorto(clave)}`,
          incidente_id: incidente.id,
          central: mejor.u.central,
          unidad: mejor.u.id,
          rol: "seguir",
          destino: { lat: destino[1], lon: destino[0], nombre: nombreDestino },
          ruta: [[mejor.u.lon, mejor.u.lat], [destino[0], destino[1]]],
          eta: Math.round(mejor.e),
          margen: null,
          motivo: `${mejor.u.id} llega ${enComuna ? "a la posición estimada" : "al último punto conocido"} del auto en ${formatoTiempo(mejor.e)}. Sigue a distancia por ${principal.nombre} (${Math.round(principal.probabilidad * 100)} %), observa y reporta.${incidente.arma !== false ? " Arma posible: sin interceptar." : ""}`,
          evidencia: [...new Set([...principal.senales, ...evidencia])],
          accion: "unidad.despachar",
          autonomia: "aprobacion",
          estado: "pendiente",
          version_plan: incidente.version,
          creada_en: ahora,
          vence_en: vence,
          simulada: simulada || mejor.u.simulada,
        });
      }
    }
  }

  // Tramos sin cobertura: a la central de su comuna, con un punto sin unidad al inicio.
  const tramos_sin_cobertura: TramoSinCobertura[] = [];
  for (const t of inter?.tramos_sin_cobertura ?? []) {
    if (!t.comuna || !t.central || t.tramo.length < 2) continue;
    tramos_sin_cobertura.push({ incidente_id: incidente.id, ruta: t.ruta, comuna: t.comuna, central: t.central, tramo: t.tramo });
    intercepciones.push({
      id: `pi_${hashCorto(`${semilla}|sin-unidad|${t.ruta}|${t.desde_m}`)}`,
      incidente_id: incidente.id,
      ruta: t.ruta,
      lat: t.tramo[0][1],
      lon: t.tramo[0][0],
      eta_auto: t.eta_auto_desde_s,
      unidad: null,
      eta_unidad: null,
      margen: null,
      simulada,
    });
  }
  if (unidades.some((u) => comunaDeUnidad(u) === null && u.fuerza === "seguridad_municipal")) {
    notas.push("Hay unidades municipales sin comuna: no se asignan.");
  }

  const fuente_tiempos = rutas.length ? FUENTE_RUTAS : z.fuente;
  const plan: PlanTactico = {
    incidente_id: incidente.id,
    version: incidente.version,
    prediccion,
    zona,
    puntos: intercepciones,
    propuestas: propuestas_base.map((x) => x.id),
    cobertura_minima: cobertura_minima.map((c) => c.unidad),
    sin_cobertura: tramos_sin_cobertura,
    fuente_tiempos,
    calculado_en: ahora,
    simulada,
  };
  notas.push("Rutas por calle hasta las salidas (autopista o límite comunal): son probables, no una certeza.");

  return {
    prediccion,
    zona,
    intercepciones,
    propuestas_base,
    tramos_sin_cobertura,
    comunas_en_ruta,
    centrales_a_sumar,
    cobertura_minima,
    limite_cruzado,
    posicion_estimada: principal ? { lat: posicion[1], lon: posicion[0] } : null,
    plan,
    rutas: rutas.map(rutaJSON),
    cambios: act.historial,
    resumen_zona: z.resumen,
    fuente_tiempos,
    supuestos: supuestosDe(p, { cliente, vel, inter, avisos, hay_rutas: rutas.length > 0 }),
    origen_datos: origenDatos(incidente, unidades),
    notas,
  };
}
