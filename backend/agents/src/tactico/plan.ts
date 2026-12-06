// planTactico: el plan táctico completo de un incidente. Determinista (código, no LLM): con la
// misma entrada, la misma salida y los mismos IDs. Lo llama el PlaybookWorkflow con cada señal
// nueva; el playbook emite los eventos (prediccion.actualizada, zona.actualizada,
// plan_tactico.propuesto, propuesta.creada, tramo.sin_cobertura, limite.cruzado, central.sumada).

import { CONFIG } from "../config";
import type {
  Expediente,
  Incidente,
  PayloadsEvento,
  PlanTactico,
  PlanTurno,
  Prediccion,
  Propuesta,
  PuntoIntercepcion,
  TramoSinCobertura,
  Unidad,
  ZonaBusqueda,
} from "../contrato";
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
import type { Grafo } from "./red";
import { aContrato, avanceEnRuta, predecirRutas } from "./rutas";
import { grafoEmpaquetado } from "./tiempos";
import { posicionEstimada, zonaBusqueda } from "./zona";

export interface OpcionesPlan {
  /** Grafo de tiempos. Por defecto, la red y la matriz empaquetadas (usa cargarGrafo(env) en vivo). */
  grafo?: Grafo;
  /** Respaldo que decidió Jev: ID de ruta ("ruta-<nodo>") → IDs de señales que la respaldan. */
  respaldo?: Record<string, string[]>;
  /** Velocidad del auto, km/h. Por defecto, la estimada con los avistamientos o la de config. */
  velocidad_kmh?: number;
}

export interface ResultadoPlanTactico {
  prediccion: Prediccion;
  zona: ZonaBusqueda | null;
  intercepciones: PuntoIntercepcion[];
  /** Propuestas listas para IncidenteAgent.proponer(). Todas piden aprobación de su central. */
  propuestas_base: Propuesta[];
  tramos_sin_cobertura: TramoSinCobertura[];
  comunas_en_ruta: ComunaEnRuta[];
  cobertura_minima: CoberturaUnidad[];
  /** Payload de limite.cruzado si el último avistamiento está en otra comuna. */
  limite_cruzado: PayloadsEvento["limite.cruzado"] | null;
  /** Dónde estaría el auto ahora en la ruta más probable. */
  posicion_estimada: { lat: number; lon: number } | null;
  /** El objeto PlanTactico del contrato (payload de plan_tactico.propuesto). */
  plan: PlanTactico;
  /** De dónde salen los tiempos (POR DEFINIR D20). Para citar. */
  fuente_tiempos: string;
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

function vacio(incidente: Incidente | null, ahora: string, grafo: Grafo, nota: string): ResultadoPlanTactico {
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
    notas: [nota],
  };
}

/**
 * Plan táctico de un incidente.
 * @param entrada El Incidente o, mejor, el Expediente (trae las señales con su lugar y hora).
 * @param unidades Las unidades con su GPS (de todas las centrales).
 * @param planTurno El plan de patrullaje del turno (uno o varios, por comuna), si hay.
 * @param ahora Hora ISO del cálculo. En replay, la hora simulada.
 */
export function planTactico(
  entrada: Incidente | Expediente,
  unidades: Unidad[],
  planTurno: PlanTurno | PlanTurno[] | null | undefined,
  ahora: string,
  opciones: OpcionesPlan = {},
): ResultadoPlanTactico {
  const grafo = opciones.grafo ?? grafoEmpaquetado();
  const datos = normalizarEntrada(entrada);
  if (!datos) return vacio(null, ahora, grafo, "El expediente no tiene incidente.");
  const { incidente } = datos;
  const vistos = avistamientos(datos);
  const ultimo = vistos[vistos.length - 1];
  if (!ultimo) {
    return vacio(incidente, ahora, grafo, "Sin último punto conocido (ninguna señal trae lugar): no hay rutas ni zona.");
  }

  const notas: string[] = [];
  const huida = rumboHuida(incidente, vistos);
  if (huida.rumbo === null) notas.push("Dirección de huida desconocida: las rutas reparten la probabilidad.");
  const vel = opciones.velocidad_kmh !== undefined ? { kmh: opciones.velocidad_kmh, estimada: false } : velocidadEstimada(vistos);
  notas.push(
    vel.estimada
      ? `Velocidad del auto estimada con los dos últimos avistamientos: ${vel.kmh} km/h.`
      : `Velocidad del auto supuesta: ${vel.kmh} km/h (provisional, ligada a D20).`,
  );
  const ahoraMs = msDe(ahora) ?? Date.now();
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
  const comunas_en_ruta = comunasEnRuta(rutas, ultimo, transcurrido);
  const limite_cruzado = detectarCruce(vistos, incidente.comuna_actual);

  // Cobertura mínima en las comunas involucradas.
  const elegibles = unidadesElegibles(unidades, incidente);
  const involucradas = [...new Set([comunaAuto, ...comunas_en_ruta.filter((c) => c.sumar).map((c) => c.comuna)].filter((c): c is string => !!c))];
  const planes = planTurno ? (Array.isArray(planTurno) ? planTurno : [planTurno]) : [];
  if (!planes.length) notas.push("Sin plan de turno: la cobertura mínima deja una unidad por comuna involucrada.");
  const cobertura_minima = coberturaMinima(elegibles, involucradas, planes, ultimo.coord);
  const quedan = new Set(cobertura_minima.map((c) => c.unidad));

  // Intercepción y asignación.
  const { asignaciones, mejores_sin_unidad } = asignar({
    grafo,
    rutas,
    transcurrido_s: transcurrido,
    unidades: elegibles.filter((u) => !quedan.has(u.id)),
    arma: incidente.arma,
    comuna_actual: comunaAuto,
  });
  if (incidente.arma) notas.push("Hay un arma: solo Carabineros intercepta; la seguridad municipal sigue y observa a distancia.");

  const semilla = `${incidente.id}|${incidente.version}|${ultimo.senal_id}`;
  const intercepciones: PuntoIntercepcion[] = [];
  const propuestas_base: Propuesta[] = [];
  const vence = new Date(ahoraMs + duracionMs(CONFIG.aprobacion.plazo)).toISOString();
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

  const tramos_sin_cobertura = tramosSinCobertura(incidente.id, rutas, asignaciones, transcurrido);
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

  return {
    prediccion,
    zona,
    intercepciones,
    propuestas_base,
    tramos_sin_cobertura,
    comunas_en_ruta,
    cobertura_minima,
    limite_cruzado,
    posicion_estimada: principal ? { lat: posicion[1], lon: posicion[0] } : null,
    plan,
    fuente_tiempos: grafo.fuente_tiempos,
    notas,
  };
}
