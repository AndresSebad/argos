// Punto de entrada en Cloudflare: /api/* va al Worker de la API, /mcp al servidor MCP
// (hack-mcp) y el resto a Next.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: lo genera `opennextjs-cloudflare build`
import nextHandler from "./.open-next/worker.js";

interface Env {
  API: { fetch(request: Request): Promise<Response> };
  MCP: { fetch(request: Request): Promise<Response> };
}

const worker = {
  fetch(request: Request, env: Env, ctx: unknown) {
    const { pathname } = new URL(request.url);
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
