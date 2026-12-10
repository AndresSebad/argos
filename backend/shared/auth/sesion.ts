// Sesión de la plataforma (argos-web): una cookie firmada con HMAC-SHA256 y SESION_CLAVE.
// Guarda solo el correo y el vencimiento; si la cuenta sigue habilitada se mira en D1 en cada
// petición, así deshabilitar a alguien corta su sesión al instante.

export const COOKIE_SESION = "__Host-argos-sesion";
/** Cookie de corta vida entre el botón "Entrar con Google" y la vuelta: state y verificador. */
export const COOKIE_LOGIN = "__Host-argos-login";
export const DURACION_SESION_S = 12 * 60 * 60;
export const DURACION_LOGIN_S = 10 * 60;

const codificar = (texto: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(texto)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const decodificar = (b64: string) => {
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

async function hmac(clave: string, texto: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(clave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texto));
  return btoa(String.fromCharCode(...new Uint8Array(firma)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Comparación en tiempo constante. */
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Firma un objeto con vencimiento: `<datos>.<firma>`. */
export async function firmar(datos: Record<string, unknown>, clave: string, duracion_s: number, ahora = Date.now()): Promise<string> {
  const cuerpo = codificar(JSON.stringify({ ...datos, exp: Math.floor(ahora / 1000) + duracion_s }));
  return `${cuerpo}.${await hmac(clave, cuerpo)}`;
}

/** Lee un valor firmado. Null si la firma no calza, está vencido o no se puede leer. */
export async function verificar<T extends Record<string, unknown>>(valor: string | null, clave: string, ahora = Date.now()): Promise<T | null> {
  if (!valor || !clave) return null;
  const [cuerpo, firma] = valor.split(".");
  if (!cuerpo || !firma || !iguales(firma, await hmac(clave, cuerpo))) return null;
  try {
    const datos = JSON.parse(decodificar(cuerpo)) as T & { exp?: number };
    if (typeof datos.exp !== "number" || datos.exp * 1000 <= ahora) return null;
    return datos;
  } catch {
    return null;
  }
}

export function leerCookie(request: Request, nombre: string): string | null {
  for (const parte of (request.headers.get("cookie") ?? "").split(";")) {
    const i = parte.indexOf("=");
    if (i > 0 && parte.slice(0, i).trim() === nombre) return parte.slice(i + 1).trim();
  }
  return null;
}

/** Cookie `__Host-`: segura, solo de este dominio, para todo el sitio. */
export const cookie = (nombre: string, valor: string, max_age_s: number) =>
  `${nombre}=${valor}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${max_age_s}`;

export const borrarCookie = (nombre: string) => cookie(nombre, "", 0);
