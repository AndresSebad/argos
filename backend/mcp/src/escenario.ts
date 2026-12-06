// Escenario de la fase "durante" (modo replay). Todo es SIMULADO: unidades, eventos y textos.
// Se basa en el caso que contó Lavín: un portonazo en Las Condes, el auto huye a Vitacura
// (docs/product/05-flujo-demo.md). Las esquinas están geocodificadas y cada punto cae en su comuna
// según los límites de la BCN (ui/geo/comunas.json); lo verifica test/durante.test.ts.
// Sin nombres, RUT, teléfonos ni patentes (Ley 21.719).

export type FuerzaId = "sc-las-condes" | "sc-vitacura" | "carabineros";

import type { Punto } from "./geo";
import type { Gravedad } from "./simulado";
export type { Punto } from "./geo";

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

// Esquinas geocodificadas con ubicar_lugar (Mapbox). Av. Kennedy es el límite entre Las Condes
// (sur) y Vitacura (norte): la huida cruza al subir por Alonso de Córdova.
export const LUGARES: Lugar[] = [
  { id: "kennedy-manquehue", nombre: "Av. Kennedy con Manquehue", comuna: "LAS CONDES", lng: -70.57118, lat: -33.39793, alias: ["kennedy con manquehue", "manquehue"] },
  { id: "kennedy-parque-arauco", nombre: "Av. Kennedy a la altura de Parque Arauco", comuna: "LAS CONDES", lng: -70.57817, lat: -33.40223, alias: ["parque arauco", "kennedy 5413"] },
  { id: "kennedy-alonso-cordova", nombre: "Av. Kennedy con Alonso de Córdova", comuna: "LAS CONDES", lng: -70.58448, lat: -33.40348, alias: ["kennedy con alonso de cordova", "alonso de cordova con kennedy"] },
  { id: "alonso-cordova-vitacura", nombre: "Alonso de Córdova con Av. Vitacura", comuna: "VITACURA", lng: -70.59404, lat: -33.40195, alias: ["alonso de cordova con vitacura", "vitacura con alonso de cordova"] },
  { id: "vitacura-3600", nombre: "Av. Vitacura a la altura del 3600", comuna: "VITACURA", lng: -70.59565, lat: -33.40307, alias: ["vitacura 3600"] },
  { id: "apoquindo-manquehue", nombre: "Av. Apoquindo con Manquehue", comuna: "LAS CONDES", lng: -70.56728, lat: -33.40872, alias: ["apoquindo con manquehue", "apoquindo"] },
];

export const CORREDORES: Corredor[] = [
  {
    id: "kennedy-poniente",
    nombre: "Av. Kennedy al poniente y Alonso de Córdova hacia Av. Vitacura",
    alias: ["kennedy", "poniente", "alonso de cordova", "oeste"],
    puntos: ["kennedy-manquehue", "kennedy-parque-arauco", "kennedy-alonso-cordova", "alonso-cordova-vitacura", "vitacura-3600"],
  },
];

export const CENTRALES: Central[] = [
  { id: "sc-las-condes", nombre: "Central de monitoreo de Seguridad Ciudadana de Las Condes", fuerza: "Seguridad Ciudadana", jurisdiccion: "LAS CONDES" },
  { id: "sc-vitacura", nombre: "Central de monitoreo de Seguridad Ciudadana de Vitacura", fuerza: "Seguridad Ciudadana", jurisdiccion: "VITACURA" },
  { id: "carabineros", nombre: "Central de Carabineros del sector", fuerza: "Carabineros", jurisdiccion: "region" },
];

export const UNIDADES: Unidad[] = [
  { id: "LC-M12", fuerza: "sc-las-condes", tipo: "camioneta", jurisdiccion: "LAS CONDES", estado: "disponible", lng: -70.5685, lat: -33.401 },
  { id: "LC-M07", fuerza: "sc-las-condes", tipo: "camioneta", jurisdiccion: "LAS CONDES", estado: "disponible", lng: -70.56728, lat: -33.40872 },
  { id: "LC-B03", fuerza: "sc-las-condes", tipo: "motocicleta", jurisdiccion: "LAS CONDES", estado: "ocupada", lng: -70.575, lat: -33.405 },
  { id: "VI-M04", fuerza: "sc-vitacura", tipo: "camioneta", jurisdiccion: "VITACURA", estado: "disponible", lng: -70.58336, lat: -33.39721 },
  { id: "VI-M02", fuerza: "sc-vitacura", tipo: "camioneta", jurisdiccion: "VITACURA", estado: "disponible", lng: -70.5985, lat: -33.4005 },
  { id: "CB-P1", fuerza: "carabineros", tipo: "patrulla", jurisdiccion: "region", estado: "disponible", lng: -70.575, lat: -33.41 },
  { id: "CB-P2", fuerza: "carabineros", tipo: "patrulla", jurisdiccion: "region", estado: "disponible", lng: -70.59, lat: -33.398 },
];

export const EVENTOS: EventoReplay[] = [
  {
    hora: "21:04",
    tipo: "llamada",
    titulo: "Portonazo con arma a la vista",
    gravedad: "critica",
    fuente: "Llamada a la central de Las Condes (transcripción simulada)",
    texto:
      "Acaban de hacer un portonazo acá en Kennedy con Manquehue. Eran dos tipos, uno tenía una " +
      "pistola, la vi clarito. Se fueron en un auto gris, tipo sedán, por Kennedy hacia el " +
      "poniente.",
    lugar: "kennedy-manquehue",
  },
  {
    hora: "21:07",
    tipo: "red_social",
    titulo: "Aviso vecinal: auto gris a alta velocidad",
    gravedad: "media",
    fuente: "Publicación en un grupo de vecinos de Facebook (simulada, sin autor)",
    texto: "Ojo vecinos, un auto gris pasó volando por Kennedy a la altura del Parque Arauco, casi choca.",
    lugar: "kennedy-parque-arauco",
  },
  {
    hora: "21:09",
    tipo: "posicion",
    titulo: "Cámara: auto gris dobla hacia Vitacura",
    gravedad: "alta",
    fuente: "Cámara municipal de Las Condes (simulada)",
    texto: "Auto gris sedán dobla en Kennedy con Alonso de Córdova hacia el norte, entrando a Vitacura.",
    lugar: "kennedy-alonso-cordova",
  },
];

export const ESCENARIO = {
  id: "portonazo-kennedy",
  nombre: "Portonazo en Las Condes con huida hacia Vitacura",
  /** Fecha ficticia del replay (las horas de los eventos son de Chile, UTC−3 en verano). */
  fecha: "2026-12-05",
  corredor: "kennedy-poniente",
  /** Códigos CUT de las comunas involucradas (los mismos ids de D1 y de ui/geo/comunas.json). */
  comunas: [13114, 13132],
  fuente: {
    nombre: "Escenario simulado del equipo (modo replay)",
    nota:
      "Basado en el caso de la frontera Las Condes–Vitacura que contó Joaquín Lavín. Unidades, " +
      "eventos y textos son simulados. Esquinas reales; posiciones de unidades inventadas.",
  },
} as const;
