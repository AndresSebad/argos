// Servidor MCP sin estado: cada petición crea su McpServer (no hace falta Durable Object).
//
// Desde internet, /mcp pide un token OAuth (el que piden Claude y ChatGPT al conectar). Argos es
// el servidor de autorización: al conectar, la persona ve /authorize, entra con Google y su cuenta
// tiene que estar habilitada en la tabla usuarios (la habilita un admin en argos-web /admin).
// Los tokens y registros de clientes viven en el KV `OAUTH_KV` (@cloudflare/workers-oauth-provider).
//
// McpInterno es la puerta interna, sin OAuth: solo se alcanza por service binding (argos-web la
// usa tras validar su propia sesión). No tiene URL pública.
import { OAuthProvider, authorizationErrorRedirect, type AuthRequest, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { WorkerEntrypoint } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { azar, clienteGoogle, personaDeGoogle, RUTA_VUELTA, urlGoogle } from "../../shared/auth/google";
import { paginaConectar, paginaError, paginaPendiente, respuestaHtml } from "../../shared/auth/paginas";
import { correosAdmin, leerUsuario, registrarIngreso } from "../../shared/auth/usuarios";
import { FAVICON_ICO, ICONO_PNG_192, ICONO_PNG_512, ICONO_SVG } from "./icono";
import { crearServidor, type Env as EnvServidor } from "./server";

export interface Env extends EnvServidor {
  /** Tokens, códigos y clientes OAuth. Lo crea `wrangler deploy` (binding sin id). */
  OAUTH_KV: KVNamespace;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Correos que siempre entran como admin habilitado. */
  ADMIN_CORREOS?: string;
  /** "1" con wrangler dev en localhost: /mcp sin OAuth (bun run smoke y bun run host). */
  MCP_SIN_LOGIN?: string;
}

type EnvConHelpers = Env & { OAUTH_PROVIDER: OAuthHelpers };

/** Lo que queda cifrado en cada token y llega al handler como ctx.props. */
interface Props {
  correo: string;
}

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
<body><h1>Argos</h1><p>Servidor MCP en <code>/mcp</code>. Pide iniciar sesión.</p></body></html>`;

/** El MCP en sí. El handler se arma por petición para cerrar sobre `env` (D1). */
function servirMcp(request: Request, env: EnvServidor, ctx: ExecutionContext): Promise<Response> {
  const handler = createMcpHandler(() => crearServidor(env, new URL(request.url).origin), { route: "/mcp" });
  return handler(request, env, ctx);
}

const sinAcceso = (mensaje: string) => Response.json({ error: mensaje }, { status: 403, headers: { "cache-control": "no-store" } });

/** /mcp con token: la cuenta del token tiene que seguir habilitada (deshabilitarla corta el acceso). */
const apiHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props?: Props }): Promise<Response> {
    const correo = ctx.props?.correo;
    const usuario = correo ? await leerUsuario(env.DB, correo) : null;
    if (!usuario?.habilitado) return sinAcceso("Tu cuenta de Argos no está habilitada. Pide a un admin que la habilite.");
    return servirMcp(request, env, ctx);
  },
};

/** Todo lo que no es /mcp ni los endpoints de OAuth: íconos, portada, /authorize y la vuelta de Google. */
const defaultHandler = {
  async fetch(request: Request, env: EnvConHelpers, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const icono = servirIcono(url.pathname);
    if (icono) return icono;
    if (url.pathname === "/") return new Response(PORTADA, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/health") return Response.json({ ok: true, servidor: "argos" });
    if (url.pathname === "/authorize") return autorizar(request, env);
    if (url.pathname === RUTA_VUELTA) return volverDeGoogle(request, env);
    return new Response("No encontrado.", { status: 404 });
  },
};

/** GET: página para conectar el cliente. POST: Cancelar o Entrar con Google. */
async function autorizar(request: Request, env: EnvConHelpers): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const google = clienteGoogle(env);
  if (!google) return respuestaHtml(paginaError({ mensaje: "El inicio de sesión no está configurado (faltan los secretos de Google)." }), 503);
  try {
    if (request.method === "GET") {
      const pedido = await oauth.parseAuthRequest(request);
      const d = await oauth.describeConsent(pedido);
      const consent = await oauth.beginConsent(pedido);
      return respuestaHtml(
        paginaConectar({ cliente: d.clientName, dominio: d.clientDomain, destino: d.redirectHost, local: d.redirectIsLoopback, handle: consent.handle }),
        200,
        consent.headers,
      );
    }
    if (request.method !== "POST") return new Response("Método no permitido.", { status: 405 });
    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "si") {
      const negado = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: negado.headers });
    }
    const aprobado = await oauth.approveConsent(request, handle);
    const verificador = azar();
    const { state, headers } = await oauth.beginUpstream(aprobado.request, { data: { verificador }, headers: aprobado.headers });
    headers.set("location", await urlGoogle({ cliente: google, vuelta: new URL(RUTA_VUELTA, request.url).toString(), state, verificador }));
    return new Response(null, { status: 302, headers });
  } catch (e) {
    console.error("authorize:", e instanceof Error ? e.message : e);
    return respuestaHtml(paginaError({ mensaje: "La conexión venció o no es válida. Vuelve a conectar Argos desde Claude o ChatGPT." }), 400);
  }
}

/** Vuelta de Google: cuenta habilitada → completa la autorización; si no, página de pendiente. */
async function volverDeGoogle(request: Request, env: EnvConHelpers): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const google = clienteGoogle(env);
  if (!google) return respuestaHtml(paginaError({ mensaje: "El inicio de sesión no está configurado." }), 503);
  const url = new URL(request.url);
  let original: AuthRequest;
  let datos: { verificador: string };
  let headers: Headers;
  try {
    const r = await oauth.finishUpstream<{ verificador: string }>(request);
    original = r.request;
    datos = r.data;
    headers = r.headers;
  } catch {
    return respuestaHtml(paginaError({ mensaje: "La conexión venció. Vuelve a conectar Argos desde Claude o ChatGPT." }), 400);
  }
  const codigo = url.searchParams.get("code");
  if (url.searchParams.get("error") || !codigo) {
    headers.set("location", authorizationErrorRedirect(original, "access_denied"));
    return new Response(null, { status: 302, headers });
  }
  try {
    const persona = await personaDeGoogle({ cliente: google, vuelta: new URL(RUTA_VUELTA, request.url).toString(), codigo, verificador: datos.verificador });
    const usuario = await registrarIngreso(env.DB, persona, correosAdmin(env.ADMIN_CORREOS));
    if (!usuario.habilitado) return respuestaHtml(paginaPendiente({ correo: usuario.correo, salir: "/" }), 403, headers);
    const { redirectTo } = await oauth.completeAuthorization({
      request: original,
      userId: usuario.correo,
      metadata: {},
      scope: original.scope,
      props: { correo: usuario.correo } satisfies Props,
    });
    headers.set("location", redirectTo);
    return new Response(null, { status: 302, headers });
  } catch (e) {
    console.error("callback:", e instanceof Error ? e.message : e);
    return respuestaHtml(paginaError({ mensaje: "No se pudo completar el ingreso con Google." }), 502);
  }
}

/** El proveedor OAuth, con las URLs de este origen (sirve igual en workers.dev y en local). */
const proveedores = new Map<string, OAuthProvider<Env>>();
function proveedor(origen: string): OAuthProvider<Env> {
  let p = proveedores.get(origen);
  if (!p) {
    p = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler: apiHandler as never,
      defaultHandler: defaultHandler as never,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/oauth/token",
      // Claude registra su cliente (DCR); ChatGPT publica el suyo como documento (CIMD).
      clientRegistrationEndpoint: "/oauth/register",
      clientIdMetadataDocumentEnabled: true,
      scopesSupported: ["argos"],
      resourceMetadata: { resource: `${origen}/mcp`, authorization_servers: [origen] },
      refreshTokenTTL: 30 * 24 * 60 * 60,
    });
    proveedores.set(origen, p);
  }
  return p;
}

const esLocal = (url: URL) => ["localhost", "127.0.0.1"].includes(url.hostname);

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (env.MCP_SIN_LOGIN === "1" && esLocal(url) && url.pathname.startsWith("/mcp")) return servirMcp(request, env, ctx);
    return proveedor(url.origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

/** Puerta interna (sin OAuth): solo por service binding. argos-web ya validó la sesión. */
export class McpInterno extends WorkerEntrypoint<Env> {
  fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp" && !url.pathname.startsWith("/mcp/")) return Promise.resolve(new Response("No encontrado.", { status: 404 }));
    return servirMcp(request, this.env, this.ctx);
  }
}
