// Atajos para obtener el stub de cada agente por su nombre. Úsalos en vez de armar los nombres
// a mano: así la convención de nombres vive en un solo lugar (src/ids.ts).
// Cada atajo espera a que el agente termine de arrancar (getAgentByName).

import { getAgentByName } from "agents";
import type { CentralAgent } from "./agentes/central";
import type { EspecialistaAgent } from "./agentes/especialista";
import type { IncidenteAgent } from "./agentes/incidente";
import type { MundoAgent } from "./agentes/mundo";
import type { OrquestadorAgent } from "./agentes/orquestador";
import type { ReplayRunner } from "./agentes/replay";
import type { VigiaAgent } from "./agentes/vigia";
import { NOMBRE_ORQUESTADOR } from "./config";
import type { CentralId, CodigoComuna } from "./contrato";
import type { Env } from "./env";
import { NOMBRE_REPLAY, nombreEspecialista, nombreVigia } from "./ids";

type EnvAgentes = Pick<
  Env,
  "OrquestadorAgent" | "VigiaAgent" | "IncidenteAgent" | "EspecialistaAgent" | "CentralAgent" | "ReplayRunner"
>;

/** El OrquestadorAgent único ("santiago"). */
export function orquestador(env: EnvAgentes): Promise<DurableObjectStub<OrquestadorAgent>> {
  return getAgentByName(env.OrquestadorAgent, NOMBRE_ORQUESTADOR);
}

/** El VigiaAgent de una comuna. */
export function vigia(env: EnvAgentes, comuna: CodigoComuna): Promise<DurableObjectStub<VigiaAgent>> {
  return getAgentByName(env.VigiaAgent, nombreVigia(comuna));
}

/** El IncidenteAgent de un incidente. */
export function incidente(env: EnvAgentes, id: string): Promise<DurableObjectStub<IncidenteAgent>> {
  return getAgentByName(env.IncidenteAgent, id);
}

/** El EspecialistaAgent de un rol en un incidente. */
export function especialista(env: EnvAgentes, incidenteId: string, rol: string): Promise<DurableObjectStub<EspecialistaAgent>> {
  return getAgentByName(env.EspecialistaAgent, nombreEspecialista(incidenteId, rol));
}

/** El CentralAgent de una central. */
export function central(env: EnvAgentes, id: CentralId): Promise<DurableObjectStub<CentralAgent>> {
  return getAgentByName(env.CentralAgent, id);
}

/** El ReplayRunner único ("demo"). */
export function replay(env: EnvAgentes): Promise<DurableObjectStub<ReplayRunner>> {
  return getAgentByName(env.ReplayRunner, NOMBRE_REPLAY);
}

/** El MundoAgent único ("santiago"): el crimen y la verdad del criminal (D28). */
export function mundo(env: Pick<Env, "MundoAgent">): Promise<DurableObjectStub<MundoAgent>> {
  return getAgentByName(env.MundoAgent, NOMBRE_ORQUESTADOR);
}
