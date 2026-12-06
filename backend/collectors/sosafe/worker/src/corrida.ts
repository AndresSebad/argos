// Una corrida: el cron despierta, se toma el lease y pide las celdas más atrasadas. Nada vive en
// memoria entre invocaciones; el estado va a D1 (celdas y clave/valor). Si la corrida anterior no
// soltó el lease, esta no hace nada.

import { TokenCaido, jitter, pedir } from "./api";
import { TIPOS_VIGENCIA_MS, mapaAObjeto, objetoAMapa, traerCatalogo } from "./catalogo";
import type { Cfg } from "./config";
import {
  consumoHoy,
  contarCeldas,
  debidas,
  filaDe,
  frescura,
  guardarCelda,
  guardarCeldas,
  guardarTipos,
  idsConocidos,
  insertar,
  leerEstado,
  liberarLease,
  ponerEstado,
  purgar,
  registrarCorrida,
  salud,
  sumarConsumo,
  todasLasCeldas,
  tomarLease,
} from "./d1";
import { TOPE_API, debeSubdividir, hijos, intervalo, masViejo, nuevoEstado, resumenCeldas, semillar } from "./grilla";

export interface Env {
  DB_SOSAFE: D1Database;
  CRUDOS: R2Bucket;
  SOSAFE_TOKEN?: string;
  SOSAFE_ADMIN_TOKEN?: string;
  SOSAFE_DEVICE_ID?: string;
  [clave: string]: unknown;
}

export interface Resultado {
  celdas: number;
  nuevas: number;
  degradado?: string;
  parado?: boolean;
  motivo?: string;
}

const LEASE_MS = 4 * 60_000;
/** Una corrida nunca pasa de acá: el cron siguiente tiene que poder entrar. */
const PRESUPUESTO_MS = 110_000;
const REINTENTO_DEGRADADO_MS = 5 * 60_000;
/** Una celda que falla no puede encabezar la cola para siempre. */
const REINTENTO_ERROR_MS = 2 * 60_000;
/** Las celdas partidas quedan en segundo plano para no gastar llamadas en el padre. */
const ESPERA_PADRE = 6;
const DIAS_PURGA = 7;
/** Los crudos de una celda saturada se guardan uno de cada dos, para no inflar R2. */
const MUESTREO_SATURADA = 2;

export const hoy = () => new Date().toISOString().slice(0, 10);

async function hash(texto: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

/** Marca el token caído y deja de pedir hasta que el token cambie o vuelva a responder. */
async function degradar(env: Env, motivo: string): Promise<string> {
  await ponerEstado(env.DB_SOSAFE, "degradado", JSON.stringify({ motivo, at: Date.now() }));
  return motivo;
}

function vigenteDegradado(valor: string | null): { motivo: string; at: number } | null {
  if (!valor) return null;
  try {
    const d = JSON.parse(valor) as { motivo?: string; at?: number };
    if (!d?.motivo || !d.at) return null;
    return { motivo: d.motivo, at: d.at };
  } catch {
    return null;
  }
}

async function catalogo(env: Env, cfg: Cfg, contar: () => void): Promise<Map<number, string>> {
  const guardado = objetoAMapa(JSON.parse((await leerEstado(env.DB_SOSAFE, "tipos")) ?? "{}"));
  const at = Number((await leerEstado(env.DB_SOSAFE, "tipos_at")) ?? 0);
  if (guardado.size && Date.now() - at < TIPOS_VIGENCIA_MS) return guardado;
  try {
    const nuevo = await traerCatalogo(env.SOSAFE_TOKEN?.trim() ?? "", cfg.deviceId, fetch, contar);
    await ponerEstado(env.DB_SOSAFE, "tipos", JSON.stringify(mapaAObjeto(nuevo)));
    await ponerEstado(env.DB_SOSAFE, "tipos_at", String(Date.now()));
    await guardarTipos(env.DB_SOSAFE, nuevo).catch(() => undefined);
    return nuevo;
  } catch (error) {
    if (guardado.size) return guardado;
    throw error;
  }
}

/** Observer del cron y del `/api/run`. */
export async function corrida(env: Env, cfg: Cfg, forzar = false): Promise<Resultado> {
  const dueno = crypto.randomUUID();
  const ahora = Date.now();
  if (!(await tomarLease(env.DB_SOSAFE, ahora, LEASE_MS, dueno))) {
    return { celdas: 0, nuevas: 0, motivo: "otra corrida en curso" };
  }
  const limite = ahora + PRESUPUESTO_MS;
  let celdas = 0;
  let nuevas = 0;
  let gastados = 0;
  const contar = () => {
    gastados++;
  };
  const errores: string[] = [];

  try {
    await ponerEstado(env.DB_SOSAFE, "ultimo_error", "").catch(() => undefined);

    if (!forzar) {
      if ((await leerEstado(env.DB_SOSAFE, "parar")) === "1") return { celdas, nuevas, parado: true };
      const deg = vigenteDegradado(await leerEstado(env.DB_SOSAFE, "degradado"));
      if (deg && Date.now() - deg.at < REINTENTO_DEGRADADO_MS) {
        return { celdas, nuevas, degradado: deg.motivo };
      }
    }

    const token = env.SOSAFE_TOKEN?.trim() ?? "";
    if (!token) return { celdas, nuevas, degradado: await degradar(env, "sin token (wrangler secret put SOSAFE_TOKEN)") };

    // Si cambió el secret, el flag viejo ya no aplica.
    const marca = await hash(token);
    if ((await leerEstado(env.DB_SOSAFE, "token_hash")) !== marca) {
      await ponerEstado(env.DB_SOSAFE, "token_hash", marca);
      await ponerEstado(env.DB_SOSAFE, "degradado", "");
    }

    const fecha = hoy();
    const consumido = await consumoHoy(env.DB_SOSAFE, fecha);
    if (consumido >= cfg.topeDiario) return { celdas, nuevas, motivo: "tope diario alcanzado" };

    await purgar(env.DB_SOSAFE, DIAS_PURGA).catch(() => undefined);

    const tipos = await catalogo(env, cfg, contar);

    if ((await contarCeldas(env.DB_SOSAFE)) === 0) {
      const raices = semillar(cfg.bbox, cfg.radioInicial);
      await guardarCeldas(env.DB_SOSAFE, raices);
      return { celdas: 0, nuevas: 0, motivo: `grilla sembrada con ${raices.length} celdas` };
    }

    let total = await contarCeldas(env.DB_SOSAFE);
    const pendientes = await debidas(env.DB_SOSAFE, Date.now(), cfg.celdasPorCorrida);
    let siguiente = 0;
    let degradado: string | undefined;

    const trabajadores = Array.from({ length: Math.max(1, cfg.concurrencia) }, async () => {
      while (siguiente < pendientes.length) {
        if (degradado || Date.now() >= limite) return;
        if (consumido + gastados >= cfg.topeDiario) return;
        const celda = pendientes[siguiente++];
        try {
          const respuesta = await pedir(celda.lat, celda.lng, celda.r, {
            token,
            deviceId: cfg.deviceId,
            onIntento: contar,
          });
          if (degradado) {
            degradado = undefined;
            await ponerEstado(env.DB_SOSAFE, "degradado", "");
          }
          celdas++;

          // El catálogo puede no tener el tipo todavía: el nombre en inglés de la respuesta sirve
          // para no dejarlo en null, que lo volvería invisible para el MCP.
          const nombres = new Map(tipos);
          for (const [id, nombre] of respuesta.tipos) if (!nombres.has(id)) nombres.set(id, nombre);

          const filas = respuesta.reportes.map((r) => filaDe(r, nombres));
          if (filas.length) {
            const conocidos = await idsConocidos(env.DB_SOSAFE, filas.map((f) => f.id));
            const frescas = filas.filter((f) => !conocidos.has(f.id));
            if (frescas.length) nuevas += (await insertar(env.DB_SOSAFE, frescas)).entraron;
          }

          await crudo(env, cfg, celda.id, respuesta.reportes.length, respuesta.reportes);

          const viejo = masViejo(respuesta.reportes.map((r) => r.createdAt));
          const parte = debeSubdividir(celda, respuesta.reportes.length, viejo, Date.now(), intervalo(celda, cfg));
          const hijas = parte && total < cfg.maxCeldas ? hijos(celda, cfg, Date.now()) : [];
          const estado = nuevoEstado(celda, cfg, Date.now(), respuesta.reportes.length, viejo, hijas.length > 0);
          // Si partió, el padre pasa a segundo plano: las hijas ya cubren su área.
          if (hijas.length) estado.due = Date.now() + intervalo(celda, cfg) * ESPERA_PADRE;
          await guardarCelda(env.DB_SOSAFE, estado);
          if (hijas.length) {
            const recorte = hijas.slice(0, Math.max(0, cfg.maxCeldas - total));
            if (recorte.length) {
              await guardarCeldas(env.DB_SOSAFE, recorte);
              total += recorte.length;
            }
          }
          if (respuesta.reportes.length >= TOPE_API) await ponerEstado(env.DB_SOSAFE, "ultima_saturada", celda.id);
        } catch (error) {
          if (error instanceof TokenCaido) {
            degradado = await degradar(env, `token rechazado (${error.estado})`);
            return;
          }
          // La celda vuelve con retraso: si no, encabeza la cola en cada corrida.
          errores.push(`${celda.id}: ${(error as Error)?.message ?? error}`);
          await guardarCelda(env.DB_SOSAFE, { ...celda, due: Date.now() + REINTENTO_ERROR_MS }).catch(() => undefined);
        }
      }
    });
    await Promise.all(trabajadores);

    await registrarCorrida(env.DB_SOSAFE, celdas, nuevas, Date.now() - ahora);
    if (errores.length) await ponerEstado(env.DB_SOSAFE, "ultimo_error", errores.slice(0, 3).join("; "));
    return { celdas, nuevas, ...(degradado ? { degradado } : {}) };
  } finally {
    await sumarConsumo(env.DB_SOSAFE, hoy(), gastados).catch(() => undefined);
    await liberarLease(env.DB_SOSAFE, dueno).catch(() => undefined);
  }
}

/** R2: el crudo de las celdas saturadas (donde el feed tapa) y una muestra del resto, comprimido. */
async function crudo(env: Env, cfg: Cfg, id: string, n: number, reportes: unknown): Promise<void> {
  if (n >= TOPE_API) {
    if (jitter(0, MUESTREO_SATURADA) !== 0) return;
  } else if (jitter(0, cfg.muestreoCrudos) !== 0) return;

  const fecha = new Date();
  const clave = `crudos/${fecha.toISOString().slice(0, 10)}/${String(fecha.getUTCHours()).padStart(2, "0")}/${id.replace(/\//g, "-")}.json.gz`;
  const cuerpo = new Blob([JSON.stringify({ celda: id, n, reportes, at: fecha.toISOString() })]);
  const comprimido = new Response(cuerpo).body!.pipeThrough(new CompressionStream("gzip"));
  await env.CRUDOS.put(clave, comprimido, { httpMetadata: { contentType: "application/json", contentEncoding: "gzip" } });
}

/** Estado para el tablero. */
export async function estado(env: Env, cfg: Cfg) {
  const celdas = await todasLasCeldas(env.DB_SOSAFE);
  const degradado = vigenteDegradado(await leerEstado(env.DB_SOSAFE, "degradado"));
  const { ultimo_cron } = await salud(env.DB_SOSAFE);
  return {
    ok: !degradado,
    degradado,
    parar: (await leerEstado(env.DB_SOSAFE, "parar")) === "1",
    ultimo_cron,
    ultimo_error: (await leerEstado(env.DB_SOSAFE, "ultimo_error")) || null,
    ultima_saturada: (await leerEstado(env.DB_SOSAFE, "ultima_saturada")) ?? null,
    consumo: { fecha: hoy(), n: await consumoHoy(env.DB_SOSAFE, hoy()), tope: cfg.topeDiario },
    celdas: resumenCeldas(celdas),
    lease: await leerEstado(env.DB_SOSAFE, "lease"),
  };
}

export { frescura, salud };
