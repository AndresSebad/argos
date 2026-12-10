// argos-voz: la puerta de voz de Argos (D29). Recibe las llamadas al número de Twilio, entiende lo
// que dice la persona, registra el crimen en la D1 `argos` (tabla crimenes_llamada) y lo pasa al
// mundo vivo (argos-agents). argos-mcp solo lee esa tabla.
//
//   HTTP (público, firmado por Twilio):  POST /voz/entrante y /voz/twilio/*  (ver twilio.ts)
//   HTTP (público, con VOZ_SECRETO):     POST /voz/agente/crimen  tool del agente de ElevenLabs (ver agente.ts)
//                                        GET  /health
//   RPC (solo por service binding):      llamar(numero)   la tool llamar_denunciante de argos-mcp
//
// Los métodos RPC no se pueden llamar por HTTP: nadie de afuera puede hacer que Twilio llame.

import { WorkerEntrypoint } from "cloudflare:workers";
import { RUTA_AGENTE, manejarAgente, type AgenteEnv } from "./agente";
import { ErrorLlamada, esRutaTwilio, llamarDenunciante, manejarTwilio, type LlamadaSaliente } from "./twilio";

export type ResultadoLlamar = { ok: true; llamada: LlamadaSaliente } | { ok: false; error: string };

export default class ArgosVoz extends WorkerEntrypoint<AgenteEnv> {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return Response.json({ ok: true, servicio: "argos-voz" });
    if (esRutaTwilio(pathname)) return manejarTwilio(request, this.env);
    if (pathname === RUTA_AGENTE) return manejarAgente(request, this.env);
    return new Response("No encontrado", { status: 404 });
  }

  /**
   * Hace que Twilio llame a un número de la lista blanca (VOZ_NUMEROS). Los errores esperables
   * (falta configuración, número fuera de la lista, Twilio rechaza) vuelven como valor: una
   * excepción por RPC pierde su clase y el MCP no sabría que puede mostrarla.
   */
  async llamar(numero: string): Promise<ResultadoLlamar> {
    const url = this.env.VOZ_URL_PUBLICA;
    if (!url) return { ok: false, error: "Falta VOZ_URL_PUBLICA en argos-voz (la URL que alcanza Twilio)." };
    try {
      return { ok: true, llamada: await llamarDenunciante(this.env, url, numero) };
    } catch (error) {
      if (error instanceof ErrorLlamada) return { ok: false, error: error.message };
      throw error;
    }
  }
}
