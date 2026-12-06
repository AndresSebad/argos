// Servidor MCP sin estado: cada petición crea su McpServer (no hace falta Durable Object).
import { createMcpHandler } from "agents/mcp/server";
import { FAVICON_ICO, ICONO_PNG_192, ICONO_PNG_512, ICONO_SVG } from "./icono";
import { crearServidor, type Env } from "./server";

/** Ícono oficial de Argos: lo leen Claude y ChatGPT (favicon del dominio y serverInfo.icons). */
const ICONOS: Record<string, { cuerpo: string; tipo: string; base64?: true }> = {
  "/icon.svg": { cuerpo: ICONO_SVG, tipo: "image/svg+xml" },
  "/favicon.svg": { cuerpo: ICONO_SVG, tipo: "image/svg+xml" },
  "/icon-192.png": { cuerpo: ICONO_PNG_192, tipo: "image/png", base64: true },
  "/icon-512.png": { cuerpo: ICONO_PNG_512, tipo: "image/png", base64: true },
  "/apple-touch-icon.png": { cuerpo: ICONO_PNG_192, tipo: "image/png", base64: true },
  "/favicon.ico": { cuerpo: FAVICON_ICO, tipo: "image/x-icon", base64: true },
};

function servirIcono(ruta: string): Response | null {
  const icono = ICONOS[ruta];
  if (!icono) return null;
  const cuerpo = icono.base64 ? Uint8Array.from(atob(icono.cuerpo), (c) => c.charCodeAt(0)) : icono.cuerpo;
  return new Response(cuerpo, { headers: { "content-type": icono.tipo, "cache-control": "public, max-age=86400" } });
}

/** Portada mínima: los que buscan el favicon leyendo el HTML de la raíz lo encuentran aquí. */
const PORTADA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Argos</title>
<link rel="icon" href="/favicon.ico" sizes="32x32 48x48"><link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png"></head>
<body><h1>Argos</h1><p>Servidor MCP en <code>/mcp</code>.</p></body></html>`;
import { manejarVoz } from "./voz";
import { esRutaTwilio, manejarTwilio, type TwilioEnv } from "./voz-twilio";
import { esRutaDios, manejarDios } from "./dios";
// Página del modo dios (#39). La genera `bun run build:ui`. No es un recurso ui:// del MCP.
import diosHtml from "../dist-ui/dios.html";

export default {
  fetch(request: Request, env: Env & TwilioEnv, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp/health") {
      return Promise.resolve(Response.json({ ok: true, servidor: "argos" }));
    }
    // Modo dios (#39): la ruta real del criminal, solo para el equipo durante el ensayo. Página
    // aparte, fuera del MCP: no es tool ni recurso, así que nunca llega al chat ni al operador.
    if (esRutaDios(pathname)) return manejarDios(request, env, diosHtml);
    const icono = servirIcono(pathname);
    if (icono) return Promise.resolve(icono);
    if (pathname === "/") {
      return Promise.resolve(new Response(PORTADA, { headers: { "content-type": "text/html; charset=utf-8" } }));
    }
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
