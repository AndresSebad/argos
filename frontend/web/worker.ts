// Punto de entrada en Cloudflare: /api/argos/* lo atiende hack-web (hack-agents por service
// binding y la D1 de SoSafe, ver src/argos/servidor.ts), el resto de /api/* va al Worker de la API,
// /mcp al servidor MCP (hack-mcp) y lo demás a Next.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: lo genera `opennextjs-cloudflare build`
import nextHandler from "./.open-next/worker.js";
import { manejarArgos, type EnvArgos } from "./src/argos/servidor.ts";

interface Env extends EnvArgos {
  API: { fetch(request: Request): Promise<Response> };
  MCP: { fetch(request: Request): Promise<Response> };
}

const worker = {
  async fetch(request: Request, env: Env, ctx: unknown) {
    const { pathname } = new URL(request.url);
    // Antes que /api: si no, hack-api se las tragaría.
    const argos = await manejarArgos(request, env);
    if (argos) return argos;
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return env.API.fetch(request);
    }
    if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
      return env.MCP.fetch(request);
    }
    return nextHandler.fetch(request, env, ctx);
  },
};

export default worker;
