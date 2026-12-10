// Entrada HTTP de la puerta de voz (D29, #38). Puro: valida el cuerpo y arma el 400 legible.
// La ruta POST /voz/crimen (src/rutas.ts) llama a MundoAgent.recibirCrimen con lo validado.
//
// Autenticación: argos-agents no tiene URL pública (workers_dev: false); solo lo alcanza argos-mcp
// por service binding. argos-mcp no manda un secreto (backend/mcp/src/voz.ts: solo
// content-type), así que no se pide uno aquí.

import { crimenLlamadaSchema, erroresLegibles, type CrimenLlamada } from "./crimen";

export type EntradaCrimen =
  | { ok: true; crimen: CrimenLlamada }
  | { ok: false; estado: 400; cuerpo: { error: string; detalle: string[] } };

export function validarCrimen(cuerpo: unknown): EntradaCrimen {
  if (cuerpo === null || typeof cuerpo !== "object") {
    return { ok: false, estado: 400, cuerpo: { error: "El cuerpo debe ser un CrimenLlamada en JSON.", detalle: [] } };
  }
  const r = crimenLlamadaSchema.safeParse(cuerpo);
  if (!r.success) {
    return { ok: false, estado: 400, cuerpo: { error: "CrimenLlamada no válido.", detalle: erroresLegibles(r.error) } };
  }
  return { ok: true, crimen: r.data as CrimenLlamada };
}
