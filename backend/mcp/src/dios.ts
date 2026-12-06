// Modo dios (#39): la verdad del criminal, para verificar el ensayo. Solo para el equipo.
//
//   GET /dios          Página HTML independiente (ui/dios.html): mapa con la ruta real sorteada,
//                      el auto, las patrullas y el estado. No trae datos: los pide con la clave.
//   GET /dios/estado   Reenvía a hack-agents GET /api/mundo/dios con el header X-Modo-Dios y suma
//                      GET /api/mundo/estado (las patrullas). Sin header: 401, sin llamar a nadie.
//
// No es una tool ni un recurso ui://: nunca llega al chat ni a la pantalla del operador. La clave
// la compara hack-agents contra MODO_DIOS_CLAVE; este Worker no la guarda.

import type { Enlace } from "./agentes_cliente";

export interface DiosEnv {
  /** Token público de Mapbox (pk.*), el mismo que usan los paneles. */
  MAPBOX_TOKEN?: string;
  /** hack-agents por service binding. */
  AGENTS?: Enlace;
}

export const RUTA_DIOS = "/dios";
export const RUTA_DIOS_ESTADO = "/dios/estado";
export const CABECERA_DIOS = "x-modo-dios";

export function esRutaDios(pathname: string): boolean {
  return pathname === RUTA_DIOS || pathname === `${RUTA_DIOS}/` || pathname === RUTA_DIOS_ESTADO;
}

// Nada de esto se guarda en caché ni se indexa. Sin Referer: la URL puede traer ?clave=.
const PRIVADO = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
};

const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status, headers: PRIVADO });

/** Atiende /dios y /dios/estado. `html` es la página compilada (dist-ui/dios.html). */
export async function manejarDios(request: Request, env: DiosEnv, html: string): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Método no permitido." }, 405);
  const { pathname } = new URL(request.url);
  if (pathname !== RUTA_DIOS_ESTADO) {
    // Mismo token que los paneles: se inyecta en <meta name="mapbox-token"> al servir.
    return new Response(html.replace("__MAPBOX_TOKEN__", env.MAPBOX_TOKEN ?? ""), {
      headers: { "content-type": "text/html; charset=utf-8", ...PRIVADO },
    });
  }
  return estadoDios(request, env);
}

async function estadoDios(request: Request, env: DiosEnv): Promise<Response> {
  const clave = request.headers.get(CABECERA_DIOS)?.trim();
  if (!clave) return json({ error: "Falta la clave del modo dios (header X-Modo-Dios)." }, 401);
  if (!env.AGENTS) {
    return json({ error: "hack-agents no está conectado a este servidor (falta el service binding AGENTS)." }, 503);
  }

  const dios = await pedir(env.AGENTS, "/api/mundo/dios", { [CABECERA_DIOS]: clave });
  if (!dios) return json({ error: "No pude conectar con hack-agents. Intenta de nuevo en un momento." }, 503);
  if (dios.status === 401) return json({ error: "Clave incorrecta." }, 401);
  if (dios.status === 404) {
    return json({ error: "El modo dios está apagado: hack-agents no tiene MODO_DIOS_CLAVE." }, 404);
  }
  if (dios.status === 503) {
    return json({ error: "hack-agents no responde. Puede estar detenido o desplegándose." }, 503);
  }
  if (!dios.ok || dios.cuerpo === undefined) {
    return json({ error: `hack-agents respondió con error ${dios.status} en /api/mundo/dios.` }, 502);
  }

  // Las patrullas salen de la vista pública del mundo. Si falla, la verdad igual se muestra.
  const mundo = await pedir(env.AGENTS, "/api/mundo/estado");
  return json({
    dios: dios.cuerpo,
    mundo: mundo?.ok ? (mundo.cuerpo ?? null) : null,
    ...(mundo?.ok ? {} : { aviso: "No pude leer las patrullas (GET /api/mundo/estado)." }),
  });
}

/** GET a hack-agents por el binding. null si no hubo conexión. */
async function pedir(
  enlace: Enlace,
  ruta: string,
  headers: Record<string, string> = {},
): Promise<{ ok: boolean; status: number; cuerpo: unknown } | null> {
  let res: Response;
  try {
    // El host de la URL no importa con un service binding: solo cuentan la ruta y el método.
    res = await enlace.fetch(new Request(`https://hack-agents${ruta}`, { method: "GET", headers }));
  } catch (error) {
    console.error(`modo dios: GET ${ruta}`, error);
    return null;
  }
  let cuerpo: unknown;
  try {
    const texto = await res.text();
    cuerpo = texto ? JSON.parse(texto) : undefined;
  } catch {
    cuerpo = undefined;
  }
  return { ok: res.ok, status: res.status, cuerpo };
}
