// De dónde salen los tiempos de viaje (POR DEFINIR D20, CONFIG.tactico.fuente_tiempos).
// - Replay: la red y la matriz empaquetadas en data/matriz (sin red).
// - Vivo con "matriz_r2": la matriz guardada en R2 (CONFIG.tactico.clave_matriz). Si falta o no
//   es válida, la empaquetada.
// - Vivo con "osrm": todavía no hay cliente OSRM en src/clientes; usa la matriz (ver README).
// Sin matriz, construirGrafo usa el respaldo: línea recta × tortuosidad y velocidad por vía.

import redEmpaquetada from "../../data/matriz/red.json";
import matrizEmpaquetada from "../../data/matriz/tiempos.json";
import type { Env } from "../env";
import { PARAMETROS } from "./parametros";
import { construirGrafo, type ArchivoRed, type Grafo, type MatrizTiempos } from "./red";

const RED = redEmpaquetada as unknown as ArchivoRed;
const MATRIZ = matrizEmpaquetada as unknown as MatrizTiempos;

let grafoCache: Grafo | null = null;

/** Grafo con la red y la matriz empaquetadas. Se arma una vez por aislado. */
export function grafoEmpaquetado(): Grafo {
  grafoCache ??= construirGrafo(RED, esMatrizValida(MATRIZ) ? MATRIZ : null);
  return grafoCache;
}

/** Grafo sin matriz (solo el respaldo). Para pruebas y para comparar. */
export function grafoSinMatriz(): Grafo {
  return construirGrafo(RED, null);
}

export function esMatrizValida(m: unknown): m is MatrizTiempos {
  if (!m || typeof m !== "object") return false;
  const x = m as Partial<MatrizTiempos>;
  const n = x.nodos?.length ?? 0;
  return (
    n > 0 &&
    Array.isArray(x.duraciones_s) &&
    x.duraciones_s.length === n &&
    Array.isArray(x.distancias_m) &&
    x.distancias_m.length === n &&
    typeof x.fuente === "string" &&
    typeof x.generado_en === "string"
  );
}

let grafoR2: { grafo: Grafo; cargado: number } | null = null;
const VIGENCIA_MS = 10 * 60 * 1000;

/**
 * Grafo para el modo actual. En replay no toca R2. En vivo lee la matriz de R2 y la guarda
 * 10 minutos en memoria.
 */
export async function cargarGrafo(env: Pick<Env, "MODO" | "ARCHIVO">): Promise<Grafo> {
  if (env.MODO === "replay") return grafoEmpaquetado();
  if (grafoR2 && Date.now() - grafoR2.cargado < VIGENCIA_MS) return grafoR2.grafo;
  try {
    const objeto = await env.ARCHIVO.get(PARAMETROS.clave_matriz);
    const matriz = objeto ? await objeto.json<unknown>() : null;
    if (esMatrizValida(matriz)) {
      grafoR2 = { grafo: construirGrafo(RED, matriz), cargado: Date.now() };
      return grafoR2.grafo;
    }
  } catch {
    // R2 no respondió: sigue con la empaquetada.
  }
  return grafoEmpaquetado();
}
