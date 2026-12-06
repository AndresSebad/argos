// Servidor MCP sin estado: cada petición crea su McpServer (no hace falta Durable Object).
import { createMcpHandler } from "agents/mcp/server";
import { crearServidor, type Env } from "./server";
import { manejarVoz, type VozEnv } from "./voz";

export default {
  fetch(request: Request, env: Env & VozEnv, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp/health") {
      return Promise.resolve(Response.json({ ok: true, servidor: "leystop" }));
    }
    // Webhook de Twilio Voice ("A call comes in"). Reemplaza al TwiML Bin, que no existe en
    // cuentas trial. Por ahora solo saluda; la conversación con el agente viene después.
    if (pathname === "/voz/entrante") {
      const twiml =
        '<?xml version="1.0" encoding="UTF-8"?><Response>' +
        '<Say language="es-MX">Hola, central de seguridad. Esta es una prueba.</Say>' +
        "</Response>";
      return Promise.resolve(new Response(twiml, { headers: { "Content-Type": "text/xml" } }));
    }
    // Puerta de voz (D29): webhooks del agente de ElevenLabs. La única forma de meter un crimen.
    // Va después de /voz/entrante, que atiende Twilio.
    if (pathname.startsWith("/voz/")) return manejarVoz(request, env);
    // El handler se arma por petición para cerrar sobre `env` (D1). Sin notificaciones
    // ni suscripciones, no hay estado que compartir entre peticiones.
    const handler = createMcpHandler(() => crearServidor(env), { route: "/mcp" });
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env & VozEnv>;
