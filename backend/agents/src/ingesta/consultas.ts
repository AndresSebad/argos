// Qué se consulta en cada ronda de la ingesta. Dueño: ingesta. Puro.
// Diseño: docs/architecture/orquestador.md, flujo 2. De treg solo X (D24).
//
// - ciudad: términos de delito unidos con OR, sin lugar, más Fiscalía y Transporte Informa.
// - local: las cuentas de X del municipio y de su seguridad municipal, por comuna.
// - dirigida: el texto del especialista con los hitos de una comuna unidos con OR.

import type { SolicitudBusquedaSocial } from "../clientes/hackapi";
import { COMUNAS_ETAPA, CONFIG } from "../config";
import type { CodigoComuna, ConsultaDirigida, RondaIngesta } from "../contrato";
import type { Hito, PerfilZona } from "../perfiles/tipos";

/** Largo máximo de `query` en hack-api (SocialSearchRequest.query, max_length=200). */
export const LARGO_MAXIMO_QUERY = 200;

/**
 * Ventanas de búsqueda hacia atrás desde la hora de la ronda. Valores provisionales del
 * módulo (no hay decisión registrada). La deduplicación por URL evita repetir lo visto.
 */
export const VENTANAS_MIN = CONFIG.ingesta.ventanas_min;

/**
 * La ronda local solo consulta cuentas verificadas: una cuenta "por_verificar" puede no
 * existir y cada llamada a treg cuesta.
 */
export const SOLO_CUENTAS_VERIFICADAS: boolean = CONFIG.ingesta.solo_cuentas_verificadas;

export interface ConsultaX {
  tipo: "x";
  /** ID estable de la consulta: nombra los pasos del workflow. */
  id: string;
  solicitud: SolicitudBusquedaSocial;
  /** Comuna de la consulta (local y dirigida). Null en la ronda ciudad. */
  comuna: CodigoComuna | null;
  /** true si es una cuenta oficial del municipio o de su seguridad municipal. */
  oficial: boolean;
}

export interface ConsultaFuente {
  tipo: "fuente";
  id: string;
  fuente: "fiscalia" | "transporte";
  entrada: { since?: string | null; limit?: number };
}

export type Consulta = ConsultaX | ConsultaFuente;

export interface PedidoRonda {
  ronda: RondaIngesta;
  dirigida?: ConsultaDirigida;
  comunas?: CodigoComuna[];
}

/** Las consultas de una ronda, en orden. `t` es la hora de la ronda (ISO). */
export function consultasDeRonda(pedido: PedidoRonda, perfiles: readonly PerfilZona[], t: string): Consulta[] {
  const limite = CONFIG.ingesta.por_pagina;
  if (pedido.ronda === "ciudad") {
    const desde = restarMinutos(t, VENTANAS_MIN.ciudad);
    const fuentes: Consulta[] = CONFIG.ingesta.fuentes_ciudad.map((fuente) => ({
      tipo: "fuente",
      id: `ciudad-${fuente}`,
      fuente,
      entrada: { since: desde, limit: limite },
    }));
    return [
      {
        tipo: "x",
        id: "ciudad-x",
        solicitud: { query: unirConOr(CONFIG.terminos_ciudad), since: desde, limit: limite, sources: ["x"] },
        comuna: null,
        oficial: false,
      },
      ...fuentes,
    ];
  }

  if (pedido.ronda === "local") {
    const desde = restarMinutos(t, VENTANAS_MIN.local);
    const comunas = pedido.comunas?.length ? pedido.comunas : [...COMUNAS_ETAPA];
    const salida: Consulta[] = [];
    for (const codigo of comunas) {
      const perfil = perfiles.find((p) => p.codigo === codigo);
      for (const cuenta of perfil?.cuentas ?? []) {
        if (SOLO_CUENTAS_VERIFICADAS && cuenta.estado !== "verificada") continue;
        salida.push({
          tipo: "x",
          id: `local-${codigo}-${cuenta.usuario.toLowerCase()}`,
          solicitud: { username: cuenta.usuario, since: desde, limit: limite, sources: ["x"] },
          comuna: codigo,
          oficial: true,
        });
      }
    }
    return salida;
  }

  const d = pedido.dirigida;
  if (!d) return [];
  const perfil = perfiles.find((p) => p.codigo === d.comuna) ?? null;
  return [
    {
      tipo: "x",
      id: `dirigida-${d.especialista.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`,
      solicitud: { query: consultaDirigida(d.texto, perfil), since: d.desde, limit: limite, sources: ["x"] },
      comuna: d.comuna,
      oficial: false,
    },
  ];
}

/** Términos unidos con OR. Los de varias palabras van entre comillas. Cabe en `largo`. */
export function unirConOr(terminos: readonly string[], largo = LARGO_MAXIMO_QUERY): string {
  let salida = "";
  for (const termino of terminos) {
    const t = termino.trim();
    if (!t) continue;
    const pieza = /\s/.test(t) ? `"${t}"` : t;
    const siguiente = salida ? `${salida} OR ${pieza}` : pieza;
    if (siguiente.length > largo) break;
    salida = siguiente;
  }
  return salida;
}

/**
 * Búsqueda dirigida: "auto gris (kennedy OR "parque arauco" OR ...)". El texto no lleva lugar;
 * los hitos de la comuna van unidos con OR hasta llenar el largo máximo.
 */
export function consultaDirigida(texto: string, perfil: PerfilZona | null, largo = LARGO_MAXIMO_QUERY): string {
  const base = texto.trim().slice(0, largo);
  if (!perfil) return base;
  const espacio = largo - base.length - 3; // " (" y ")"
  const hitos = unirConOr(hitosParaBuscar(perfil), espacio);
  return hitos ? `${base} (${hitos})` : base;
}

const ORDEN_TIPO: Record<string, number> = { mall: 0, metro: 1, via: 2, barrio: 3, parque: 4, plaza: 5, calle: 9 };

/**
 * Hitos de una comuna en orden de utilidad para buscar: malls, metro, vías con más cruces,
 * barrios, parques y plazas. Las calles menores no se usan para buscar.
 */
export function hitosParaBuscar(perfil: PerfilZona): string[] {
  const cruces = new Map<string, number>();
  for (const c of perfil.cruces) {
    cruces.set(c.a, (cruces.get(c.a) ?? 0) + 1);
    cruces.set(c.b, (cruces.get(c.b) ?? 0) + 1);
  }
  const util = perfil.hitos.filter((h) => h.tipo !== "calle");
  util.sort(
    (a, b) =>
      ORDEN_TIPO[a.tipo] - ORDEN_TIPO[b.tipo] ||
      (cruces.get(b.clave) ?? 0) - (cruces.get(a.clave) ?? 0) ||
      a.clave.localeCompare(b.clave),
  );
  return [...new Set(util.map(terminoDeHito))];
}

/** Término corto con que se nombra un hito: el alias más corto sin "av". */
export function terminoDeHito(h: Hito): string {
  const sinAv = h.alias.filter((a) => !a.startsWith("av "));
  const opciones = sinAv.length ? sinAv : h.alias;
  return [...opciones].sort((a, b) => a.length - b.length || a.localeCompare(b))[0] ?? h.clave;
}

export function restarMinutos(iso: string, minutos: number): string {
  return new Date(new Date(iso).getTime() - minutos * 60_000).toISOString();
}
