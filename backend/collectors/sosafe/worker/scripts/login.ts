#!/usr/bin/env bun
// Login de SoSafe desde la máquina, para renovar SOSAFE_TOKEN.
//
// El flujo llama al teléfono de la cuenta y pide los 4 dígitos que muestra la llamada entrante;
// después completa el login, descifra la respuesta y deja el token donde corresponda. No hay
// refresh: cuando el token muere, se corre esto.
//
//   bun scripts/login.ts                      # imprime el token
//   bun scripts/login.ts --subir              # además lo deja como secret en argos-sosafe y en GitHub
//   bun scripts/login.ts --dev-vars           # además lo escribe en .dev.vars para `wrangler dev`
//
// Teléfono por defecto en SOSAFE_PHONE o --telefono. Device por --device, SOSAFE_DEVICE_ID o el
// del emulador (el token está atado a ese id, así que no se cambia a la ligera).

import { spawnSync } from "node:child_process";
import { writeFileSync, existsSync, appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sesionDesde } from "../src/cripto";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DEVICE_POR_DEFECTO = "853fa103-b443-498c-a75a-354618632438";
const BASE = "https://api-v3.sosafeapp.com";

function arg(nombre: string): string | undefined {
  const i = process.argv.indexOf(`--${nombre}`);
  if (i < 0) return undefined;
  const valor = process.argv[i + 1];
  return valor && !valor.startsWith("--") ? valor : "";
}

const subir = arg("subir");
const aDevVars = process.argv.includes("--dev-vars");
const telefonoArg = arg("telefono") ?? process.env.SOSAFE_PHONE ?? "";
const device = arg("device") ?? process.env.SOSAFE_DEVICE_ID ?? DEVICE_POR_DEFECTO;
const sesion = crypto.randomUUID();

const cabeceras = (token?: string) => ({
  "x-sosafe-deviceid": device,
  "x-sosafe-locale": "es",
  "x-sosafe-proto": "x128",
  "x-sosafe-session": sesion,
  "content-type": "application/json",
  ...(token ? { "x-sosafe-accesstoken": token } : {}),
});

const rl = createInterface({ input: process.stdin, output: process.stderr });
const aviso = (texto: string) => process.stderr.write(`${texto}\n`);

async function llamar(ruta: string, cuerpo: unknown): Promise<Record<string, unknown>> {
  const respuesta = await fetch(`${BASE}${ruta}`, { method: "POST", headers: cabeceras(), body: JSON.stringify(cuerpo) });
  const json = (await respuesta.json().catch(() => ({}))) as Record<string, unknown>;
  if (!respuesta.ok || json.success === false) {
    throw new Error(`${ruta} → HTTP ${respuesta.status} ${JSON.stringify(json).slice(0, 200)}`);
  }
  return json;
}

async function principal() {
  const telefono = (telefonoArg || (await rl.question("Teléfono de la cuenta (+56...): "))).replace(/\s/g, "");
  if (!/^\+\d{8,15}$/.test(telefono)) throw new Error(`teléfono inválido: ${telefono}`);

  aviso(`\nDisparando la llamada a ${telefono}…`);
  await llamar("/user-login/phone-validation", { clientPlatform: "android", phone: telefono });

  const pin = (await rl.question("Te está llamando: escribí los 4 dígitos: ")).trim();
  if (!/^\d{4}$/.test(pin)) throw new Error(`el código son 4 dígitos, llegó "${pin}"`);

  const validado = await llamar("/user-login/phone-pin-validation", { phone: telefono, pin });
  const hash = String(validado.hash ?? "");
  if (!hash) throw new Error("el pin no devolvió hash");

  const login = await llamar("/user-login/phone-login", { hash, phone: telefono });
  const datos = String(login.data ?? "");
  if (!datos) throw new Error("el login no devolvió datos cifrados");

  const sesionSosafe = sesionDesde(datos, device);
  aviso(`Sesión de ${sesionSosafe.user?.email ?? "la cuenta"} lista.\n`);

  const token = sesionSosafe.access_token;
  process.stdout.write(`${token}\n`);

  if (aDevVars) {
    const ruta = join(AQUI, "..", ".dev.vars");
    const plantilla = join(AQUI, "..", "dev.vars.example");
    if (!existsSync(ruta) && existsSync(plantilla)) writeFileSync(ruta, readFileSync(plantilla));
    const actual = existsSync(ruta) ? readFileSync(ruta, "utf8") : "";
    const nuevo = /^SOSAFE_TOKEN=.*$/m.test(actual)
      ? actual.replace(/^SOSAFE_TOKEN=.*$/m, `SOSAFE_TOKEN=${token}`)
      : `${actual.trimEnd()}\nSOSAFE_TOKEN=${token}\n`;
    writeFileSync(ruta, nuevo);
    aviso("Escrito en .dev.vars.");
  }

  if (subir !== undefined) {
    // Un solo entorno (producción): el Worker sale del wrangler.jsonc de esta carpeta.
    const args = ["wrangler", "secret", "put", "SOSAFE_TOKEN"];
    aviso("Subiendo el secret a argos-sosafe…");
    const r = spawnSync("bunx", args, { cwd: join(AQUI, ".."), input: token, stdio: ["pipe", "inherit", "inherit"] });
    if (r.status !== 0) throw new Error("wrangler secret put falló");
    // GitHub es el lugar central de los secretos: el próximo deploy sube este mismo valor.
    const g = spawnSync("gh", ["secret", "set", "SOSAFE_TOKEN"], { cwd: AQUI, input: token, stdio: ["pipe", "inherit", "inherit"] });
    if (g.status !== 0) aviso("No se pudo guardar en GitHub (¿`gh auth login`?). El Worker sí quedó actualizado.");
    aviso("Secret actualizado. El Worker sale de `degradado` en el próximo tick.");
  } else {
    aviso(`Para cargarlo:\n  bunx wrangler secret put SOSAFE_TOKEN`);
  }
}

try {
  await principal();
} catch (error) {
  aviso(`\n✖ ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
