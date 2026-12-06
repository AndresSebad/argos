// Una corrida: el cron despierta, se toma el lease y pide las celdas más atrasadas. Nada vive en
// memoria entre invocaciones; el estado va a D1 (celdas y clave/valor). Si la corrida anterior no
// soltó el lease, esta no hace nada.

import { TokenCaido, jitter, pedir } from "./api";
import { TIPOS_VIGENCIA_MS, mapaAObjeto, objetoAMapa, traerCatalogo } from "./catalogo";
import type { Cfg } from "./config";
import {
  consumoHoy,
  debidas,
  filaDe,
  frescura,
  guardarCelda,
  guardarCeldas,
  guardarTipos,
  idsConocidos,
  insertar,
  leerEstado,
  ponerEstado,
  registrarCorrida,
  sumarConsumo,
  tomarLease,
  contarCeldas,
  liberarLease,
  todasLasCeldas,
} from "./d1";
import { TOPE_API, debeSubdividir, hijos, masViejo, nuevoEstado, resumenCeldas, semillar } from "./grilla";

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
const REINTENTO_DEGRADADO_MS = 5 * 60_000;

export const hoy = () => new Date().toISOString().slice(0, 10);

async function hash(texto: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

/** Marca el token caído y deja de pedir hasta que cambie el secret. */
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

async function catalogo(env: Env, cfg: Cfg): Promise<Map<number, string>> {
  const guardado = objetoAMapa(JSON.parse((await leerEstado(env.DB_SOSAFE, "tipos")) ?? "{}"));
  const at = Number((await leerEstado(env.DB_SOSAFE, "tipos_at")) ?? 0);
  if (guardado.size && Date.now() - at < TIPOS_VIGENCIA_MS) return guardado;
  try {
    const nuevo = await traerCatalogo(env.SOSAFE_TOKEN?.trim() ?? "", cfg.deviceId);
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
  const ahora = Date.now();
  if (!(await tomarLease(env.DB_SOSAFE, ahora, LEASE_MS))) {
    return { celdas: 0, nuevas: 0, motivo: "otra corrida en curso" };
  }
  const t0 = ahora;
  let celdas = 0;
  let nuevas = 0;

  try {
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
    // Solo se suma lo de esta corrida: lo consumido ya está guardado.
    let gastados = 0;

    const tipos = await catalogo(env, cfg);
    gastados++;

    if ((await contarCeldas(env.DB_SOSAFE)) === 0) {
      const raices = semillar(cfg.bbox, cfg.radioInicial);
      await guardarCeldas(env.DB_SOSAFE, raices);
      await sumarConsumo(env.DB_SOSAFE, fecha, gastados);
      return { celdas: 0, nuevas: 0, motivo: `grilla sembrada con ${raices.length} celdas` };
    }

    let total = await contarCeldas(env.DB_SOSAFE);
    const pendientes = await debidas(env.DB_SOSAFE, Date.now(), cfg.celdasPorCorrida);
    let siguiente = 0;
    let degradado: string | undefined;

    const trabajadores = Array.from({ length: Math.max(1, cfg.concurrencia) }, async () => {
      while (siguiente < pendientes.length) {
        if (degradado) return;
        if (consumido + gastados >= cfg.topeDiario) return;
        const celda = pendientes[siguiente++];
        try {
          const respuesta = await pedir(celda.lat, celda.lng, celda.r, { token, deviceId: cfg.deviceId });
          gastados++;
          celdas++;

          const filas = respuesta.reportes.map((r) => filaDe(r, tipos));
          if (filas.length) {
            const conocidos = await idsConocidos(env.DB_SOSAFE, filas.map((f) => f.id));
            const frescas = filas.filter((f) => !conocidos.has(f.id));
            if (frescas.length) nuevas += (await insertar(env.DB_SOSAFE, frescas)).entraron;
          }

          await crudo(env, cfg, celda.id, respuesta.reportes.length, respuesta.reportes);

          const viejo = masViejo(respuesta.reportes.map((r) => r.createdAt));
          const parte = debeSubdividir(celda, respuesta.reportes.length, viejo);
          const hijas = parte && total < cfg.maxCeldas ? hijos(celda, cfg, Date.now()) : [];
          await guardarCelda(env.DB_SOSAFE, nuevoEstado(celda, cfg, Date.now(), respuesta.reportes.length, viejo, hijas.length > 0));
          if (hijas.length) {
            const cupo = Math.max(0, cfg.maxCeldas - total);
            const recorte = hijas.slice(0, cupo);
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
          await ponerEstado(env.DB_SOSAFE, "ultimo_error", (error as Error)?.message ?? String(error));
        }
      }
    });
    await Promise.all(trabajadores);

    await sumarConsumo(env.DB_SOSAFE, fecha, gastados);
    await registrarCorrida(env.DB_SOSAFE, celdas, nuevas, Date.now() - t0);
    await ponerEstado(env.DB_SOSAFE, "ultimo_error", "");
    return { celdas, nuevas, ...(degradado ? { degradado } : {}) };
  } finally {
    await liberarLease(env.DB_SOSAFE).catch(() => undefined);
  }
}

/** R2: crudo solo si la celda saturó (donde el feed tapa datos) o si cae en la muestra. */
async function crudo(env: Env, cfg: Cfg, id: string, n: number, reportes: unknown): Promise<void> {
  if (n < TOPE_API && jitter(0, cfg.muestreoCrudos) !== 0) return;
  const fecha = new Date();
  const clave = `crudos/${fecha.toISOString().slice(0, 10)}/${String(fecha.getUTCHours()).padStart(2, "0")}/${id.replace(/\//g, "-")}.json`;
  await env.CRUDOS.put(clave, JSON.stringify({ celda: id, n, reportes, at: fecha.toISOString() }));
}

/** Estado para el tablero. */
export async function estado(env: Env, cfg: Cfg) {
  const celdas = await todasLasCeldas(env.DB_SOSAFE);
  const resumen = resumenCeldas(celdas);
  const degradado = vigenteDegradado(await leerEstado(env.DB_SOSAFE, "degradado"));
  return {
    ok: !degradado,
    degradado,
    parar: (await leerEstado(env.DB_SOSAFE, "parar")) === "1",
    ultimo_error: (await leerEstado(env.DB_SOSAFE, "ultimo_error")) ?? null,
    ultima_saturada: (await leerEstado(env.DB_SOSAFE, "ultima_saturada")) ?? null,
    consumo: { fecha: hoy(), n: await consumoHoy(env.DB_SOSAFE, hoy()), tope: cfg.topeDiario },
    celdas: resumen,
    lease: await leerEstado(env.DB_SOSAFE, "lease"),
  };
}

export { frescura };
