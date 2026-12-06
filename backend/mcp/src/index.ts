// Servidor MCP sin estado: cada petición crea su McpServer (no hace falta Durable Object).
import { createMcpHandler } from "agents/mcp/server";
import { crearServidor, type Env } from "./server";

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp/health") {
      return Promise.resolve(Response.json({ ok: true, servidor: "leystop" }));
    }
    // El handler se arma por petición para cerrar sobre `env` (D1). Sin notificaciones
    // ni suscripciones, no hay estado que compartir entre peticiones.
    const handler = createMcpHandler(() => crearServidor(env), { route: "/mcp" });
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
