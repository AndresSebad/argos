// Ubica el lugar que dice una llamada: texto → [lon, lat]. Puro: sin red ni bindings.
//
// 1. Perfil de zona (src/perfiles): un cruce, una dirección o un lugar con un solo punto.
// 2. Puntos clave de la red troncal (src/tactico/troncal.ts): "Kennedy con Manquehue".
//    Sirve para los cruces a desnivel, que en OSM no comparten un nodo.
// Solo acepta un punto dentro de la comuna esperada (la de la central), si hay una.
// El LLM no decide coordenadas: solo entrega el texto del lugar.

import type { CodigoComuna, Coordenada } from "../contrato";
import { reconocedorEmpaquetado } from "../perfiles";
import { claveVia, normalizar } from "../perfiles/normalizar";
import { comunaDe } from "../tactico/comunas";
import { NODOS_TRONCAL, type NodoTroncal } from "../tactico/troncal";

export interface Ubicacion {
  coord: Coordenada;
  /** De dónde salió el punto, para citarlo. */
  fuente: "perfil_zona" | "red_troncal";
  /** Lo que se reconoció (cruce, lugar o nombre del punto clave). */
  texto: string;
}

/** Las dos vías de un cruce normalizado ("av kennedy con manquehue" → claves de vía). */
function viasDeCruce(nombre: string): [string, string] | null {
  const partes = normalizar(nombre).split(" con ");
  if (partes.length !== 2) return null;
  const a = claveVia(partes[0]);
  const b = claveVia(partes[1]);
  return a && b ? [a, b] : null;
}

/** true si el texto nombra el cruce a con b (en cualquier orden), con "con" o "esquina". */
export function nombraCruce(texto: string, a: string, b: string): boolean {
  const t = ` ${normalizar(texto).replace(/ esquina /g, " con ")} `;
  let i = t.indexOf(" con ");
  while (i >= 0) {
    // `t` empieza y termina con un espacio: los dos lados también.
    const izquierda = `${t.slice(0, i)} `;
    const derecha = t.slice(i + 4);
    const termina = (x: string) => izquierda.endsWith(` ${x} `);
    const empieza = (x: string) => derecha.startsWith(` ${x} `);
    if ((termina(a) && empieza(b)) || (termina(b) && empieza(a))) return true;
    i = t.indexOf(" con ", i + 1);
  }
  return false;
}

/** Punto clave de la red troncal que nombra el texto, o null. */
export function puntoTroncal(texto: string, nodos: readonly NodoTroncal[] = NODOS_TRONCAL): NodoTroncal | null {
  for (const nodo of nodos) {
    const vias = viasDeCruce(nodo.nombre);
    if (vias && nombraCruce(texto, vias[0], vias[1])) return nodo;
  }
  return null;
}

/**
 * Ubica `texto`. `comuna` es la comuna esperada (la de la central que atiende): un punto
 * fuera de ella no se usa. Null si no hay un punto único.
 */
export function ubicarLugar(texto: string | null | undefined, comuna: CodigoComuna | null): Ubicacion | null {
  if (!texto || !texto.trim()) return null;
  const calza = (c: Coordenada) => comuna === null || comunaDe(c) === comuna;

  const r = reconocedorEmpaquetado().reconocer(texto);
  if (r.coord && calza(r.coord)) {
    const decisiva = r.evidencia.find((e) => e.coord && e.coord[0] === r.coord![0] && e.coord[1] === r.coord![1]);
    return { coord: r.coord, fuente: "perfil_zona", texto: decisiva?.texto ?? normalizar(texto) };
  }

  const nodo = puntoTroncal(texto);
  if (nodo && calza(nodo.coord)) return { coord: nodo.coord, fuente: "red_troncal", texto: nodo.nombre };
  return null;
}
