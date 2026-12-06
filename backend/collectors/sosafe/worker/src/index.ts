// hack-sosafe: recolector del feed público de reportes de SoSafe.
//
// Sin URL pública de producto: solo un tablero de administración con Bearer. El cron corre cada
// minuto, toma un lease en D1 y pide las celdas vencidas de un quadtree sobre Gran Santiago; los
// reportes quedan en la D1 `sosafe`, que es la misma que leen `hack-mcp` y `hack-web`.
//
// El token es un secret (`wrangler secret put SOSAFE_TOKEN`) y se renueva con el script local
// `bun scripts/login.ts`; el Worker no se loguea solo.

import { leerCfg } from "./config";
import { corrida, estado, frescura, hoy, salud, type Env } from "./corrida";
import { consumoHoy, leerEstado, ponerEstado } from "./d1";

export type { Env };

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

const json = (datos: unknown, estadoHttp = 200) =>
  new Response(JSON.stringify(datos, null, 2), {
    status: estadoHttp,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS },
  });

/** Comparación de largada constante, para no filtrar el token por tiempo. */
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let distinto = 0;
  for (let i = 0; i < a.length; i++) distinto |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return distinto === 0;
}

function autorizado(peticion: Request, env: Env): boolean {
  const esperado = (env.SOSAFE_ADMIN_TOKEN ?? "").trim();
  if (!esperado) return false;
  return iguales(peticion.headers.get("authorization") ?? "", `Bearer ${esperado}`);
}

export default {
  async fetch(peticion: Request, env: Env): Promise<Response> {
    const url = new URL(peticion.url);
    if (peticion.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === "/") {
      return json({ nombre: "hack-sosafe", rutas: ["POST /api/run", "POST /api/parar", "POST /api/reanudar", "GET /api/health", "GET /api/estado", "GET /api/frescura"] });
    }
    if (!autorizado(peticion, env)) {
      return json({ error: "falta el Bearer de administración (SOSAFE_ADMIN_TOKEN)" }, 401);
    }

    const cfg = leerCfg(env as unknown as Record<string, unknown>);

    if (url.pathname === "/api/health") {
      const e = await estado(env, cfg);
      const { ultimo_cron, ultimo_ok } = await salud(env.DB_SOSAFE);
      const hace = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 60_000 : Infinity);
      const minutosCron = hace(ultimo_cron);
      // La frescura se mide por respuestas buenas de la API, no por filas nuevas: una noche quieta
      // no es una caída. Los datos que no llegan hace 6 h sí son un problema.
      const minutosDatos = hace(ultimo_ok);
      // Frenado a propósito o en el tope no actualiza `ultimo_ok`, así que no se le exige frescura.
      // El cron sí se sigue mirando: un cron muerto es un problema aunque esté parado.
      const frenado = e.parar || e.consumo.n >= e.consumo.tope;
      const vivo = minutosCron <= cfg.cronMaxMin && (frenado || minutosDatos <= cfg.frescuraMaxMin);
      const grave = Boolean(e.degradado) || !vivo;
      // El orden del texto es el orden en que hay que arreglar: degradado, cron muerto, y recién
      // después lo que es a propósito. Un 503 parado siempre es por el cron.
      const motivo =
        e.degradado?.motivo ??
        (!vivo
          ? "sin cron o sin respuestas buenas"
          : e.parar
            ? "parado a propósito"
            : e.consumo.n >= e.consumo.tope
              ? "tope diario alcanzado"
              : null);
      return json(
        { ...e, sano: !grave, motivo, minutos_cron: Math.round(minutosCron), minutos_datos: Math.round(minutosDatos) },
        grave ? 503 : 200,
      );
    }
    if (url.pathname === "/api/estado") return json(await estado(env, cfg));
    if (url.pathname === "/api/frescura") {
      return json({ ...(await frescura(env.DB_SOSAFE)), consumo: await consumoHoy(env.DB_SOSAFE, hoy()), degradado: await leerEstado(env.DB_SOSAFE, "degradado") });
    }
    if (url.pathname === "/api/run" && peticion.method === "POST") {
      // Forzado: no mira tope ni degradado (sí `parar`), para probar después de un deploy.
      return json(await corrida(env, cfg, true), 202);
    }
    if ((url.pathname === "/api/parar" || url.pathname === "/api/reanudar") && peticion.method === "POST") {
      const cuerpo = (await peticion.json().catch(() => ({}))) as { parar?: boolean };
      const parado = url.pathname === "/api/parar" ? cuerpo.parar !== false : cuerpo.parar === true;
      await ponerEstado(env.DB_SOSAFE, "parar", parado ? "1" : "0");
      return json({ parar: parado });
    }
    return json({ error: "no existe" }, 404);
  },

  async scheduled(_control: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const cfg = leerCfg(env as unknown as Record<string, unknown>);
    ctx.waitUntil(
      (async () => {
        await ponerEstado(env.DB_SOSAFE, "ultimo_cron", new Date().toISOString()).catch(() => undefined);
        await corrida(env, cfg).catch((error) => ponerEstado(env.DB_SOSAFE, "cron_error", String(error)));
      })(),
    );
  },
};
