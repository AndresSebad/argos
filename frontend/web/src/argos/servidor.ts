// Rutas /api/argos/* de argos-web (las llama worker.ts antes que a Next).
//
//   GET  /api/argos/tablero                               → argos-agents GET /api/tablero
//   GET  /api/argos/incidentes/:id/caso?central=&t=       → argos-agents GET /api/incidentes/:id/caso
//   GET  /api/argos/incidentes/:id/alternativas?central=&propuesta=
//                                                         → argos-agents GET /api/incidentes/:id/alternativas
//   GET  /api/argos/centrales/:c/bandeja                  → argos-agents GET /api/centrales/:c/bandeja
//   POST /api/argos/centrales/:c/propuestas/:p/decision   → argos-agents POST .../decision
//   POST /api/argos/centrales/:c/moviles/:u/liberar       → argos-agents POST .../liberar (vuelve a su ronda)
//   GET  /api/argos/ciudad                                → argos-agents GET /api/ciudad (vigías y alertas)
//   GET  /api/argos/sosafe?desde=<ms>                     → D1 `sosafe` (reportes ciudadanos, no verificados;
//                                                           503 legible si la D1 falla o tarda)
//   POST /api/argos/incidentes/:id/cerrar                { central, motivo, corroborado } (solo con el clic)
//   GET  /api/argos/yo                                    → { operador, rol, central, modo } (la cuenta de la sesión)
//
// El operador de cada decisión sale de la sesión de Argos (cabecera x-argos-operador, que pone
// worker.ts tras el login con Google), nunca del cuerpo. Sin esa cabecera solo se acepta en local
// con ARGOS_LOCAL=1 (operador ARGOS_OPERADOR_LOCAL ?? "operador-local"); si no, 401. El correo no
// se guarda ni se registra en logs: solo se pasa a argos-agents como operador.
//
// Central del operador: con sesión, la de su cuenta en la tabla `usuarios` (la asigna un admin en
// /admin; ver cuentaDe). Sin sesión (next dev), lo de antes:
// - ARGOS_CENTRALES = JSON {"correo": "municipal-13114", ...} (y ARGOS_CENTRAL_LOCAL en local). Con
//   el mapa, cada operador decide solo por su central (403 si no) y ve el caso como su central o
//   como la vista general (403 con otra audiencia: la cuenta del operador de otra central no sale).
//   Un correo que no está en el mapa solo ve la vista general y no decide.
// - Sin el mapa: modo demo, como antes. Cualquier operador decide por cualquier central y elige la
//   audiencia con «Ver como». /yo lo dice (modo "demo") y la web lo muestra en el caso.
//
// Si argos-agents falla o no responde: 502 con { error } legible. Si tarda más de ESPERA_AGENTES_MS
// (8 s al leer, 15 s al decidir): 504 con { error } legible, para que la web lo muestre y reintente
// en vez de quedar congelada esperando. Nunca sale la verdad del criminal
// ni una patente: además de lo que ya filtra argos-agents, aquí se borran esas claves.

import { normalizarDecision } from "./adaptadores.ts";
import { type BaseD1, consultarSosafe, desdeSosafe } from "./sosafe.ts";

/** Service binding a argos-agents (lo mínimo de un Fetcher). */
export interface Agentes {
  fetch(request: Request): Promise<Response>;
}

export interface EnvArgos {
  AGENTS?: Agentes;
  SOSAFE?: BaseD1;
  /** "1" solo en local (next dev, wrangler dev): permite decidir sin iniciar sesión. */
  ARGOS_LOCAL?: string;
  ARGOS_OPERADOR_LOCAL?: string;
  /** JSON {"correo": "central"}: la central que opera cada cuenta. Sin él, modo demo. */
  ARGOS_CENTRALES?: string;
  /** Central del operador local (solo con ARGOS_LOCAL=1). */
  ARGOS_CENTRAL_LOCAL?: string;
}

/**
 * Identidad de la cuenta que inició sesión. Las pone worker.ts después de validar la sesión (y
 * borra las que traiga el navegador): aquí se confía en ellas.
 */
export const CABECERA_OPERADOR = "x-argos-operador";
export const CABECERA_ROL = "x-argos-rol";
export const CABECERA_CENTRAL = "x-argos-central";
export const SIN_ACCESS = "Falta iniciar sesión en Argos";

/** Variable de env (binding del Worker) o, si no está, de process.env. */
function variable(
  env: EnvArgos,
  nombre: "ARGOS_LOCAL" | "ARGOS_OPERADOR_LOCAL" | "ARGOS_CENTRALES" | "ARGOS_CENTRAL_LOCAL",
): string | undefined {
  return env[nombre] ?? globalThis.process?.env?.[nombre];
}

/** Quién opera: el correo de la sesión o, solo con ARGOS_LOCAL=1, el operador local. */
export function operadorDe(request: Request, env: EnvArgos): string | null {
  const access = request.headers.get(CABECERA_OPERADOR)?.trim();
  if (access) return access.slice(0, 200);
  if (variable(env, "ARGOS_LOCAL") === "1") return variable(env, "ARGOS_OPERADOR_LOCAL")?.trim() || "operador-local";
  return null;
}

/** Qué central opera la cuenta. "demo": sin mapa (ARGOS_CENTRALES), decide por cualquier central. */
export type CentralOperador =
  | { modo: "asignada"; central: string }
  | { modo: "sin_asignar"; central: null }
  | { modo: "demo"; central: null };

/** El mapa correo → central de ARGOS_CENTRALES, en minúsculas. Null si falta o no es un JSON válido. */
function mapaCentrales(env: EnvArgos): Map<string, string> | null {
  const crudo = variable(env, "ARGOS_CENTRALES")?.trim();
  if (!crudo) return null;
  try {
    const datos: unknown = JSON.parse(crudo);
    if (!datos || typeof datos !== "object" || Array.isArray(datos)) throw new Error("no es un objeto");
    const mapa = new Map<string, string>();
    for (const [correo, central] of Object.entries(datos)) {
      if (typeof central === "string" && /^[\w-]+$/.test(central)) mapa.set(correo.trim().toLowerCase(), central);
    }
    return mapa;
  } catch {
    // Mal configurado: se cierra (nadie decide por otra central), sin registrar el contenido.
    console.error("argos: ARGOS_CENTRALES no es un JSON {correo: central} válido");
    return new Map();
  }
}

/** La central que opera ese operador (ver el comentario del archivo). */
export function centralDe(operador: string | null, env: EnvArgos): CentralOperador {
  const local = variable(env, "ARGOS_LOCAL") === "1" ? variable(env, "ARGOS_CENTRAL_LOCAL")?.trim() : undefined;
  const mapa = mapaCentrales(env);
  if (!mapa && !local) return { modo: "demo", central: null };
  const central = (operador ? mapa?.get(operador.trim().toLowerCase()) : undefined) ?? local;
  return central ? { modo: "asignada", central } : { modo: "sin_asignar", central: null };
}

/**
 * La central de quien hace la petición. Con sesión, la de su cuenta (tabla usuarios): sin central,
 * un admin decide por cualquiera (modo demo) y un operador solo mira la vista general. Sin sesión
 * (next dev), ARGOS_CENTRALES o el modo demo, como antes.
 */
export function cuentaDe(request: Request, env: EnvArgos): CentralOperador {
  const rol = request.headers.get(CABECERA_ROL)?.trim();
  if (!rol) return centralDe(operadorDe(request, env), env);
  const central = request.headers.get(CABECERA_CENTRAL)?.trim();
  if (central && /^[\w-]+$/.test(central)) return { modo: "asignada", central };
  return rol === "admin" ? { modo: "demo", central: null } : { modo: "sin_asignar", central: null };
}

/** Error si ese operador no puede ver el caso como esa audiencia. Null si puede. */
function audienciaProhibida(audiencia: string | null, cuenta: CentralOperador): string | null {
  if (cuenta.modo === "demo" || !audiencia || audiencia === "general") return null;
  if (cuenta.modo === "asignada" && audiencia === cuenta.central) return null;
  return cuenta.modo === "asignada"
    ? `Tu cuenta opera ${cuenta.central}: ves el caso como tu central o como la vista general, no como ${audiencia}.`
    : "Tu cuenta no tiene central asignada: solo ves la vista general.";
}

export const PREFIJO = "/api/argos";

const ID = "[\\w-]+";
const CASO = new RegExp(`^${PREFIJO}/incidentes/(${ID})/caso$`);
const ALTERNATIVAS = new RegExp(`^${PREFIJO}/incidentes/(${ID})/alternativas$`);
const BANDEJA = new RegExp(`^${PREFIJO}/centrales/(${ID})/bandeja$`);
const DECISION = new RegExp(`^${PREFIJO}/centrales/(${ID})/propuestas/(${ID})/decision$`);
const LIBERAR = new RegExp(`^${PREFIJO}/centrales/(${ID})/moviles/(${ID})/liberar$`);
const CERRAR = new RegExp(`^${PREFIJO}/incidentes/(${ID})/cerrar$`);

/** Claves que nunca salen de argos-web (verdad del criminal y patentes). */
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

/** Tope del cuerpo de una decisión (caracteres). Una decisión real ocupa menos de 1 KB. */
export const MAXIMO_CUERPO = 16_000;

/** Cuánto se espera a argos-agents (respuesta y cuerpo) antes de responder 504. */
export const ESPERA_AGENTES_MS = { leer: 8_000, decidir: 15_000 } as const;

class Demora extends Error {}

/** `trabajo` o, si pasan `ms`, Demora (y aborta `control` para soltar la petición en curso). */
async function aTiempo<T>(trabajo: Promise<T>, ms: number, control: AbortController): Promise<T> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const corte = new Promise<never>((_, rechazar) => {
    reloj = setTimeout(() => {
      control.abort();
      rechazar(new Demora());
    }, ms);
  });
  try {
    return await Promise.race([trabajo, corte]);
  } finally {
    clearTimeout(reloj);
  }
}

/** Pide a argos-agents y lee su JSON (null si no trae JSON). */
async function pedirAgentes(agentes: Agentes, ruta: string, init: { metodo: "POST"; cuerpo: unknown } | undefined, signal: AbortSignal) {
  const respuesta = await agentes.fetch(
    new Request(`https://argos-agents${ruta}`, {
      method: init?.metodo ?? "GET",
      headers: init ? { "content-type": "application/json" } : { accept: "application/json" },
      body: init ? JSON.stringify(init.cuerpo) : undefined,
      signal,
    }),
  );
  let datos: unknown = null;
  try {
    datos = await respuesta.json();
  } catch {
    // Sin JSON: se trata como error.
  }
  return { respuesta, datos };
}

/**
 * Llama a argos-agents y devuelve su JSON depurado. Sus errores 4xx pasan con su texto; si tarda
 * más de `espera` ms, 504; el resto, 502. Los logs no llevan el cuerpo ni la consulta.
 */
async function reenviar(
  env: EnvArgos,
  ruta: string,
  init?: { metodo: "POST"; cuerpo: unknown },
  espera: number = init ? ESPERA_AGENTES_MS.decidir : ESPERA_AGENTES_MS.leer,
): Promise<Response> {
  if (!env.AGENTS) {
    return error("argos-web no tiene el service binding AGENTS: el orquestador de Argos no está conectado.", 502);
  }
  const control = new AbortController();
  let respuesta: Response;
  let datos: unknown;
  try {
    ({ respuesta, datos } = await aTiempo(pedirAgentes(env.AGENTS, ruta, init, control.signal), espera, control));
  } catch (e) {
    const donde = ruta.split("?")[0];
    if (e instanceof Demora) {
      console.error(`argos: argos-agents tardó más de ${espera} ms en ${donde}`);
      return error(
        `El orquestador de Argos (argos-agents) tardó más de ${Math.round(espera / 1000)} s. Vuelve a intentar en unos segundos.`,
        504,
      );
    }
    console.error(`argos: argos-agents no respondió en ${donde}:`, e instanceof Error ? e.message : String(e));
    return error("El orquestador de Argos (argos-agents) no respondió. Vuelve a intentar en unos segundos.", 502);
  }
  if (respuesta.ok && datos !== null) return json(depurar(datos));
  const suyo = datos && typeof datos === "object" && "error" in datos ? String((datos as { error: unknown }).error).slice(0, 300) : null;
  if (respuesta.status >= 400 && respuesta.status < 500) {
    return error(suyo ?? `argos-agents respondió ${respuesta.status}.`, respuesta.status);
  }
  console.error("argos: argos-agents falló", respuesta.status, suyo);
  return error(`El orquestador de Argos (argos-agents) falló (${respuesta.status})${suyo ? `: ${suyo}` : "."}`, 502);
}

/** Atiende /api/argos/*. Para otras rutas devuelve null (worker.ts sigue con las suyas). */
export async function manejarArgos(
  request: Request,
  env: EnvArgos,
  ahora = Date.now(),
  espera: { leer: number; decidir: number } = ESPERA_AGENTES_MS,
): Promise<Response | null> {
  const leer = (rutaAgentes: string) => reenviar(env, rutaAgentes, undefined, espera.leer);
  const url = new URL(request.url);
  const ruta = url.pathname.replace(/\/+$/, "");
  if (ruta !== PREFIJO && !ruta.startsWith(`${PREFIJO}/`)) return null;
  const get = request.method === "GET" || request.method === "HEAD";

  // Liberar la unidad que quedó en la escena (#42): solo con el clic del operador de su central.
  const liberar = LIBERAR.exec(ruta);
  if (liberar) {
    if (request.method !== "POST") return error("Usa POST para liberar una unidad.", 405);
    const operador = operadorDe(request, env);
    if (!operador) return error(SIN_ACCESS, 401);
    const cuenta = cuentaDe(request, env);
    if (cuenta.modo === "sin_asignar") return error("Tu cuenta no tiene central asignada: no libera unidades.", 403);
    if (cuenta.modo === "asignada" && cuenta.central !== liberar[1]) {
      return error(`Tu cuenta opera ${cuenta.central}: solo ${liberar[1]} libera sus unidades.`, 403);
    }
    return reenviar(env, `/api/centrales/${liberar[1]}/moviles/${liberar[2]}/liberar`, { metodo: "POST", cuerpo: { operador } });
  }

  // Cerrar un caso lo decide una persona (D32): con el clic, por la central de su cuenta.
  const cerrar = CERRAR.exec(ruta);
  if (cerrar) {
    if (request.method !== "POST") return error("Usa POST para cerrar un caso.", 405);
    const texto = await request.text().catch(() => "");
    if (texto.length > MAXIMO_CUERPO) return error("El cierre es demasiado grande.", 413);
    const operador = operadorDe(request, env);
    if (!operador) return error(SIN_ACCESS, 401);
    let cuerpo: { central?: unknown; motivo?: unknown; corroborado?: unknown } = {};
    try {
      cuerpo = (JSON.parse(texto) ?? {}) as typeof cuerpo;
    } catch {
      return error("El cierre no es un JSON válido.", 400);
    }
    const central = typeof cuerpo.central === "string" ? cuerpo.central.trim() : "";
    const motivo = typeof cuerpo.motivo === "string" ? cuerpo.motivo.trim().slice(0, 500) : "";
    if (!/^[\w-]+$/.test(central) || central === "general") return error("Elige la central que cierra: la vista general no cierra.", 400);
    if (!motivo) return error("Escribe el motivo del cierre.", 400);
    const cuenta = cuentaDe(request, env);
    if (cuenta.modo === "sin_asignar") return error("Tu cuenta no tiene central asignada: no cierra casos.", 403);
    if (cuenta.modo === "asignada" && cuenta.central !== central) {
      return error(`Tu cuenta opera ${cuenta.central}: no cierra por ${central}.`, 403);
    }
    return reenviar(
      env,
      `/api/incidentes/${cerrar[1]}/cerrar`,
      { metodo: "POST", cuerpo: { central, operador, motivo, corroborado: cuerpo.corroborado === true, confirmado_por_operador: true } },
      espera.decidir,
    );
  }

  const decision = DECISION.exec(ruta);
  if (decision) {
    if (request.method !== "POST") return error("Usa POST para decidir una propuesta.", 405);
    const texto = await request.text().catch(() => "");
    if (texto.length > MAXIMO_CUERPO) return error("La decisión es demasiado grande.", 413);
    let cuerpo: unknown = null;
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      // Se informa abajo.
    }
    const operador = operadorDe(request, env);
    if (!operador) return error(SIN_ACCESS, 401);
    const cuenta = cuentaDe(request, env);
    if (cuenta.modo === "sin_asignar") return error("Tu cuenta no tiene central asignada: no decide propuestas.", 403);
    if (cuenta.modo === "asignada" && cuenta.central !== decision[1]) {
      return error(`Tu cuenta opera ${cuenta.central}: solo ${decision[1]} decide sobre sus propuestas.`, 403);
    }
    const datos = normalizarDecision(cuerpo, operador);
    if (!datos.ok) return error(datos.error, 400);
    return reenviar(
      env,
      `/api/centrales/${decision[1]}/propuestas/${decision[2]}/decision`,
      { metodo: "POST", cuerpo: datos.datos },
      espera.decidir,
    );
  }

  if (!get) return error("Método no permitido.", 405);

  if (ruta === `${PREFIJO}/yo`) {
    const operador = operadorDe(request, env);
    return operador
      ? json({ operador, rol: request.headers.get(CABECERA_ROL)?.trim() || null, ...cuentaDe(request, env) })
      : error(SIN_ACCESS, 401);
  }

  if (ruta === `${PREFIJO}/tablero`) return leer("/api/tablero");
  if (ruta === `${PREFIJO}/ciudad`) return leer("/api/ciudad");

  const caso = CASO.exec(ruta);
  if (caso) {
    const q = new URLSearchParams();
    const central = url.searchParams.get("central");
    const prohibida = audienciaProhibida(central, cuentaDe(request, env));
    if (prohibida) return error(prohibida, 403);
    const t = url.searchParams.get("t");
    if (central) q.set("central", central);
    if (t) q.set("t", t);
    const qs = q.toString();
    return leer(`/api/incidentes/${caso[1]}/caso${qs ? `?${qs}` : ""}`);
  }

  const alternativas = ALTERNATIVAS.exec(ruta);
  if (alternativas) {
    const central = url.searchParams.get("central") ?? "";
    const propuesta = url.searchParams.get("propuesta") ?? "";
    if (!/^[\w-]+$/.test(central) || !/^[\w-]+$/.test(propuesta)) return error("Faltan central y propuesta.", 400);
    const prohibida = audienciaProhibida(central, centralDe(operadorDe(request, env), env));
    if (prohibida) return error(prohibida, 403);
    const q = new URLSearchParams({ central, propuesta });
    return leer(`/api/incidentes/${alternativas[1]}/alternativas?${q.toString()}`);
  }

  const bandeja = BANDEJA.exec(ruta);
  if (bandeja) return leer(`/api/centrales/${bandeja[1]}/bandeja`);

  if (ruta === `${PREFIJO}/sosafe`) {
    // Sin binding (local): lista vacía. Si la D1 falla o tarda: 503 legible; la web sigue con la
    // ciudad y con los últimos reportes que llegaron.
    if (!env.SOSAFE) return json([]);
    const desde = desdeSosafe(url.searchParams.get("desde"), ahora);
    try {
      return json(await aTiempo(consultarSosafe(env.SOSAFE, desde), espera.leer, new AbortController()));
    } catch (e) {
      console.warn("sosafe: no se pudo leer la D1:", e instanceof Demora ? `tardó más de ${espera.leer} ms` : e instanceof Error ? e.message : String(e));
      return error("Los reportes de SoSafe no responden. El resto de la ciudad sigue al día.", 503);
    }
  }

  return error(`No existe ${ruta}.`, 404);
}
