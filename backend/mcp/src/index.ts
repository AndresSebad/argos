// Servidor MCP sin estado: cada petición crea su McpServer (no hace falta Durable Object).
import { createMcpHandler } from "agents/mcp/server";
import { crearServidor, type Env } from "./server";
import { manejarVoz } from "./voz";
import { esRutaTwilio, manejarTwilio, type TwilioEnv } from "./voz-twilio";
import { esRutaDios, manejarDios } from "./dios";
// Página del modo dios (#39). La genera `bun run build:ui`. No es un recurso ui:// del MCP.
import diosHtml from "../dist-ui/dios.html";

export default {
  fetch(request: Request, env: Env & TwilioEnv, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp/health") {
      return Promise.resolve(Response.json({ ok: true, servidor: "leystop" }));
    }
    // Modo dios (#39): la ruta real del criminal, solo para el equipo durante el ensayo. Página
    // aparte, fuera del MCP: no es tool ni recurso, así que nunca llega al chat ni al operador.
    if (esRutaDios(pathname)) return manejarDios(request, env, diosHtml);
    // Puerta de voz con Twilio (D29): "A call comes in" del número y los pasos de la conversación.
    // Funciona en cuentas trial (<Gather input="speech">). Va antes del enrutador de ElevenLabs.
    if (esRutaTwilio(pathname)) return manejarTwilio(request, env);
    // Puerta de voz (D29): webhooks del agente de ElevenLabs. La única forma de meter un crimen.
    // Va después de las rutas de Twilio.
    if (pathname.startsWith("/voz/")) return manejarVoz(request, env);
    // El handler se arma por petición para cerrar sobre `env` (D1). Sin notificaciones
    // ni suscripciones, no hay estado que compartir entre peticiones.
    // La URL que Twilio usa al contestar una llamada saliente: la de este worker.
    const handler = createMcpHandler(() => crearServidor(env, new URL(request.url).origin), { route: "/mcp" });
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env & TwilioEnv>;
