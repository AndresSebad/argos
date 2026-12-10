// Bitácora «Lo que piensa Argos» del panel del caso: cómo se muestra cada línea de
// VistaCaso.pensamiento. Los textos y las horas vienen de argos-agents (la bitácora del incidente);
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

/**
 * Texto para la pantalla del caso: siglas en vez de ids de patrulla, sin ids internos
 * ("inc_…", "pro_…", "(señal sen_…)"), sin la marca «[sin respaldo]» y con tilde en «crítica».
 */
export function textoCaso(texto: string): string {
  return textoLinea(texto)
    .replace(/\[sin respaldo\]\s*/gi, "")
    .replace(/\s*\((?:señal|propuesta|incidente|consulta)?\s*(?:inc|pro|sen|evt|avi|con|hal|ing)_[\w-]+\)/gi, "")
    .replace(/\b(?:inc|pro|sen|evt|avi|con|hal|ing)_[a-z0-9_-]+\b:?\s*/gi, "")
    .replace(/\bcritica\b/g, "crítica")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/[,;:]+\./g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Frases de un texto; no corta en «Av.» ni antes de minúscula. */
function frases(texto: string): string[] {
  return texto.split(/(?<!\b(?:Av|Avda|Sta|Sto|Gral|Pdte|Dr|N)\.)(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿])/);
}

/**
 * Motivo de una propuesta para su tarjeta: sin lo que la tarjeta ya dice (llega y margen, la
 * cuenta de la ventana de veto), sin la fuente de los tiempos «(ETA: …)» y sin la marca de demo.
 */
export function motivoCaso(texto: string): string {
  return frases(textoCaso(texto).replace(/\s*\(ETA:[^)]*\)/g, ""))
    .filter((f) => !/simulad[oa]/i.test(f) && !/^Se ejecuta en \d+ s/i.test(f) && !/\(margen [^)]*\)/.test(f))
    .join(" ")
    .trim();
}

/**
 * Las líneas que se muestran en la bitácora (vienen la más nueva primero): sin repetidas (mismo
 * actor, central y texto: queda la más nueva), sin las uniones de «actualización de la misma
 * fuente» (la misma patrulla que sigue viendo el auto), un solo mensaje del playbook por segundo,
 * sin el resumen de porcentajes que repite el giro de ruta, y sin «Ninguna unidad llega antes que
 * el auto» cuando ya salió una unidad a cortar (`hayCorte`).
 */
export function lineasBitacora(lineas: readonly LineaPensamiento[], hayCorte = false): LineaPensamiento[] {
  const vistas = new Set<string>();
  const mensajes = new Set<string>();
  const salida: LineaPensamiento[] = [];
  for (const l of lineas) {
    let texto = textoCaso(l.texto);
    if (l.actor === "union" && /actualizaci[oó]n de la misma fuente/i.test(texto)) continue;
    if (l.actor === "plan" && hayCorte && /^Ninguna unidad llega antes que el auto/i.test(texto)) continue;
    if (l.actor === "rutas") texto = texto.replace(/^(Cambia la ruta más probable:[^.]*\.)\s.*$/, "$1");
    if (l.actor === "argos" && l.fuente === "Mensaje del playbook") {
      const segundo = l.hora.slice(0, 19);
      if (mensajes.has(segundo)) continue;
      mensajes.add(segundo);
    }
    const clave = `${l.actor}|${l.central ?? ""}|${texto}`;
    if (!texto || vistas.has(clave)) continue;
    vistas.add(clave);
    salida.push({ ...l, texto });
  }
  return salida;
}

