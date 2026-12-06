// Puntos de intercepción, asignación de unidades, cobertura mínima y tramos sin cobertura.
// Reglas (doc 12, "Plan táctico"):
// - Carabineros intercepta y cierra rutas. No tiene límite comunal.
// - Seguridad municipal sigue a distancia, observa y reporta, solo en su comuna. Si hay un arma,
//   no interviene.
// - Cada unidad se asigna una vez, a la ruta y punto con mejor margen.
// - Las unidades de la cobertura mínima se quedan (respeta el PlanTurno).

import { comunaDe, comunaDeCentral, idCentralMunicipal, nombreComuna, tramosPorComuna } from "./comunas";
import { distanciaM, recortar, largoM, redondearCoord } from "./geo";
import { PARAMETROS, type Parametros } from "./parametros";
import { avanceEnRuta, type RutaPredicha } from "./probables";
import { camino, dijkstra, fuentesDesde, type ArbolCaminos, type Grafo, type Peso } from "./red";
import type { EtasUnidades } from "./tiempos";
import type {
  CentralId,
  CodigoComuna,
  Coordenada,
  IncidenteMotor as Incidente,
  PlanTurnoMotor as PlanTurno,
  PuntoIntercepcion,
  RolUnidad,
  TipoFuerza,
  TramoSinCobertura,
  UnidadMotor as Unidad,
} from "./tipos";

/** Una unidad que se queda cubriendo su comuna. */
export interface CoberturaUnidad {
  unidad: string;
  central: CentralId;
  comuna: CodigoComuna | null;
  motivo: string;
}

/** Una unidad asignada a un punto. Base de una Propuesta. */
export interface Asignacion {
  unidad: Unidad;
  rol: RolUnidad;
  ruta: RutaPredicha;
  nodo: string;
  nombre: string;
  coord: Coordenada;
  /** Segundos del auto al punto, desde ahora. */
  eta_auto: number;
  eta_unidad: number;
  margen: number;
  /** Camino de la unidad al punto. */
  recorrido: Coordenada[];
  comuna: CodigoComuna | null;
}

const fmt = (s: number) => {
  const a = Math.round(Math.abs(s));
  const m = Math.floor(a / 60);
  const r = a % 60;
  return `${s < 0 ? "-" : ""}${m ? `${m} min ` : ""}${r} s`.trim();
};
export const formatoTiempo = fmt;

export function comunaDeUnidad(u: Unidad): CodigoComuna | null {
  return u.comuna ?? comunaDeCentral(u.central) ?? comunaDe([u.lon, u.lat]);
}

export function nombreFuerza(f: TipoFuerza): string {
  return f === "carabineros" ? "Carabineros" : f === "pdi" ? "PDI" : "Seguridad municipal";
}

/** Unidades que pueden tomar un rol: disponibles, o ya asignadas a este incidente. */
export function unidadesElegibles(unidades: Unidad[], incidente: Incidente): Unidad[] {
  const delIncidente = new Set(incidente.centrales.flatMap((c) => c.unidades));
  return unidades
    .filter((u) => u.estado === "disponible" || (delIncidente.has(u.id) && u.estado !== "fuera_de_servicio"))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

// ─── Cobertura mínima ────────────────────────────────────────────────────────

/**
 * Unidades municipales que se quedan en cada comuna involucrada.
 * - Con PlanTurno de la comuna: una por sector con daño esperado, empezando por el de más daño.
 * - Sin PlanTurno: p.cobertura_sin_plan, la más lejana al incidente.
 * Siempre queda al menos una unidad libre para seguir u observar.
 */
export function coberturaMinima(
  elegibles: Unidad[],
  comunas: CodigoComuna[],
  planes: PlanTurno[],
  punto: Coordenada,
  p: Parametros = PARAMETROS,
): CoberturaUnidad[] {
  const salida: CoberturaUnidad[] = [];
  for (const comuna of comunas) {
    const propias = elegibles.filter((u) => u.fuerza === "seguridad_municipal" && comunaDeUnidad(u) === comuna);
    const cupo = Math.max(0, propias.length - 1);
    if (cupo === 0) continue;
    const plan = planes.find((p) => p.comuna === comuna);
    const elegidas: CoberturaUnidad[] = [];
    if (plan) {
      const sectores = [...plan.sectores]
        .filter((s) => (s.dano_esperado ?? 0) > 0)
        .sort((a, b) => (b.dano_esperado ?? 0) - (a.dano_esperado ?? 0) || (a.sector < b.sector ? -1 : 1));
      for (const s of sectores) {
        if (elegidas.length >= cupo) break;
        const u = s.unidades.map((id) => propias.find((p) => p.id === id)).find((p) => p && !elegidas.some((e) => e.unidad === p.id));
        if (u)
          elegidas.push({
            unidad: u.id,
            central: u.central,
            comuna,
            motivo: `Se queda en el sector ${s.sector} (daño esperado ${s.dano_esperado}, ${plan.fuente}).`,
          });
      }
    } else {
      const lejanas = [...propias].sort((a, b) => distanciaM([b.lon, b.lat], punto) - distanciaM([a.lon, a.lat], punto) || (a.id < b.id ? -1 : 1));
      for (const u of lejanas.slice(0, Math.min(cupo, p.cobertura_sin_plan))) {
        elegidas.push({
          unidad: u.id,
          central: u.central,
          comuna,
          motivo: `Se queda cubriendo ${nombreComuna(comuna)} para no dejar la comuna vacía (sin plan de turno: la más lejana al hecho).`,
        });
      }
    }
    salida.push(...elegidas);
  }
  return salida;
}

// ─── Intercepción y asignación ───────────────────────────────────────────────

export interface EntradaAsignacion {
  grafo: Grafo;
  rutas: RutaPredicha[];
  transcurrido_s: number;
  unidades: Unidad[];
  arma: boolean | null;
  /** Comuna donde está el auto ahora (para la unidad que sigue). */
  comuna_actual: CodigoComuna | null;
  /** ETAs de la matriz de rutas. Una unidad sin ETA usa el grafo. */
  etas?: EtasUnidades | null;
  parametros?: Parametros;
}

interface Candidato {
  ruta: RutaPredicha;
  nodo: string;
  eta_auto: number;
  comuna: CodigoComuna | null;
}

/** Puntos de cada ruta que el auto todavía no pasa, dentro del horizonte de intercepción. */
function candidatos(e: EntradaAsignacion): Candidato[] {
  const salida: Candidato[] = [];
  for (const r of e.rutas) {
    for (const nodo of r.camino.nodos) {
      const t = r.tiempos.get(nodo);
      if (t === undefined) continue;
      const eta = t - e.transcurrido_s;
      if (eta <= 0 || eta > (e.parametros ?? PARAMETROS).horizonte_intercepcion_s) continue;
      salida.push({ ruta: r, nodo, eta_auto: eta, comuna: e.grafo.nodos.get(nodo)!.comuna });
    }
  }
  return salida;
}

export function asignar(e: EntradaAsignacion): { asignaciones: Asignacion[]; mejores_sin_unidad: Candidato[] } {
  const p = e.parametros ?? PARAMETROS;
  const pesoUnidad: Peso = (a) => a.t_unidad_s;
  const arboles = new Map<string, ArbolCaminos>();
  const arbolDe = (u: Unidad) => {
    let a = arboles.get(u.id);
    if (!a) {
      a = dijkstra(e.grafo, fuentesDesde(e.grafo, [u.lon, u.lat], pesoUnidad), pesoUnidad, p.horizonte_intercepcion_s * 2);
      arboles.set(u.id, a);
    }
    return a;
  };
  const cands = candidatos(e);
  const usadas = new Set<string>();
  const asignaciones: Asignacion[] = [];

  const evaluar = (u: Unidad, c: Candidato, rol: RolUnidad): Asignacion | null => {
    const arbol = arbolDe(u);
    // ETA de la matriz de rutas si la hay; si no, por la red troncal.
    const t = e.etas?.porUnidad.get(u.id)?.get(c.nodo) ?? arbol.tiempo.get(c.nodo);
    if (t === undefined) return null;
    const cam = camino(arbol, c.nodo);
    const nodo = e.grafo.nodos.get(c.nodo)!;
    return {
      unidad: u,
      rol,
      ruta: c.ruta,
      nodo: c.nodo,
      nombre: nodo.nombre,
      coord: nodo.coord,
      eta_auto: c.eta_auto,
      eta_unidad: t,
      margen: c.eta_auto - t,
      recorrido: cam?.geometria ?? [[u.lon, u.lat], nodo.coord],
      comuna: c.comuna,
    };
  };

  const mejor = (lista: Asignacion[]) =>
    lista.sort(
      (a, b) =>
        b.margen - a.margen ||
        a.eta_unidad - b.eta_unidad ||
        (a.unidad.id < b.unidad.id ? -1 : a.unidad.id > b.unidad.id ? 1 : a.nodo < b.nodo ? -1 : 1),
    )[0] ?? null;

  const puede = (u: Unidad, rol: RolUnidad) => p.roles_por_fuerza[u.fuerza]?.includes(rol) ?? false;
  const rutasOrden = [...e.rutas].sort((a, b) => b.probabilidad - a.probabilidad || (a.id < b.id ? -1 : 1));

  // 1. Carabineros intercepta: una unidad por ruta, la de mejor margen, en cualquier comuna.
  for (const r of rutasOrden) {
    const opciones: Asignacion[] = [];
    for (const u of e.unidades) {
      if (usadas.has(u.id) || !puede(u, "interceptar")) continue;
      for (const c of cands) {
        if (c.ruta.id !== r.id) continue;
        const a = evaluar(u, c, "interceptar");
        if (a && a.margen >= p.margen_min_s) opciones.push(a);
      }
    }
    const a = mejor(opciones);
    if (a) {
      usadas.add(a.unidad.id);
      asignaciones.push(a);
    }
  }

  // 2. La seguridad municipal sigue al auto a distancia por la ruta más probable: la unidad que
  //    llega antes a un punto de la ruta dentro de su propia comuna (primero la comuna donde
  //    está el auto).
  const principal = rutasOrden[0];
  if (principal) {
    const opciones: Asignacion[] = [];
    const delante = cands.filter((c) => c.ruta.id === principal.id && c.comuna);
    const comunasDelante = [...new Set(delante.map((c) => c.comuna))];
    const orden = (c: CodigoComuna | null) => (c === e.comuna_actual ? 0 : 1 + comunasDelante.indexOf(c));
    for (const u of e.unidades) {
      if (usadas.has(u.id) || !puede(u, "seguir")) continue;
      for (const c of delante) {
        if (comunaDeUnidad(u) !== c.comuna) continue;
        const a = evaluar(u, c, "seguir");
        if (a) opciones.push(a);
      }
    }
    // Para seguir importa llegar pronto al paso del auto, no adelantarse.
    const a = opciones.sort(
      (x, y) =>
        orden(x.comuna) - orden(y.comuna) ||
        x.eta_unidad - y.eta_unidad ||
        (x.unidad.id < y.unidad.id ? -1 : x.unidad.id > y.unidad.id ? 1 : x.nodo < y.nodo ? -1 : 1),
    )[0];
    if (a) {
      usadas.add(a.unidad.id);
      asignaciones.push(a);
    }
  }

  // 3. La seguridad municipal de cada comuna de la ruta observa y reporta desde un punto propio.
  for (const r of rutasOrden) {
    if (r.probabilidad < p.prob_min_tramo) continue;
    const comunas = [...new Set(cands.filter((c) => c.ruta.id === r.id && c.comuna).map((c) => c.comuna!))];
    for (const comuna of comunas) {
      if (asignaciones.some((a) => a.ruta.id === r.id && a.comuna === comuna)) continue;
      const opciones: Asignacion[] = [];
      for (const u of e.unidades) {
        if (usadas.has(u.id) || !puede(u, "observar") || comunaDeUnidad(u) !== comuna) continue;
        for (const c of cands) {
          if (c.ruta.id !== r.id || c.comuna !== comuna) continue;
          const a = evaluar(u, c, "observar");
          if (a && a.margen >= p.margen_min_s) opciones.push(a);
        }
      }
      const a = mejor(opciones);
      if (a) {
        usadas.add(a.unidad.id);
        asignaciones.push(a);
      }
    }
  }

  // Rutas sin ninguna unidad: el primer punto donde convendría estar (sin unidad).
  const mejores_sin_unidad: Candidato[] = [];
  for (const r of rutasOrden) {
    if (asignaciones.some((a) => a.ruta.id === r.id)) continue;
    const c = cands.filter((x) => x.ruta.id === r.id).sort((a, b) => b.eta_auto - a.eta_auto)[0];
    if (c) mejores_sin_unidad.push(c);
  }
  return { asignaciones, mejores_sin_unidad };
}

/** Texto del "por qué" de una asignación: señales, tiempos y reglas. */
export function motivoAsignacion(a: Asignacion, arma: boolean | null): string {
  const u = a.unidad;
  const ruta = `ruta hacia ${a.ruta.nombre_destino} (${Math.round(a.ruta.probabilidad * 100)} %)`;
  const tiempos = `${u.id} llega a ${a.nombre} en ${fmt(a.eta_unidad)}; el auto, en ${fmt(a.eta_auto)} (margen ${fmt(a.margen)}).`;
  switch (a.rol) {
    case "interceptar":
      return `${tiempos} Intercepta en la ${ruta}. Carabineros intercepta y cierra rutas, sin límite comunal.`;
    case "seguir":
      return `${u.id} llega a ${a.nombre} en ${fmt(a.eta_unidad)}. Sigue a distancia por la ${ruta}, observa y reporta.${
        arma ? " Hay un arma: la seguridad municipal no interviene." : ""
      }`;
    case "observar":
      return `${tiempos} Observa y reporta el paso del auto en ${nombreComuna(a.comuna)} (${ruta}).${
        arma ? " Hay un arma: no interviene." : ""
      }`;
    default:
      return tiempos;
  }
}

export function aPuntoIntercepcion(
  id: string,
  incidente_id: string,
  a: { ruta: RutaPredicha; coord: Coordenada; eta_auto: number },
  unidad: { id: string; eta: number; margen: number } | null,
  simulada: boolean,
): PuntoIntercepcion {
  return {
    id,
    incidente_id,
    ruta: a.ruta.id,
    lat: a.coord[1],
    lon: a.coord[0],
    eta_auto: Math.round(a.eta_auto),
    unidad: unidad?.id ?? null,
    eta_unidad: unidad ? Math.round(unidad.eta) : null,
    margen: unidad ? Math.round(unidad.margen) : null,
    simulada,
  };
}

// ─── Tramos sin cobertura ────────────────────────────────────────────────────

/**
 * Tramos de cada ruta (delante del auto) en una comuna donde ninguna unidad tiene un punto.
 * Se proponen a la central municipal de esa comuna.
 */
export function tramosSinCobertura(
  incidente_id: string,
  rutas: RutaPredicha[],
  asignaciones: Asignacion[],
  transcurrido_s: number,
  p: Parametros = PARAMETROS,
): TramoSinCobertura[] {
  const salida: TramoSinCobertura[] = [];
  for (const r of rutas) {
    if (r.probabilidad < p.prob_min_tramo) continue;
    const avance = avanceEnRuta(r, transcurrido_s);
    const largo = largoM(r.camino.geometria);
    if (avance >= largo) continue;
    const delante = recortar(r.camino.geometria, avance, largo);
    for (const t of tramosPorComuna(delante)) {
      if (!t.comuna || t.linea.length < 2 || t.hasta_m - t.desde_m < 50) continue;
      const cubierto = asignaciones.some((a) => a.ruta.id === r.id && a.comuna === t.comuna);
      if (cubierto || salida.some((x) => x.ruta === r.id && x.comuna === t.comuna)) continue;
      salida.push({
        incidente_id,
        ruta: r.id,
        comuna: t.comuna,
        central: idCentralMunicipal(t.comuna),
        tramo: t.linea.map(redondearCoord),
      });
    }
  }
  return salida;
}
