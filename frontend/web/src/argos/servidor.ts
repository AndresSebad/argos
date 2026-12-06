// Rutas /api/argos/* de hack-web (las llama worker.ts antes de reenviar /api a hack-api).
//
//   GET  /api/argos/tablero                               → hack-agents GET /api/tablero
//   GET  /api/argos/incidentes/:id/caso?central=&t=       → hack-agents GET /api/incidentes/:id/caso
//   GET  /api/argos/incidentes/:id/alternativas?central=&propuesta=
//                                                         → hack-agents GET /api/incidentes/:id/alternativas
//   GET  /api/argos/centrales/:c/bandeja                  → hack-agents GET /api/centrales/:c/bandeja
//   POST /api/argos/centrales/:c/propuestas/:p/decision   → hack-agents POST .../decision
//   GET  /api/argos/ciudad                                → hack-agents GET /api/ciudad (vigías y alertas)
//   GET  /api/argos/sosafe?desde=<ms>                     → D1 `sosafe` (reportes ciudadanos, no verificados)
//   GET  /api/argos/yo                                    → { operador } (identidad de Cloudflare Access)
//
// El operador de cada decisión sale de Cloudflare Access (cabecera
// Cf-Access-Authenticated-User-Email), nunca del cuerpo. Sin esa cabecera solo se acepta en local
// con ARGOS_LOCAL=1 (operador ARGOS_OPERADOR_LOCAL ?? "operador-local"); si no, 401. El correo no
// se guarda ni se registra en logs: solo se pasa a hack-agents como operador.
//
// Si hack-agents falla o no responde: 502 con { error } legible. Nunca sale la verdad del criminal
// ni una patente: además de lo que ya filtra hack-agents, aquí se borran esas claves.

import { normalizarDecision } from "./adaptadores.ts";
import { type BaseD1, desdeSosafe, leerSosafe } from "./sosafe.ts";

/** Service binding a hack-agents (lo mínimo de un Fetcher). */
export interface Agentes {
  fetch(request: Request): Promise<Response>;
}

export interface EnvArgos {
  AGENTS?: Agentes;
  SOSAFE?: BaseD1;
  /** "1" solo en local (next dev, wrangler dev): permite decidir sin Cloudflare Access. */
  ARGOS_LOCAL?: string;
  ARGOS_OPERADOR_LOCAL?: string;
}

/** Cabecera que pone Cloudflare Access con el correo de la persona que inició sesión. */
export const CABECERA_ACCESS = "cf-access-authenticated-user-email";
export const SIN_ACCESS = "Falta la identidad de Cloudflare Access";

/** Variable de env (binding del Worker) o, si no está, de process.env. */
function variable(env: EnvArgos, nombre: "ARGOS_LOCAL" | "ARGOS_OPERADOR_LOCAL"): string | undefined {
  return env[nombre] ?? globalThis.process?.env?.[nombre];
}

/** Quién opera: el correo de Cloudflare Access o, solo con ARGOS_LOCAL=1, el operador local. */
export function operadorDe(request: Request, env: EnvArgos): string | null {
  const access = request.headers.get(CABECERA_ACCESS)?.trim();
  if (access) return access.slice(0, 200);
  if (variable(env, "ARGOS_LOCAL") === "1") return variable(env, "ARGOS_OPERADOR_LOCAL")?.trim() || "operador-local";
  return null;
}

export const PREFIJO = "/api/argos";

const ID = "[\\w-]+";
const CASO = new RegExp(`^${PREFIJO}/incidentes/(${ID})/caso$`);
const ALTERNATIVAS = new RegExp(`^${PREFIJO}/incidentes/(${ID})/alternativas$`);
const BANDEJA = new RegExp(`^${PREFIJO}/centrales/(${ID})/bandeja$`);
const DECISION = new RegExp(`^${PREFIJO}/centrales/(${ID})/propuestas/(${ID})/decision$`);

/** Claves que nunca salen de hack-web (verdad del criminal y patentes). */
export const CLAVES_PROHIBIDAS: ReadonlySet<string> = new Set([
  "patente",
  "semilla",
  "posicion_ahora",
  "cambio_en_m",
  "ruta_inicial",
  "ruta_final",
  "reobjetivos",
  "criminal",
]);

/** Copia sin las claves prohibidas, a cualquier profundidad. */
export function depurar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(depurar);
  if (valor && typeof valor === "object") {
    const fuera: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor)) if (!CLAVES_PROHIBIDAS.has(k)) fuera[k] = depurar(v);
    return fuera;
  }
  return valor;
}

function json(datos: unknown, estado = 200): Response {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

const error = (mensaje: string, estado: number) => json({ error: mensaje }, estado);

/** Llama a hack-agents y devuelve su JSON depurado. Sus errores 4xx pasan con su texto; el resto, 502. */
async function reenviar(env: EnvArgos, ruta: string, init?: { metodo: "POST"; cuerpo: unknown }): Promise<Response> {
  if (!env.AGENTS) {
    return error("hack-web no tiene el service binding AGENTS: el orquestador de Argos no está conectado.", 502);
  }
  let respuesta: Response;
  try {
    respuesta = await env.AGENTS.fetch(
      new Request(`https://hack-agents${ruta}`, {
        method: init?.metodo ?? "GET",
        headers: init ? { "content-type": "application/json" } : { accept: "application/json" },
        body: init ? JSON.stringify(init.cuerpo) : undefined,
      }),
    );
  } catch (e) {
    console.error("argos: hack-agents no respondió", e);
    return error("El orquestador de Argos (hack-agents) no respondió. Vuelve a intentar en unos segundos.", 502);
  }
  let datos: unknown = null;
  try {
    datos = await respuesta.json();
  } catch {
    // Sin JSON: se trata como error abajo.
  }
  if (respuesta.ok && datos !== null) return json(depurar(datos));
  const suyo = datos && typeof datos === "object" && "error" in datos ? String((datos as { error: unknown }).error) : null;
  if (respuesta.status >= 400 && respuesta.status < 500) {
    return error(suyo ?? `hack-agents respondió ${respuesta.status}.`, respuesta.status);
  }
  console.error("argos: hack-agents falló", respuesta.status, suyo);
  return error(`El orquestador de Argos (hack-agents) falló (${respuesta.status})${suyo ? `: ${suyo}` : "."}`, 502);
}

/** Atiende /api/argos/*. Para otras rutas devuelve null (worker.ts sigue con las suyas). */
export async function manejarArgos(request: Request, env: EnvArgos, ahora = Date.now()): Promise<Response | null> {
  const url = new URL(request.url);
  const ruta = url.pathname.replace(/\/+$/, "");
  if (ruta !== PREFIJO && !ruta.startsWith(`${PREFIJO}/`)) return null;
  const get = request.method === "GET" || request.method === "HEAD";

  const decision = DECISION.exec(ruta);
  if (decision) {
    if (request.method !== "POST") return error("Usa POST para decidir una propuesta.", 405);
    let cuerpo: unknown = null;
    try {
      cuerpo = await request.json();
    } catch {
      // Se informa abajo.
    }
    const operador = operadorDe(request, env);
    if (!operador) return error(SIN_ACCESS, 401);
    const datos = normalizarDecision(cuerpo, operador);
    if (!datos.ok) return error(datos.error, 400);
    return reenviar(env, `/api/centrales/${decision[1]}/propuestas/${decision[2]}/decision`, {
      metodo: "POST",
      cuerpo: datos.datos,
    });
  }

  if (!get) return error("Método no permitido.", 405);

  if (ruta === `${PREFIJO}/yo`) {
    const operador = operadorDe(request, env);
    return operador ? json({ operador }) : error(SIN_ACCESS, 401);
  }

  if (ruta === `${PREFIJO}/tablero`) return reenviar(env, "/api/tablero");
  if (ruta === `${PREFIJO}/ciudad`) return reenviar(env, "/api/ciudad");

  const caso = CASO.exec(ruta);
  if (caso) {
    const q = new URLSearchParams();
    const central = url.searchParams.get("central");
    const t = url.searchParams.get("t");
    if (central) q.set("central", central);
    if (t) q.set("t", t);
    const qs = q.toString();
    return reenviar(env, `/api/incidentes/${caso[1]}/caso${qs ? `?${qs}` : ""}`);
  }

  const alternativas = ALTERNATIVAS.exec(ruta);
  if (alternativas) {
    const central = url.searchParams.get("central") ?? "";
    const propuesta = url.searchParams.get("propuesta") ?? "";
    if (!/^[\w-]+$/.test(central) || !/^[\w-]+$/.test(propuesta)) return error("Faltan central y propuesta.", 400);
    const q = new URLSearchParams({ central, propuesta });
    return reenviar(env, `/api/incidentes/${alternativas[1]}/alternativas?${q.toString()}`);
  }

  const bandeja = BANDEJA.exec(ruta);
  if (bandeja) return reenviar(env, `/api/centrales/${bandeja[1]}/bandeja`);

  if (ruta === `${PREFIJO}/sosafe`) {
    return json(await leerSosafe(env.SOSAFE, desdeSosafe(url.searchParams.get("desde"), ahora)));
  }

  return error(`No existe ${ruta}.`, 404);
}
