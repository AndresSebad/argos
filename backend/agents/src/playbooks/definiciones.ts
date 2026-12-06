// Los playbooks: qué hace el sistema con cada tipo de incidente (tabla "Playbooks y agentes
// especialistas" de docs/product/12-orquestador.md). Dueño: playbook. Puro.
//
// Cada playbook define:
// - qué especialistas lanza (el Contradictor se suma siempre);
// - qué fuentes consultan;
// - qué hace solo y qué decide una persona;
// - qué fuerzas y centrales se suman;
// - qué audiencias reciben mensaje.

import { CONFIG, PRIORIDAD_PLAYBOOK } from "../config";
import type { Prioridad, TipoFuerza, TipoPlaybook } from "../contrato";
import type { RolEspecialista } from "../especialistas/roles";

/** Fuentes que consultan los especialistas del playbook. De treg, solo X. */
export type FuentePlaybook = "x" | "fiscalia" | "transporte" | "jev" | "matriz_tiempos" | "gps_unidades" | "expediente";

/**
 * Qué plan táctico arma el playbook:
 * - "huida": rutas probables, zona e intercepción (un vehículo que huye).
 * - "zona": solo la zona de búsqueda y sus sectores (persona o teléfono).
 * - "ninguno": sin plan de despacho (serie, robo sin urgencia).
 */
export type TipoPlan = "huida" | "zona" | "ninguno";

/** A quién se avisa solo (sin pedir permiso, con la marca "no confirmado"). */
export interface AvisoPlaybook {
  /**
   * "carabineros", "pdi", "samu" o "todas" (centrales municipales de la etapa). La vista
   * general no recibe avisos: ya ve todo y no confirma nada.
   */
  destino: "carabineros" | "pdi" | "samu" | "todas";
  /** Cuándo: siempre, solo con arma o solo si hay patente. */
  cuando: "siempre" | "arma" | "patente";
  texto: string;
}

/** Audiencias que reciben mensaje. "origen" y "vecinas" son las centrales municipales sumadas. */
export type AudienciaPlaybook = "general" | "origen" | "vecinas" | "carabineros" | "pdi";

export interface DefinicionPlaybook {
  tipo: TipoPlaybook;
  nombre: string;
  prioridad: Prioridad;
  /** Especialistas que lanza. El Contradictor se agrega siempre (ver especialistasDe). */
  especialistas: readonly RolEspecialista[];
  fuentes: readonly FuentePlaybook[];
  /** Lo que hace solo (para la ficha del caso). */
  solo: readonly string[];
  /** Lo que decide una persona (para la ficha del caso). */
  decide_persona: readonly string[];
  plan: TipoPlan;
  /** Fuerzas que se suman desde el inicio, además de la central de origen. */
  fuerzas_inicio: readonly TipoFuerza[];
  /** Con un arma, se suma Carabineros (no tiene límite comunal). */
  carabineros_si_arma: boolean;
  /** Suma todas las centrales municipales de la etapa desde el inicio. */
  todas_las_centrales: boolean;
  /** Con un arma, solo Carabineros intercepta; la seguridad municipal sigue u observa. */
  solo_carabineros_intercepta_si_arma: boolean;
  /** La seguridad municipal se aleja de la zona (disparos): solo cubre a distancia. */
  municipal_se_aleja: boolean;
  /** Información reservada: los mensajes no repiten detalles del caso. */
  reservado: boolean;
  avisos: readonly AvisoPlaybook[];
  audiencias: readonly AudienciaPlaybook[];
  /** Hallazgos solo para revisión humana: nunca se convierten en alerta automática. */
  solo_revision_humana: boolean;
}

const COMUN = {
  fuerzas_inicio: [],
  carabineros_si_arma: true,
  todas_las_centrales: false,
  solo_carabineros_intercepta_si_arma: true,
  municipal_se_aleja: false,
  reservado: false,
  solo_revision_humana: false,
} as const;

export const PLAYBOOKS: Record<TipoPlaybook, DefinicionPlaybook> = {
  robo_vehiculo: {
    ...COMUN,
    tipo: "robo_vehiculo",
    nombre: "Robo de auto / portonazo",
    prioridad: PRIORIDAD_PLAYBOOK.robo_vehiculo,
    especialistas: ["patente", "huida", "intercepcion", "serie"],
    fuentes: ["x", "jev", "matriz_tiempos", "gps_unidades", "expediente"],
    solo: ["Alerta de patente", "Cada lectura cierra la zona de búsqueda"],
    decide_persona: ["Despacho", "Si hay un arma, solo Carabineros intercepta"],
    plan: "huida",
    avisos: [
      { destino: "carabineros", cuando: "patente", texto: "Alerta de patente de un vehículo robado en huida" },
      { destino: "carabineros", cuando: "arma", texto: "Robo de vehículo con arma: Carabineros intercepta" },
    ],
    audiencias: ["general", "origen", "vecinas", "carabineros"],
  },
  robo_telefono: {
    ...COMUN,
    tipo: "robo_telefono",
    nombre: "Robo de teléfono",
    prioridad: PRIORIDAD_PLAYBOOK.robo_telefono,
    especialistas: ["ubicacion", "zona_busqueda"],
    fuentes: ["jev", "matriz_tiempos", "gps_unidades", "expediente"],
    solo: ["Usa la ubicación que comparte la víctima", "Avisa a la comuna donde está el teléfono"],
    decide_persona: ["Enviar una unidad"],
    plan: "zona",
    avisos: [],
    audiencias: ["general", "origen", "vecinas"],
  },
  disparos: {
    ...COMUN,
    tipo: "disparos",
    nombre: "Disparos",
    prioridad: PRIORIDAD_PLAYBOOK.disparos,
    especialistas: ["triangulacion", "riesgo", "redes"],
    fuentes: ["x", "jev", "gps_unidades", "expediente"],
    solo: ["Une los reportes en un punto", "Avisa a Carabineros y al SAMU", "Aleja a las unidades municipales"],
    decide_persona: ["Carabineros decide cuándo entrar"],
    plan: "zona",
    fuerzas_inicio: ["carabineros"],
    municipal_se_aleja: true,
    avisos: [
      { destino: "carabineros", cuando: "siempre", texto: "Reporte de disparos: Carabineros decide cuándo entrar" },
      { destino: "samu", cuando: "siempre", texto: "Reporte de disparos: aviso al SAMU para que esté atento" },
    ],
    audiencias: ["general", "origen", "vecinas", "carabineros"],
  },
  secuestro: {
    ...COMUN,
    tipo: "secuestro",
    nombre: "Secuestro",
    prioridad: PRIORIDAD_PLAYBOOK.secuestro,
    especialistas: ["huida", "patente", "ubicacion", "redes"],
    fuentes: ["x", "jev", "matriz_tiempos", "gps_unidades", "expediente"],
    solo: ["Alerta a todas las centrales, con Carabineros y PDI desde el inicio"],
    decide_persona: ["Todo despliegue", "La información es reservada"],
    plan: "huida",
    fuerzas_inicio: ["carabineros", "pdi"],
    todas_las_centrales: true,
    reservado: true,
    avisos: [
      { destino: "todas", cuando: "siempre", texto: "Posible secuestro en curso. Información reservada" },
      { destino: "carabineros", cuando: "siempre", texto: "Posible secuestro en curso. Información reservada" },
      { destino: "pdi", cuando: "siempre", texto: "Posible secuestro en curso. Información reservada" },
    ],
    audiencias: ["general", "origen", "vecinas", "carabineros", "pdi"],
  },
  banda: {
    ...COMUN,
    tipo: "banda",
    nombre: "Banda (serie)",
    prioridad: PRIORIDAD_PLAYBOOK.banda,
    especialistas: ["serie", "patron"],
    fuentes: ["x", "fiscalia", "jev", "expediente"],
    solo: ["Une 3 o más incidentes de distintas comunas por modus operandi y vehículo"],
    decide_persona: ["El patrullaje (prevención)"],
    plan: "ninguno",
    carabineros_si_arma: false,
    avisos: [],
    audiencias: ["general", "origen", "vecinas"],
  },
  robo_sin_urgencia: {
    ...COMUN,
    tipo: "robo_sin_urgencia",
    nombre: "Robo sin urgencia",
    prioridad: PRIORIDAD_PLAYBOOK.robo_sin_urgencia,
    especialistas: ["reventa", "serie"],
    fuentes: ["x", "fiscalia", "jev", "expediente"],
    solo: ["Busca coincidencias de reventa para revisión humana, nunca como alerta automática"],
    decide_persona: ["Si se informa a la víctima o a Fiscalía"],
    plan: "ninguno",
    carabineros_si_arma: false,
    solo_revision_humana: true,
    avisos: [],
    audiencias: ["general", "origen"],
  },
  nino_perdido: {
    ...COMUN,
    tipo: "nino_perdido",
    nombre: "Niño perdido en un mall",
    prioridad: PRIORIDAD_PLAYBOOK.nino_perdido,
    especialistas: ["sectores", "reunificacion"],
    fuentes: ["gps_unidades", "matriz_tiempos", "expediente"],
    solo: ["Asigna sectores de búsqueda y registra su avance"],
    decide_persona: ["Verificar al adulto antes de la entrega"],
    plan: "zona",
    carabineros_si_arma: false,
    reservado: true,
    avisos: [],
    audiencias: ["general", "origen", "vecinas"],
  },
  otro: {
    ...COMUN,
    tipo: "otro",
    nombre: "Otro",
    prioridad: PRIORIDAD_PLAYBOOK.otro,
    especialistas: ["ubicacion", "redes"],
    fuentes: ["x", "jev", "expediente"],
    solo: ["Investiga y actualiza el incidente"],
    decide_persona: ["Todo despliegue"],
    plan: "zona",
    avisos: [{ destino: "carabineros", cuando: "arma", texto: "Hecho con arma: aviso a Carabineros" }],
    audiencias: ["general", "origen", "vecinas", "carabineros"],
  },
};

/** El playbook de un tipo. Un tipo desconocido usa "otro". */
export function playbookDe(tipo: TipoPlaybook | string | null | undefined): DefinicionPlaybook {
  return (tipo && PLAYBOOKS[tipo as TipoPlaybook]) || PLAYBOOKS.otro;
}

/** Roles que lanza un playbook: los suyos más el Contradictor, sin repetir. */
export function especialistasDe(def: DefinicionPlaybook): RolEspecialista[] {
  return [...new Set<RolEspecialista>([...def.especialistas, "contradictor"])];
}

/**
 * Parámetros del ciclo del playbook. Valores provisionales, sin decisión registrada.
 * PENDIENTE: moverlos a CONFIG (src/config.ts) cuando el integrador lo apruebe.
 */
export const PARAMS_PLAYBOOK = CONFIG.playbook;
