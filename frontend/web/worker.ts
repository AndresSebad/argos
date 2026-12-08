// Punto de entrada en Cloudflare. Primero el inicio de sesión (src/argos/acceso.ts): sin una
// sesión de una cuenta habilitada no pasa nada más. Después /api/argos/* (argos-agents por
// service binding y la D1 de SoSafe, ver src/argos/servidor.ts), /mcp a la puerta interna de
// argos-mcp (el panel de fuentes) y lo demás a Next. Claude y ChatGPT no pasan por aquí: usan la
// URL de argos-mcp, con su propio login (OAuth).
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: lo genera `opennextjs-cloudflare build`
import nextHandler from "./.open-next/worker.js";
import { controlarAcceso, type EnvAcceso } from "./src/argos/acceso.ts";
import { CABECERA_CENTRAL, CABECERA_OPERADOR, CABECERA_ROL, manejarArgos, type EnvArgos } from "./src/argos/servidor.ts";
import type { Usuario } from "../../backend/shared/auth/usuarios.ts";

type Enlace = { fetch(request: Request): Promise<Response> };
type Env = EnvArgos & EnvAcceso & { MCP: Enlace; ASSETS: Enlace };

/** La petición con la identidad de la sesión. Lo que traiga el navegador en esas cabeceras se borra. */
function conIdentidad(request: Request, u: Usuario): Request {
  const h = new Headers(request.headers);
  for (const c of [CABECERA_OPERADOR, CABECERA_ROL, CABECERA_CENTRAL]) h.delete(c);
  h.set(CABECERA_OPERADOR, u.correo);
  h.set(CABECERA_ROL, u.rol);
  if (u.central) h.set(CABECERA_CENTRAL, u.central);
  return new Request(request, { headers: h });
}

/** El ícono se ve también antes de entrar (pestaña del login). */
const SIN_SESION = new Set(["/favicon.ico", "/icon.svg"]);

const worker = {
  async fetch(request: Request, env: Env, ctx: unknown) {
    if (SIN_SESION.has(new URL(request.url).pathname)) return env.ASSETS.fetch(request);
    const acceso = await controlarAcceso(request, env);
    if (acceso.respuesta) return acceso.respuesta;
    const conCuenta = conIdentidad(request, acceso.usuario);
    const argos = await manejarArgos(conCuenta, env);
    if (argos) return argos;
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp" || pathname.startsWith("/mcp/")) return env.MCP.fetch(conCuenta);
    // Archivos estáticos (solo con sesión, por run_worker_first). Lo que no sea archivo, a Next.
    if (request.method === "GET" || request.method === "HEAD") {
      const archivo = await env.ASSETS.fetch(new Request(request));
      if (archivo.status !== 404) return archivo;
    }
    return nextHandler.fetch(conCuenta, env, ctx);
  },
};

export default worker;
