// planTactico: el plan táctico completo de un incidente. Determinista (código, no LLM): con la
// misma entrada, la misma salida y los mismos IDs. Puro y síncrono: los tiempos por calle llegan
// ya medidos (grafo y ETAs de tiempos.ts). planTacticoConRutas hace todo con un cliente de rutas.

import {
  aPuntoIntercepcion,
  asignar,
  comunaDeUnidad,
  coberturaMinima,
  motivoAsignacion,
  tramosSinCobertura,
  unidadesElegibles,
  type CoberturaUnidad,
} from "./asignacion";
import { avistamientos, msDe, normalizarEntrada, rumboHuida, rumboMovimiento, velocidadEstimada } from "./avistamientos";
import { comunaDe } from "./comunas";
import { redondearCoord } from "./geo";
import { comunasEnRuta, detectarCruce, type ComunaEnRuta } from "./limites";
import { conParametros, PARAMETROS, type CambiosParametros, type Parametros } from "./parametros";
import { aContrato, avanceEnRuta, predecirRutas } from "./probables";
import { construirGrafo, type Grafo } from "./red";
import type { ClienteRutas } from "./rutas/cliente";
import { cargarGrafo, etasUnidades, grafoEmpaquetado, medirRedConFixtures, RED, type EtasUnidades } from "./tiempos";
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
  Supuestos,
  TramoSinCobertura,
  UnidadMotor,
  ZonaBusqueda,
} from "./tipos";
import { zonaBusqueda, posicionEstimada } from "./zona";

export interface OpcionesPlan {
  /** Grafo de tiempos (cargarGrafo(cliente)). Por defecto, el de las fixtures empaquetadas. */
  grafo?: Grafo;
  /** ETAs de las unidades por la matriz de rutas (etasUnidades). Sin ellas, por la red troncal. */
  etas?: EtasUnidades | null;
  /** Respaldo que decidió Jev: ID de ruta ("ruta-<nodo>") → IDs de señales que la respaldan. */
  respaldo?: Record<string, string[]>;
  /** Velocidad del auto, km/h. Por defecto, la estimada con los avistamientos o la supuesta. */
  velocidad_kmh?: number;
  /** Cambios a los parámetros por defecto (D19, D26, umbrales). Salen en `supuestos`. */
  parametros?: CambiosParametros;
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

function supuestosDe(p: Parametros, grafo: Grafo, etas: EtasUnidades | null | undefined, vel: { kmh: number; estimada: boolean }): Supuestos {
  const etas_total = etas?.total ?? 0;
  const avisos = [...grafo.avisos, ...(etas?.errores ?? [])];
  if (!etas) avisos.push("ETA de las unidades por la red troncal (acceso a la red en línea recta × tortuosidad).");
  avisos.push(
    `Pesos D26 declarados; el puntaje de rutas de hoy usa dirección ${p.peso_direccion}, vías rápidas ${p.peso_vias_rapidas} y respaldo ${p.peso_respaldo}.`,
  );
  return {
    fuente_rutas: grafo.proveedor === "linea_recta" ? "Línea recta (último recurso, sin rutas por calle)" : grafo.fuente_tiempos,
    proveedor_rutas: grafo.proveedor,
    tramos_con_rutas: grafo.conteo.con_ruta,
    tramos_total: grafo.conteo.total,
    tramos_linea_recta: grafo.conteo.linea_recta,
    etas_con_matriz: etas?.con_matriz ?? 0,
    etas_total,
    velocidad_auto_kmh: vel.kmh,
    velocidad_estimada: vel.estimada,
    factor_unidad_emergencia: grafo.parametros.factor_unidad_emergencia,
    tramos_acotados: grafo.conteo.acotados,
    pesos: { ...p.pesos },
    sigma_m: p.sigma_m,
    radio_candidatas_m: p.radio_candidatas_m,
    sumar_central: { ...p.sumar_central },
    avisos,
  };
}

function origenDe(incidente: IncidenteMotor | null, unidades: UnidadMotor[], grafo: Grafo): OrigenDatos {
  return {
    calles: grafo.proveedor === "linea_recta" ? "simulado" : "real",
    limites_comunales: "real",
    unidades: unidades.some((u) => u.simulada) ? "simulado" : "real",
    avistamientos: incidente?.simulada ? "simulado" : "real",
  };
}

function vacio(
  incidente: IncidenteMotor | null,
  unidades: UnidadMotor[],
  ahora: string,
  grafo: Grafo,
  p: Parametros,
  etas: EtasUnidades | null | undefined,
  nota: string,
): ResultadoPlanTactico {
  const id = incidente?.id ?? "";
  const simulada = incidente?.simulada ?? false;
  const prediccion: Prediccion = { incidente_id: id, rutas: [], area_alcanzable: null, calculada_en: ahora, simulada };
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
      fuente_tiempos: grafo.fuente_tiempos,
      calculado_en: ahora,
      simulada,
    },
    fuente_tiempos: grafo.fuente_tiempos,
    supuestos: supuestosDe(p, grafo, etas, { kmh: p.velocidad_auto_kmh, estimada: false }),
    origen_datos: origenDe(incidente, unidades, grafo),
    notas: [nota],
  };
}

/** Grafo por defecto para unos parámetros: el empaquetado, o rearmado si cambian los del grafo. */
function grafoPara(p: Parametros): Grafo {
  const g = grafoEmpaquetado();
  const mismos = (["factor_unidad_emergencia", "tortuosidad", "max_tortuosidad", "velocidad_acceso_kmh", "max_acceso_m"] as const).every(
    (k) => g.parametros[k] === p[k],
  );
  return mismos && g.parametros.velocidad_via_kmh === p.velocidad_via_kmh ? g : construirGrafo(RED, medirRedConFixtures(), p);
}

/**
 * Plan táctico de un incidente.
 * @param entrada El incidente o, mejor, el expediente (trae las señales con su lugar y hora).
 * @param unidades Las unidades con su GPS (de todas las centrales).
 * @param planTurno El plan de patrullaje del turno (uno o varios, por comuna), si hay.
 * @param ahora Hora ISO del cálculo. En replay, la hora del evento.
 */
export function planTactico(
  entrada: EntradaMotor,
  unidades: UnidadMotor[],
  planTurno: PlanTurnoMotor | PlanTurnoMotor[] | null | undefined,
  ahora: string,
  opciones: OpcionesPlan = {},
): ResultadoPlanTactico {
  const p = opciones.parametros ? conParametros(opciones.parametros) : PARAMETROS;
  const grafo = opciones.grafo ?? grafoPara(p);
  const etas = opciones.etas ?? null;
  const datos = normalizarEntrada(entrada);
  if (!datos) return vacio(null, unidades, ahora, grafo, p, etas, "El expediente no tiene incidente.");
  const { incidente } = datos;
  const vistos = avistamientos(datos);
  const ultimo = vistos[vistos.length - 1];
  if (!ultimo) {
    return vacio(incidente, unidades, ahora, grafo, p, etas, "Sin último punto conocido (ninguna señal trae lugar): no hay rutas ni zona.");
  }

  const notas: string[] = [];
  const huida = rumboHuida(incidente, vistos);
  if (huida.rumbo === null) notas.push("Dirección de huida desconocida: las rutas reparten la probabilidad.");
  const vel = opciones.velocidad_kmh !== undefined ? { kmh: opciones.velocidad_kmh, estimada: false } : velocidadEstimada(vistos, p);
  notas.push(
    vel.estimada
      ? `Velocidad del auto estimada con los dos últimos avistamientos: ${vel.kmh} km/h.`
      : `Velocidad del auto supuesta: ${vel.kmh} km/h.`,
  );
  const ahoraMs = msDe(ahora) ?? msDe(ultimo.hora) ?? 0;
  const transcurrido = Math.max(0, (ahoraMs - (msDe(ultimo.hora) ?? ahoraMs)) / 1000);
  const simulada = incidente.simulada;

  // Rutas probables.
  const { rutas, arbol, peso } = predecirRutas({
    grafo,
    ultimo,
    rumbo_huida: huida.rumbo,
    rumbo_movimiento: rumboMovimiento(vistos),
    senal_direccion: huida.senal_id,
    velocidad_kmh: vel.kmh,
    respaldo: opciones.respaldo,
    parametros: p,
  });
  if (!rutas.length) notas.push("No hay rutas en la red troncal desde el último punto.");

  // Zona de búsqueda y área alcanzable.
  const { zona, area_alcanzable } = zonaBusqueda({
    grafo,
    arbol,
    peso,
    incidente_id: incidente.id,
    ultimo,
    velocidad_kmh: vel.kmh,
    transcurrido_s: transcurrido,
    simulada,
    parametros: p,
  });
  const prediccion: Prediccion = {
    incidente_id: incidente.id,
    rutas: rutas.map(aContrato),
    area_alcanzable,
    calculada_en: ahora,
    simulada,
  };

  // Dónde está el auto y qué comunas toca.
  const principal = rutas[0] ?? null;
  const posicion = principal ? redondearCoord(posicionEstimada(principal.camino.geometria, avanceEnRuta(principal, transcurrido))) : ultimo.coord;
  // La comuna del último avistamiento es más estable que la de la posición estimada (la vía
  // puede ser el límite comunal).
  const comunaAuto = comunaDe(ultimo.coord) ?? comunaDe(posicion) ?? incidente.comuna_actual;
  const comunas_en_ruta = comunasEnRuta(rutas, ultimo, transcurrido, p);
  const limite_cruzado = detectarCruce(vistos, incidente.comuna_actual);
  const centrales_a_sumar: CentralASumar[] = comunas_en_ruta.filter((c) => c.sumar).map((c) => ({ central: c.central, motivo: c.motivo }));
  if (incidente.arma === true && p.sumar_central.carabineros_si_arma) {
    centrales_a_sumar.push({ central: "carabineros", motivo: "Hay un arma: se suma Carabineros (regla D19)." });
  }

  // Cobertura mínima en las comunas involucradas.
  const elegibles = unidadesElegibles(unidades, incidente);
  const involucradas = [...new Set([comunaAuto, ...comunas_en_ruta.filter((c) => c.sumar).map((c) => c.comuna)].filter((c): c is string => !!c))];
  const planes = planTurno ? (Array.isArray(planTurno) ? planTurno : [planTurno]) : [];
  if (!planes.length) notas.push("Sin plan de turno: la cobertura mínima deja una unidad por comuna involucrada.");
  const cobertura_minima = coberturaMinima(elegibles, involucradas, planes, ultimo.coord, p);
  const quedan = new Set(cobertura_minima.map((c) => c.unidad));

  // Intercepción y asignación.
  const { asignaciones, mejores_sin_unidad } = asignar({
    grafo,
    rutas,
    transcurrido_s: transcurrido,
    unidades: elegibles.filter((u) => !quedan.has(u.id)),
    arma: incidente.arma,
    comuna_actual: comunaAuto,
    etas,
    parametros: p,
  });
  if (incidente.arma) notas.push("Hay un arma: solo Carabineros intercepta; la seguridad municipal sigue y observa a distancia.");

  const semilla = `${incidente.id}|${incidente.version}|${ultimo.senal_id}`;
  const intercepciones: PuntoIntercepcion[] = [];
  const propuestas_base: PropuestaMotor[] = [];
  const vence = new Date(ahoraMs + p.plazo_aprobacion_s * 1000).toISOString();
  for (const a of asignaciones) {
    const clave = `${semilla}|${a.unidad.id}|${a.rol}|${a.nodo}`;
    if (a.rol !== "seguir") {
      intercepciones.push(
        aPuntoIntercepcion(`pi_${hashCorto(clave)}`, incidente.id, a, { id: a.unidad.id, eta: a.eta_unidad, margen: a.margen }, simulada),
      );
    }
    propuestas_base.push({
      id: `pro_${hashCorto(clave)}`,
      incidente_id: incidente.id,
      central: a.unidad.central,
      unidad: a.unidad.id,
      rol: a.rol,
      destino: { lat: a.coord[1], lon: a.coord[0], nombre: a.nombre },
      ruta: a.recorrido,
      eta: Math.round(a.eta_unidad),
      // Seguir no compite con el auto: el margen no aplica.
      margen: a.rol === "seguir" ? null : Math.round(a.margen),
      motivo: motivoAsignacion(a, incidente.arma),
      evidencia: [...new Set([...a.ruta.senales, ...vistos.map((v) => v.senal_id)])],
      accion: a.rol === "interceptar" ? "ruta.cortar" : "unidad.despachar",
      autonomia: "aprobacion",
      estado: "pendiente",
      version_plan: incidente.version,
      creada_en: ahora,
      vence_en: vence,
      simulada: simulada || a.unidad.simulada,
    });
  }
  for (const c of mejores_sin_unidad) {
    const nodo = grafo.nodos.get(c.nodo)!;
    intercepciones.push(
      aPuntoIntercepcion(`pi_${hashCorto(`${semilla}|sin-unidad|${c.ruta.id}|${c.nodo}`)}`, incidente.id, { ruta: c.ruta, coord: nodo.coord, eta_auto: c.eta_auto }, null, simulada),
    );
  }

  const tramos_sin_cobertura = tramosSinCobertura(incidente.id, rutas, asignaciones, transcurrido, p);
  if (unidades.some((u) => comunaDeUnidad(u) === null && u.fuerza === "seguridad_municipal")) {
    notas.push("Hay unidades municipales sin comuna: no se asignan.");
  }

  const plan: PlanTactico = {
    incidente_id: incidente.id,
    version: incidente.version,
    prediccion,
    zona,
    puntos: intercepciones,
    propuestas: propuestas_base.map((p) => p.id),
    cobertura_minima: cobertura_minima.map((c) => c.unidad),
    sin_cobertura: tramos_sin_cobertura,
    fuente_tiempos: grafo.fuente_tiempos,
    calculado_en: ahora,
    simulada,
  };
  notas.push("Rutas sobre la red troncal (vías principales); las calles locales solo entran en la zona de búsqueda.");
  if (grafo.conteo.linea_recta > 0) notas.push(`${grafo.conteo.linea_recta} tramos van en línea recta por falta de ruta (último recurso).`);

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
    fuente_tiempos: grafo.fuente_tiempos,
    supuestos: supuestosDe(p, grafo, etas, vel),
    origen_datos: origenDe(incidente, unidades, grafo),
    notas,
  };
}

/**
 * planTactico con un cliente de rutas: mide la red (cargarGrafo) y las ETAs de las unidades
 * (etasUnidades) y arma el plan. Con RUTAS_PROVEEDOR=fixtures no usa la red.
 */
export async function planTacticoConRutas(
  entrada: EntradaMotor,
  unidades: UnidadMotor[],
  planTurno: PlanTurnoMotor | PlanTurnoMotor[] | null | undefined,
  ahora: string,
  opciones: Omit<OpcionesPlan, "grafo" | "etas"> & { cliente: ClienteRutas },
): Promise<ResultadoPlanTactico> {
  const p = opciones.parametros ? conParametros(opciones.parametros) : PARAMETROS;
  const grafo = await cargarGrafo(opciones.cliente, { parametros: p });
  const etas = unidades.length ? await etasUnidades(opciones.cliente, unidades, grafo) : null;
  return planTactico(entrada, unidades, planTurno, ahora, { ...opciones, grafo, etas });
}
