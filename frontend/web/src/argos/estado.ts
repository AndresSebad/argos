"use client";

// Estado de la página que vive fuera de React: la vista (en el hash de la URL), el nombre del
// operador (localStorage) y el reloj. Con useSyncExternalStore, sin efectos que copien estado.

import { useSyncExternalStore } from "react";

import type { CentralId } from "./tipos";

// ─── Vista: #caso=<id>&como=<central> ────────────────────────────────────────

export type Vista = { tipo: "ciudad" } | { tipo: "caso"; id: string; como: CentralId };

export function leerVista(hash: string): Vista {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const id = q.get("caso");
  if (!id) return { tipo: "ciudad" };
  return { tipo: "caso", id, como: q.get("como") || "general" };
}

export function irA(vista: Vista) {
  const hash = vista.tipo === "ciudad" ? "" : `#${new URLSearchParams({ caso: vista.id, como: vista.como })}`;
  if (hash === window.location.hash) return;
  if (hash) {
    window.location.hash = hash; // dispara hashchange
    return;
  }
  history.pushState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

function suscribirHash(avisar: () => void) {
  window.addEventListener("hashchange", avisar);
  window.addEventListener("popstate", avisar);
  return () => {
    window.removeEventListener("hashchange", avisar);
    window.removeEventListener("popstate", avisar);
  };
}

export function useHash(): string {
  return useSyncExternalStore(suscribirHash, () => window.location.hash, () => "");
}

// ─── Operador ────────────────────────────────────────────────────────────────

const CLAVE_OPERADOR = "argos.operador";
const EVENTO_OPERADOR = "argos:operador";

function leerOperador(): string {
  try {
    return localStorage.getItem(CLAVE_OPERADOR) ?? "";
  } catch {
    return "";
  }
}

export function guardarOperador(nombre: string) {
  try {
    if (nombre.trim()) localStorage.setItem(CLAVE_OPERADOR, nombre.trim().slice(0, 80));
    else localStorage.removeItem(CLAVE_OPERADOR);
  } catch {
    // Sin almacenamiento (modo privado): el nombre dura hasta recargar.
    respaldo = nombre.trim();
  }
  window.dispatchEvent(new Event(EVENTO_OPERADOR));
}
let respaldo = "";

function suscribirOperador(avisar: () => void) {
  window.addEventListener(EVENTO_OPERADOR, avisar);
  window.addEventListener("storage", avisar);
  return () => {
    window.removeEventListener(EVENTO_OPERADOR, avisar);
    window.removeEventListener("storage", avisar);
  };
}

export function useOperador(): string {
  return useSyncExternalStore(suscribirOperador, () => leerOperador() || respaldo, () => "");
}

// ─── Reloj ───────────────────────────────────────────────────────────────────

let ahora = 0;
const oyentes = new Set<() => void>();
let reloj: ReturnType<typeof setInterval> | null = null;

function suscribirReloj(avisar: () => void) {
  oyentes.add(avisar);
  if (!reloj) {
    ahora = Date.now();
    reloj = setInterval(() => {
      ahora = Date.now();
      for (const o of oyentes) o();
    }, 1_000);
  }
  return () => {
    oyentes.delete(avisar);
    if (oyentes.size === 0 && reloj) {
      clearInterval(reloj);
      reloj = null;
    }
  };
}

/** Hora actual en ms, que avanza cada segundo (para "hace 3 min" y "vence en 2:10"). */
export function useAhora(): number {
  return useSyncExternalStore(
    suscribirReloj,
    () => ahora || (ahora = Date.now()),
    () => 0,
  );
}
