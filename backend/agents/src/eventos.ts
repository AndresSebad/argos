// Construcción de Eventos del contrato. Puro: sin bindings, se prueba en Node.

import type { Actor, CentralId, Evento, NivelAutonomia, PayloadsEvento, RolActor, TipoEvento } from "./contrato";
import { nuevoId } from "./ids";

/** Actor de un agente del sistema. */
export function actorAgente(rol: RolActor, autonomia: NivelAutonomia = "solo", central: CentralId | null = null): Actor {
  return { tipo: "agente", rol, central, autonomia };
}

/** Actor de una persona: el operador de una central. */
export function actorHumano(central: CentralId, rol: RolActor = "operador"): Actor {
  return { tipo: "humano", rol, central, autonomia: "humano" };
}

/** Actores fijos de uso común. */
export const ACTORES = {
  orquestador: actorAgente("orquestador"),
  ingesta: actorAgente("ingesta"),
  supervisor: actorAgente("supervisor"),
  tactico: actorAgente("tactico"),
  playbook: actorAgente("playbook"),
  replay: actorAgente("replay"),
} as const satisfies Record<string, Actor>;

export interface DatosEvento<T extends TipoEvento> {
  tipo: T;
  payload: PayloadsEvento[T];
  actor: Actor;
  incidente_id?: string | null;
  /** Hora del hecho. Por defecto, ahora. En replay, la hora simulada. */
  t?: string;
  /** Por defecto, un ID nuevo. En replay conviene uno determinista. */
  id?: string;
}

/** Arma un Evento con su número de orden. */
export function crearEvento<T extends TipoEvento>(datos: DatosEvento<T>, seq: number): Evento<T> {
  return {
    id: datos.id ?? nuevoId("evt"),
    seq,
    t: datos.t ?? new Date().toISOString(),
    tipo: datos.tipo,
    incidente_id: datos.incidente_id ?? null,
    actor: datos.actor,
    payload: datos.payload,
  };
}

/** Contador de `seq`. El dueño de la bitácora lo inicia con el último seq guardado. */
export class Secuencia {
  constructor(private actual = 0) {}

  /** Último seq entregado (0 si no hay eventos). */
  get ultimo(): number {
    return this.actual;
  }

  siguiente(): number {
    this.actual += 1;
    return this.actual;
  }
}

/** Eventos con seq mayor que `seq` (para una central que se reconecta). */
export function eventosDesde<E extends Evento>(eventos: readonly E[], seq: number): E[] {
  return eventos.filter((e) => e.seq > seq);
}

/** Eventos con hora menor o igual a `t` (para rebobinar un caso). */
export function eventosHasta<E extends Evento>(eventos: readonly E[], t: string): E[] {
  const limite = Date.parse(t);
  return eventos.filter((e) => Date.parse(e.t) <= limite);
}

/** DatosEvento de cualquier tipo, discriminado por `tipo` (para métodos RPC sin genéricos). */
export type DatosEventoCualquiera = { [K in TipoEvento]: DatosEvento<K> }[TipoEvento];
