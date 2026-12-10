// Escenario de la fase "durante" (modo replay). Todo es SIMULADO: unidades, eventos y textos.
// Se basa en el caso que contó Lavín: un portonazo en Las Condes, el auto huye a Vitacura
// (docs/product/05-flujo-demo.md). Las esquinas están geocodificadas y cada punto cae en su comuna
// según los límites de la BCN (ui/geo/comunas.json); lo verifica test/durante.test.ts.
// Sin nombres, RUT, teléfonos ni patentes (Ley 21.719).
//
// El dato vive en `backend/shared/escenarios/las-condes-vitacura.json` (#15, D22): la configuración inicial del
// mundo (centrales, unidades, rondas) más el dato de la demo (lugares, corredores, eventos).
// Se valida con zod al cargar; si el JSON está mal, falla aquí, no en la tool.

import type { Punto } from "./geo";
import type { Gravedad } from "./incidentes";
import { validarEscenario, type EscenarioJson } from "./escenarios/esquema";
import JSON_ESCENARIO from "../../shared/escenarios/las-condes-vitacura.json";

export type { Punto } from "./geo";
export type FuerzaId = EscenarioJson["unidades"][number]["fuerza"];

export interface Lugar extends Punto {
  id: string;
  nombre: string;
  comuna: string;
  /** Palabras con que una persona o un modelo podría nombrarlo. */
  alias: string[];
}

export interface Unidad extends Punto {
  id: string;
  fuerza: FuerzaId;
  tipo: "camioneta" | "motocicleta" | "patrulla";
  /** Comuna donde puede actuar ("region" = sin límite comunal). */
  jurisdiccion: string;
  estado: "disponible" | "ocupada";
  /** Puntos de la ronda de patrullaje (nodos de la red). */
  ronda: string[];
}

export interface Central {
  id: FuerzaId;
  nombre: string;
  fuerza: string;
  jurisdiccion: string;
}

export interface Corredor {
  id: string;
  nombre: string;
  alias: string[];
  /** Ids de lugares en el orden en que se recorren. */
  puntos: string[];
}

export interface EventoReplay {
  hora: string; // "HH:MM"
  tipo: "llamada" | "red_social" | "posicion";
  /** Cómo se ve en el mapa (mismo contrato que los incidentes simulados). */
  titulo: string;
  gravedad: Gravedad;
  fuente: string;
  texto: string;
  lugar?: string; // id de lugar
}

const escenario = validarEscenario(JSON_ESCENARIO);

export const LUGARES: Lugar[] = escenario.lugares.map((l) => ({ ...l }));

export const CORREDORES: Corredor[] = escenario.corredores.map((c) => ({ ...c }));

export const CENTRALES: Central[] = escenario.centrales.map((c) => ({ ...c }));

export const UNIDADES: Unidad[] = escenario.unidades.map((u) => ({ ...u }));

export const EVENTOS: EventoReplay[] = escenario.eventos.map((e) => ({ ...e }));

/** La llamada en trozos con hora (opcional, para el ReplayRunner del orquestador). */
export const LLAMADA = escenario.llamada ?? null;

export const ESCENARIO = {
  id: escenario.id,
  nombre: escenario.nombre,
  descripcion: escenario.descripcion,
  /** Fecha ficticia del replay (las horas de los eventos son de Chile, UTC−3 en verano). */
  fecha: escenario.fecha,
  inicio: escenario.inicio,
  corredor: escenario.corredor,
  /** Códigos CUT de las comunas involucradas (los mismos ids de D1 y de ui/geo/comunas.json). */
  comunas: escenario.comunas as readonly number[],
  fuente: escenario.fuente,
  demo: escenario.demo,
} as const;

// ─── Helpers del replay ──────────────────────────────────────────────────────

/** Lugar por id (o undefined si no existe). */
export function lugarPorId(id: string | undefined): Lugar | undefined {
  return id ? LUGARES.find((l) => l.id === id) : undefined;
}
