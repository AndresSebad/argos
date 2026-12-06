// Bitácora «Lo que piensa Argos» del panel del caso: cómo se muestra cada línea de
// VistaCaso.pensamiento. Los textos y las horas vienen de hack-agents (la bitácora del incidente);
// aquí solo se elige el rótulo del actor, su color y la sigla de las patrullas. Puro: lo prueba
// node --test.

import { colorCentral, COLOR_SIN_CENTRAL, nombreCentral } from "./adaptadores.ts";
import type { LineaPensamiento } from "./tipos.ts";
import { siglaUnidad } from "./unidades.ts";

/** Filas visibles antes de «ver todo». */
export const FILAS_VISIBLES = 8;

const ESPECIALISTA: Record<string, string> = {
  huida: "Huida",
  intercepcion: "Intercepción",
  ubicacion: "Ubicación",
  contradictor: "Contradictor",
  serie: "Serie",
  zona_busqueda: "Zona",
  // Lo que pasa en la calle con las patrullas y el auto (MundoAgent).
  mundo: "En terreno",
};

const ROTULO: Record<Exclude<LineaPensamiento["actor"], "senal" | "especialista" | "central">, string> = {
  argos: "Argos",
  union: "Unión",
  rutas: "Rutas",
  plan: "Plan",
  supervisor: "Supervisor",
  operador: "Operador",
  sistema: "Sistema",
};

/** Rótulo del actor: «Llamada», «Huida», «Carabineros», «Operador · Las Condes»... */
export function rotuloActor(l: LineaPensamiento): string {
  if (l.actor === "senal") return /llamada/i.test(l.fuente) ? "Llamada" : "Monitoreo";
  if (l.actor === "especialista") return ESPECIALISTA[l.rol ?? ""] ?? (l.rol ? l.rol[0].toUpperCase() + l.rol.slice(1) : "Especialista");
  if (l.actor === "central") return l.central ? nombreCentral(l.central) : "Central";
  if (l.actor === "operador" && l.central) return `Operador · ${nombreCentral(l.central).replace(/^Seguridad /, "")}`;
  return ROTULO[l.actor] ?? l.actor;
}

/** Color de la marca: el de la central de la que habla la línea; los agentes, neutro. */
export function colorLinea(l: LineaPensamiento): string {
  return l.central ? colorCentral(l.central) : COLOR_SIN_CENTRAL;
}

/** Ids de patrulla ("cb-r2") → su sigla ("CAR 2"), como en el mapa. */
export function textoLinea(texto: string): string {
  return texto.replace(/\b(?:cb|pdi|lc|vi|lb|pr)-[a-z]*\d+\b/gi, (id) => siglaUnidad(id));
}

