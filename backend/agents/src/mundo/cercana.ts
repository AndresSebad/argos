// Patrulla más cercana a un crimen (D29, D16; #38). El sistema propone y ejecuta tras la
// ventana de veto (D32): el operador frena o cambia.
//
// Con las posiciones actuales de los móviles (CentralAgent.unidades(), mundo vivo de #37) y la
// matriz de tiempos del cliente de rutas (D20: Mapbox o fixtures), elige el móvil disponible
// con menor ETA al lugar del crimen y arma UNA Propuesta normal para la central dueña. Al
// confirmarla (o tras la ventana de veto), CentralAgent.decidirPropuesta despacha el móvil
// con su misión (asignarMision).
//
// Si el playbook ya propone ese móvil en el incidente, no se duplica: se devuelve la suya.
// Puro salvo el cliente de rutas, que se inyecta.

import { CONFIG } from "../config";
import type { Propuesta, Punto, RolUnidad, TipoAccion, Unidad } from "../contrato";
import { idDeterminista } from "../ids";
import { cercanasADestinos, conParametros, distanciaM, FUENTE_RUTAS, REGLAS_INTERCEPCION, rolesPermitidos, type ClienteRutas, type Parametros } from "../tactico";
import { parametrosDeConfig, parametrosMotor } from "../tactico";

/** Marca de las propuestas de este módulo (va al inicio del motivo). */
export const MARCA_CERCANA = "Patrulla más cercana";

export interface EtaUnidad {
  unidad: Unidad;
  eta_s: number;
  /** "matriz": tiempos por calle del cliente de rutas. "estimada": distancia recta × factor. */
  fuente: "matriz" | "estimada";
}

/**
 * ETA de cada unidad al punto, con la misma cuenta que «Cambiar» (alternativas.ts, etasADestinos
 * del motor): matriz × factor de unidad en emergencia; sin matriz (o sin fixture), línea recta ×
 * tortuosidad a la velocidad de respaldo. Así la tarjeta, el motivo y «Cambiar» dan la misma
 * llegada para la misma unidad y el mismo punto. Una sola matriz para todas las unidades.
 */
export async function etasAlPunto(
  cliente: ClienteRutas,
  unidades: readonly Unidad[],
  destino: Punto,
  p: Parametros = parametrosMotor(),
): Promise<EtaUnidad[]> {
  if (!unidades.length) return [];
  const d: number[] = [destino.lon, destino.lat];
  // Con una flota grande, solo las más cercanas en línea recta piden tiempo por calle (las
  // mismas reglas que etasADestinos); las demás quedan estimadas, siempre más lentas.
  const conCalle = cercanasADestinos(unidades, [d], REGLAS_INTERCEPCION.max_unidades_matriz!, REGLAS_INTERCEPCION.max_unidades_matriz!);
  const pedidas = unidades.filter((u) => conCalle.has(u.id));
  const segundos = new Map<string, number | null>();
  try {
    const r = await cliente.matriz(pedidas.map((u) => [u.lon, u.lat]), [d]);
    if (r.ok) pedidas.forEach((u, i) => segundos.set(u.id, r.segundos[i]?.[0] ?? null));
  } catch {
    segundos.clear();
  }
  return unidades.map((u) => {
    const s = segundos.get(u.id);
    if (s !== null && s !== undefined && s >= 0) return { unidad: u, eta_s: Math.round(s * p.factor_unidad_emergencia), fuente: "matriz" as const };
    const m = distanciaM([u.lon, u.lat], d) * p.tortuosidad;
    return { unidad: u, eta_s: Math.round(m / (REGLAS_INTERCEPCION.velocidad_unidad_respaldo_kmh / 3.6)), fuente: "estimada" as const };
  });
}

/** Rol y acción según la fuerza y el arma: interceptar (cortar) si se puede; si no, seguir o el primero permitido. */
export function rolPara(u: Pick<Unidad, "fuerza">, arma: boolean | null): { rol: RolUnidad; accion: TipoAccion } | null {
  const roles = rolesPermitidos(u.fuerza, arma, conParametros(parametrosDeConfig()));
  if (!roles.length) return null;
  const rol: RolUnidad = roles.includes("interceptar") ? "interceptar" : roles.includes("seguir") ? "seguir" : roles[0];
  return { rol, accion: rol === "interceptar" ? "ruta.cortar" : "unidad.despachar" };
}

export interface EntradaCercana {
  incidente: { id: string; version: number; arma: boolean | null; simulada: boolean };
  /** Lugar del crimen. */
  destino: Punto & { nombre: string | null };
  unidades: readonly Unidad[];
  /** Propuestas que ya tiene el incidente (del playbook o de antes). */
  propuestas: readonly Propuesta[];
  evidencia: string[];
  ahora: string;
  cliente: ClienteRutas;
  plazo_s?: number;
}

export type ResultadoCercana =
  | { accion: "proponer"; propuesta: Propuesta; eta: EtaUnidad }
  /** El playbook (o una propuesta anterior) ya pide ese móvil: no se duplica. */
  | { accion: "ya_propuesta"; propuesta_id: string; eta: EtaUnidad }
  | { accion: "sin_unidad"; texto: string };

/** Veces que se vuelve a proponer si un plan nuevo venció la anterior. */
const MAX_INTENTOS = 3;

const VIGENTE = new Set<Propuesta["estado"]>(["pendiente", "confirmada"]);
/** Lo que decidió el operador sobre una nuestra: cambiarla o frenarla (D32). No se vuelve a proponer. */
const DECIDIDA_POR_OPERADOR = new Set<Propuesta["estado"]>(["cambiada", "frenada"]);

/**
 * La propuesta para el móvil disponible con menor ETA al crimen. Una sola por incidente: si ya
 * hay una propuesta vigente (pendiente o confirmada) sobre ese móvil, o una nuestra que el
 * operador cambió o frenó, no se propone otra (frenar no puede volver como la misma propuesta
 * que se ejecuta sola 15 s después).
 */
export async function proponerMasCercana(e: EntradaCercana): Promise<ResultadoCercana> {
  const candidatas = e.unidades.filter((u) => u.estado === "disponible" && rolPara(u, e.incidente.arma));
  const etas = (await etasAlPunto(e.cliente, candidatas, e.destino)).sort(
    (a, b) => a.eta_s - b.eta_s || (a.unidad.id < b.unidad.id ? -1 : 1),
  );
  const mejor = etas[0];
  if (!mejor) return { accion: "sin_unidad", texto: "No hay móviles disponibles con un rol permitido para este crimen." };

  const previa = e.propuestas.find(
    (p) =>
      (p.unidad === mejor.unidad.id && VIGENTE.has(p.estado)) ||
      (p.motivo.startsWith(MARCA_CERCANA) && (VIGENTE.has(p.estado) || DECIDIDA_POR_OPERADOR.has(p.estado))),
  );
  if (previa) return { accion: "ya_propuesta", propuesta_id: previa.id, eta: mejor };

  const intento = e.propuestas.filter((p) => p.motivo.startsWith(MARCA_CERCANA)).length;
  if (intento >= MAX_INTENTOS) return { accion: "sin_unidad", texto: `Ya se propuso la patrulla más cercana ${intento} veces.` };
  const { rol, accion } = rolPara(mejor.unidad, e.incidente.arma)!;
  const plazo_s = e.plazo_s ?? CONFIG.autonomia.veto_s;
  const minutos = Math.max(1, Math.round(mejor.eta_s / 60));
  const fuente = mejor.fuente === "matriz" ? FUENTE_RUTAS : "estimación por distancia (sin matriz)";
  return {
    accion: "proponer",
    eta: mejor,
    propuesta: {
      id: await idDeterminista("pro", `${e.incidente.id}:cercana:${mejor.unidad.id}:${intento}`),
      incidente_id: e.incidente.id,
      central: mejor.unidad.central,
      unidad: mejor.unidad.id,
      rol,
      destino: e.destino,
      ruta: [],
      eta: mejor.eta_s,
      margen: null,
      motivo:
        `${MARCA_CERCANA}: ${mejor.unidad.id} llega en ~${minutos} min al lugar del crimen (ETA: ${fuente}). ` +
        `Simulado.${plazo_s > 0 ? ` Se ejecuta en ${plazo_s} s, salvo que el operador frene o cambie.` : ""}`,
      evidencia: e.evidencia,
      accion,
      autonomia: "veto",
      estado: "pendiente",
      version_plan: e.incidente.version,
      creada_en: e.ahora,
      vence_en: new Date(Date.parse(e.ahora) + plazo_s * 1000).toISOString(),
      simulada: e.incidente.simulada,
    },
  };
}

/** Plazo de la ventana de veto en segundos (CONFIG.autonomia.veto_s). */
export function plazoAprobacionS(): number {
  return CONFIG.autonomia.veto_s;
}
