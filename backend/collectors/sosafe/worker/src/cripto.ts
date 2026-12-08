// El cifrado `x128` del login de SoSafe, descifrado desde el APK: clave e IV son constantes
// públicas del binario y la clave efectiva sale de `md5hex(clave + deviceId)`.
//
// Solo lo usa el script local de login (`scripts/login.ts`): el Worker no descifra nada, porque
// el endpoint del mapa va en JSON plano.

import { createCipheriv, createDecipheriv, createHash } from "node:crypto";

export const CLAVE = "HYP3R!-S3CR3T?-";
export const IV = "sosachile2014001";

/** Los últimos 16 caracteres del md5 de clave + deviceId: es la clave AES-128 del mcrypt. */
export function derivar(clave: string, deviceId: string): string {
  return createHash("md5").update(clave + deviceId).digest("hex").slice(-16);
}

/**
 * Descifra el `data` de una respuesta: base64 → AES-128-CBC sin padding → base64 → JSON.
 * El relleno del mcrypt deja NUL al final, que se recortan antes de decodificar.
 */
export function descifrar(data: string, deviceId: string, clave = CLAVE, iv = IV): string {
  const cifrado = Buffer.from(data, "base64");
  const decipher = createDecipheriv("aes-128-cbc", Buffer.from(derivar(clave, deviceId)), Buffer.from(iv));
  decipher.setAutoPadding(false);
  const claro = Buffer.concat([decipher.update(cifrado), decipher.final()]).toString("utf8").replace(/\0+$/, "");
  return Buffer.from(claro + "=".repeat((4 - (claro.length % 4)) % 4), "base64").toString("utf8");
}

/** Cifra un JSON para probar el ida y vuelta: el claro va en base64, como en el flujo real. */
export function cifrar(texto: string, deviceId: string, clave = CLAVE, iv = IV): string {
  const cipher = createCipheriv("aes-128-cbc", Buffer.from(derivar(clave, deviceId)), Buffer.from(iv));
  cipher.setAutoPadding(false);
  const claro = Buffer.from(Buffer.from(texto, "utf8").toString("base64"), "utf8");
  const relleno = (16 - (claro.length % 16)) % 16;
  const conRelleno = Buffer.concat([claro, Buffer.alloc(relleno)]);
  return Buffer.concat([cipher.update(conRelleno), cipher.final()]).toString("base64");
}

export interface SesionSosafe {
  access_token: string;
  user?: { id?: number; uuid?: string; email?: string; phone?: string };
}

/** Descifra la respuesta de `phone-login` y devuelve el token. */
export function sesionDesde(data: string, deviceId: string): SesionSosafe {
  const json = JSON.parse(descifrar(data, deviceId)) as { success?: boolean; user?: SesionSosafe["user"] & { access_token?: string } };
  const token = json?.user?.access_token;
  if (!token || !/^[0-9a-f]{32}$/i.test(token)) {
    // Solo los nombres de los campos (nunca los valores): sirve para ver qué respondió SoSafe,
    // por ejemplo un número sin cuenta registrada.
    const campos = Object.keys(json ?? {}).join(", ") || "ninguno";
    const deUsuario = json?.user ? Object.keys(json.user).join(", ") || "ninguno" : "sin user";
    throw new Error(`la respuesta del login no trae access_token (campos: ${campos}; user: ${deUsuario})`);
  }
  return { access_token: token, user: json.user };
}
