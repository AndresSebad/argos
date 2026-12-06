// Peticiones a Mapbox en forma canónica y su clave estable (nombre de la fixture).
// La misma petición da siempre la misma clave: coordenadas redondeadas a 5 decimales (~1 m).

import type { Coordenada } from "../tipos";

/** Perfil de Mapbox. "driving" sin tráfico en vivo: la demo no depende de la hora real. */
export type Perfil = "driving";

export type Peticion =
  | { tipo: "ruta"; perfil: Perfil; origen: Coordenada; destino: Coordenada }
  /** La ruta más rápida y las alternativas de Mapbox (alternatives=true). */
  | { tipo: "alternativas"; perfil: Perfil; origen: Coordenada; destino: Coordenada }
  | { tipo: "isocronas"; perfil: Perfil; origen: Coordenada; minutos: number[] }
  | { tipo: "matriz"; perfil: Perfil; origenes: Coordenada[]; destinos: Coordenada[] };

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const c5 = (c: Coordenada): Coordenada => [r5(c[0]), r5(c[1])];

/** La petición con las coordenadas redondeadas (lo que se pide y lo que se guarda). */
export function canonica(p: Peticion): Peticion {
  switch (p.tipo) {
    case "ruta":
      return { tipo: "ruta", perfil: p.perfil, origen: c5(p.origen), destino: c5(p.destino) };
    case "alternativas":
      return { tipo: "alternativas", perfil: p.perfil, origen: c5(p.origen), destino: c5(p.destino) };
    case "isocronas":
      return { tipo: "isocronas", perfil: p.perfil, origen: c5(p.origen), minutos: [...p.minutos] };
    case "matriz":
      return { tipo: "matriz", perfil: p.perfil, origenes: p.origenes.map(c5), destinos: p.destinos.map(c5) };
  }
}

/** FNV-1a de 32 bits con semilla, en hexadecimal. */
function fnv(texto: string, semilla: number): string {
  let h = semilla >>> 0;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Texto canónico de la petición. */
export function textoPeticion(p: Peticion): string {
  return JSON.stringify(canonica(p));
}

/** Clave estable: "<tipo>-<16 hex>". Es el nombre de la fixture. */
export function claveDe(p: Peticion): string {
  const t = textoPeticion(p);
  return `${p.tipo}-${fnv(t, 0x811c9dc5)}${fnv(t, 0x050c5d1f)}`;
}

/** Descripción corta para mensajes de error ("ruta de -70.57118,-33.39793 a ..."). */
export function describir(p: Peticion): string {
  const c = (x: Coordenada) => `${r5(x[0])},${r5(x[1])}`;
  switch (p.tipo) {
    case "ruta":
      return `ruta de ${c(p.origen)} a ${c(p.destino)}`;
    case "alternativas":
      return `rutas alternativas de ${c(p.origen)} a ${c(p.destino)}`;
    case "isocronas":
      return `isócronas de ${p.minutos.join(", ")} min desde ${c(p.origen)}`;
    case "matriz":
      return `matriz de ${p.origenes.length} origen(es) × ${p.destinos.length} destino(s), primer origen ${c(p.origenes[0] ?? [0, 0])}`;
  }
}
