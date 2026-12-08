// Inicio de sesión con Google (OpenID Connect, código con PKCE). Lo usan argos-web y argos-mcp.
// Solo se pide el correo y el nombre: Argos no guarda nada más de la cuenta de Google.

export const GOOGLE_AUTORIZAR = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
export const GOOGLE_PERFIL = "https://openidconnect.googleapis.com/v1/userinfo";

/** Ruta de vuelta de Google, la misma en la web y en el MCP. Va registrada en el cliente de Google. */
export const RUTA_VUELTA = "/auth/callback";

export interface ClienteGoogle {
  clientId: string;
  clientSecret: string;
}

/** El cliente de Google del entorno, o null si faltan los secretos. */
export function clienteGoogle(env: { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }): ClienteGoogle | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** Texto al azar para `state` y el verificador de PKCE. */
export function azar(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function desafioPkce(verificador: string): Promise<string> {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificador)));
}

export async function urlGoogle(o: { cliente: ClienteGoogle; vuelta: string; state: string; verificador: string }): Promise<string> {
  const u = new URL(GOOGLE_AUTORIZAR);
  u.search = new URLSearchParams({
    client_id: o.cliente.clientId,
    redirect_uri: o.vuelta,
    response_type: "code",
    scope: "openid email profile",
    state: o.state,
    code_challenge: await desafioPkce(o.verificador),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return u.toString();
}

export interface PersonaGoogle {
  correo: string;
  nombre: string | null;
}

/** Canjea el código de Google por el correo (verificado) y el nombre. Lanza con un mensaje legible. */
export async function personaDeGoogle(
  o: { cliente: ClienteGoogle; vuelta: string; codigo: string; verificador: string },
  f: typeof fetch = fetch,
): Promise<PersonaGoogle> {
  const token = await f(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: o.cliente.clientId,
      client_secret: o.cliente.clientSecret,
      redirect_uri: o.vuelta,
      grant_type: "authorization_code",
      code: o.codigo,
      code_verifier: o.verificador,
    }),
  });
  if (!token.ok) throw new Error(`Google rechazó el código (HTTP ${token.status}).`);
  const { access_token } = (await token.json()) as { access_token?: string };
  if (!access_token) throw new Error("Google no devolvió un token.");
  const perfil = await f(GOOGLE_PERFIL, { headers: { authorization: `Bearer ${access_token}` } });
  if (!perfil.ok) throw new Error(`No se pudo leer la cuenta de Google (HTTP ${perfil.status}).`);
  const p = (await perfil.json()) as { email?: string; email_verified?: boolean; name?: string };
  if (!p.email || p.email_verified !== true) throw new Error("La cuenta de Google no tiene un correo verificado.");
  return { correo: p.email.trim().toLowerCase(), nombre: p.name?.trim() || null };
}
