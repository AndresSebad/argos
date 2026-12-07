// Niveles de autonomía según la P de Jev (D16, cerrada). Puro: se prueba en Node.
//
// | P de Jev del incidente           | Nivel            | Qué hace el sistema                        |
// | >= aviso_automatico (0,8)        | automatico       | Avisa y suma centrales solo, "no confirmado"|
// | entre 0,5 y 0,8                  | senal            | Queda como señal: no avisa solo            |
// | bajo preguntar_operador (0,5)    | revision_humana  | Una persona revisa antes de cualquier aviso|
//
// El aviso automático además exige una llamada o 2 fuentes independientes (doc 12). Lo aplica el
// supervisor (src/supervisor.ts). Mover, cortar o cerrar siempre espera a la central.

import { CONFIG } from "./config";
import type { Senal } from "./contrato";

export type NivelJev = "automatico" | "senal" | "revision_humana";

export interface UmbralesAutonomia {
  /** Desde esta P, el sistema avisa y suma centrales solo. */
  aviso_automatico: number;
  /** Bajo esta P, revisión humana. */
  revision_humana: number;
}

export const UMBRALES_AUTONOMIA: UmbralesAutonomia = {
  aviso_automatico: CONFIG.autonomia.aviso_automatico,
  revision_humana: CONFIG.autonomia.preguntar_operador,
};

/** Nivel de autonomía de una P de Jev. Sin P (o no es un número): revisión humana. */
export function nivelJev(p: number | null | undefined, u: UmbralesAutonomia = UMBRALES_AUTONOMIA): NivelJev {
  if (p == null || !Number.isFinite(p) || p < u.revision_humana) return "revision_humana";
  if (p >= u.aviso_automatico) return "automatico";
  return "senal";
}

/** Número con coma decimal ("0,80"), como se escribe en los textos. */
export function textoP(p: number): string {
  return p.toFixed(2).replace(".", ",");
}

/** Frase corta que explica el nivel, para el motivo del supervisor y la bitácora. */
export function textoNivel(nivel: NivelJev, p: number | null | undefined, u: UmbralesAutonomia = UMBRALES_AUTONOMIA): string {
  const valor = p == null || !Number.isFinite(p) ? "sin dato" : textoP(p);
  if (nivel === "automatico") return `Jev ${valor}, desde ${textoP(u.aviso_automatico)}: el sistema avisa solo, no confirmado`;
  if (nivel === "senal") {
    return `Jev ${valor}, entre ${textoP(u.revision_humana)} y ${textoP(u.aviso_automatico)}: queda como señal y no avisa solo`;
  }
  return `Jev ${valor}, bajo ${textoP(u.revision_humana)}: revisión humana`;
}

/** P de que una señal sea un hecho delictual: lo que dijo Jev o, si no hay, su confianza. */
export function pJev(s: Pick<Senal, "clasificacion" | "confianza">): number {
  return s.clasificacion?.es_delito ?? s.confianza;
}

/**
 * P de que al menos una de las fuentes independientes sea verdad. Las copias de un relato
 * (misma `fuente_raiz`) cuentan una vez, con su P más alta.
 */
export function confianzaGrupo(senales: readonly Pick<Senal, "fuente_raiz" | "clasificacion" | "confianza">[]): number {
  const porRaiz = new Map<string, number>();
  for (const s of senales) porRaiz.set(s.fuente_raiz, Math.max(porRaiz.get(s.fuente_raiz) ?? 0, pJev(s)));
  let ningunaVerdad = 1;
  for (const p of porRaiz.values()) ningunaVerdad *= 1 - Math.max(0, Math.min(1, p));
  return 1 - ningunaVerdad;
}

/** Confianza del incidente: la de sus señales unidas (`ids`), sacadas de `senales`. */
export function confianzaIncidente(
  ids: readonly string[],
  senales: readonly Pick<Senal, "id" | "fuente_raiz" | "clasificacion" | "confianza">[],
): number {
  const propias = new Set(ids);
  return confianzaGrupo(senales.filter((s) => propias.has(s.id)));
}

// ─── Mundo vivo (#37, #42, #43) ─────────────────────────────────────────────
//
// Qué hacen solos los móviles simulados y qué espera al operador. Es dato: lo leen la doc
// (docs/product/12-orquestador.md, "Mundo vivo") y test/autonomia.test.ts, que prueba cada fila
// contra el código que la cumple.
//
// | Acción                                  | Quién decide            | Dónde se cumple                                |
// | Patrullar su sector (ronda)             | solo                    | src/mundo/rondas.ts (posicionMovil)            |
// | Volver a la ronda tras atender          | solo                    | rondas.ts (vuelta), final.ts (planFinal)       |
// | La interceptora se queda en la escena   | solo                    | final.ts (planFinal), quedarseEnEscena         |
// | Liberar a la interceptora               | solo, tras escena_s     | MundoAgent.liberarEscena; el operador, antes   |
// | Despachar a un punto                    | sistema con veto (D32)  | cercana.ts y el playbook proponen; despacho.ts |
// | Re-objetivo (punto nuevo por otra ruta) | sistema con veto (D32)  | reobjetivo.ts propone; despacho.ts             |

/** Quién decide una acción del mundo vivo: el sistema solo, con ventana de veto o el operador. */
export type QuienDecide = "solo" | "operador" | "sistema_con_veto";

export type AccionMundo =
  | "ronda"
  | "volver_tras_atender"
  | "quedarse_en_escena"
  | "liberar_interceptora"
  | "despachar"
  | "reobjetivo";

export interface FilaAutonomiaMundo {
  accion: AccionMundo;
  quien: QuienDecide;
  /** Qué pasa, en palabras del operador. */
  texto: string;
  /** Dónde lo cumple el código. */
  codigo: string;
}

export const AUTONOMIA_MUNDO: readonly FilaAutonomiaMundo[] = [
  { accion: "ronda", quien: "solo", texto: "Patrullar su sector en ronda", codigo: "src/mundo/rondas.ts (posicionMovil)" },
  {
    accion: "volver_tras_atender",
    quien: "solo",
    texto: "Volver a la ronda tras atender, o tras el final si no queda en la escena (con aviso en la bitácora)",
    codigo: "src/mundo/rondas.ts (vuelta, liberarAutomatico), src/mundo/final.ts",
  },
  {
    accion: "quedarse_en_escena",
    quien: "solo",
    texto: "La interceptora (o la que capturó) se queda en la escena",
    codigo: "src/mundo/final.ts (planFinal), src/mundo/rondas.ts (quedarseEnEscena)",
  },
  {
    accion: "liberar_interceptora",
    quien: "solo",
    texto: "Liberar a la interceptora: vuelve sola a su ronda tras CONFIG.criminal.escena_s en la escena (con aviso en la bitácora); el operador puede liberarla antes",
    codigo: "MundoAgent.liberarEscena (CentralAgent.volverARonda); CentralAgent.liberarMovil si la libera el operador",
  },
  {
    accion: "despachar",
    quien: "sistema_con_veto",
    texto: "Despachar un móvil a un punto o a cortar una ruta: el sistema ejecuta tras la ventana de veto, salvo que el operador frene o cambie",
    codigo: "src/mundo/cercana.ts y el playbook proponen; src/mundo/despacho.ts mueve al confirmar",
  },
  {
    accion: "reobjetivo",
    quien: "sistema_con_veto",
    texto: "Re-objetivo: mandar la unidad a un punto nuevo porque cambió la ruta más probable. El sistema ejecuta tras la ventana de veto",
    codigo: "src/mundo/reobjetivo.ts propone; src/mundo/despacho.ts mueve al confirmar",
  },
];

/** Quién decide una acción del mundo vivo. */
export function quienDecideMundo(accion: AccionMundo): QuienDecide {
  const fila = AUTONOMIA_MUNDO.find((f) => f.accion === accion);
  if (!fila) throw new Error(`Acción del mundo vivo sin fila de autonomía: ${accion}`);
  return fila.quien;
}
