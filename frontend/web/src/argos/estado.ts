"use client";

// Estado de la página que vive fuera de React: la vista (en el hash de la URL) y el reloj.
// Con useSyncExternalStore, sin efectos que copien estado.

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
