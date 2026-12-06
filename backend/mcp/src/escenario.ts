// Escenario de la fase "durante" (modo replay). Todo es SIMULADO: unidades, eventos y textos.
// Se basa en el caso que contó Lavín: un portonazo en Las Condes, el auto huye a Vitacura
// (docs/product/05-flujo-demo.md). Coordenadas aproximadas; el límite comunal es simplificado.
// Sin nombres, RUT, teléfonos ni patentes (Ley 21.719).

export type FuerzaId = "sc-las-condes" | "sc-vitacura" | "carabineros";

export interface Punto {
  lat: number;
  lon: number;
}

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
  fuente: string;
  texto: string;
  lugar?: string; // id de lugar
}

export const LUGARES: Lugar[] = [
  { id: "kennedy-manquehue", nombre: "Av. Kennedy con Manquehue", comuna: "LAS CONDES", lat: -33.404, lon: -70.572, alias: ["kennedy con manquehue", "manquehue"] },
  { id: "kennedy-parque-arauco", nombre: "Av. Kennedy a la altura de Parque Arauco", comuna: "LAS CONDES", lat: -33.4016, lon: -70.579, alias: ["parque arauco"] },
  { id: "kennedy-vespucio", nombre: "Av. Kennedy con Américo Vespucio", comuna: "LAS CONDES", lat: -33.399, lon: -70.588, alias: ["kennedy con vespucio", "americo vespucio", "vespucio"] },
  { id: "kennedy-alonso-cordova", nombre: "Av. Kennedy con Alonso de Córdova", comuna: "VITACURA", lat: -33.3985, lon: -70.596, alias: ["alonso de cordova"] },
  { id: "bicentenario", nombre: "Costanera Norte a la altura del Parque Bicentenario", comuna: "VITACURA", lat: -33.399, lon: -70.602, alias: ["bicentenario", "costanera"] },
  { id: "apoquindo-manquehue", nombre: "Av. Apoquindo con Manquehue", comuna: "LAS CONDES", lat: -33.4155, lon: -70.568, alias: ["apoquindo con manquehue", "apoquindo"] },
];

export const CORREDORES: Corredor[] = [
  {
    id: "kennedy-poniente",
    nombre: "Av. Kennedy hacia el poniente (a Costanera Norte)",
    alias: ["kennedy", "poniente", "costanera", "oeste"],
    puntos: ["kennedy-manquehue", "kennedy-parque-arauco", "kennedy-vespucio", "kennedy-alonso-cordova", "bicentenario"],
  },
];

export const CENTRALES: Central[] = [
  { id: "sc-las-condes", nombre: "Central de monitoreo de Seguridad Ciudadana de Las Condes", fuerza: "Seguridad Ciudadana", jurisdiccion: "LAS CONDES" },
  { id: "sc-vitacura", nombre: "Central de monitoreo de Seguridad Ciudadana de Vitacura", fuerza: "Seguridad Ciudadana", jurisdiccion: "VITACURA" },
  { id: "carabineros", nombre: "Central de Carabineros del sector", fuerza: "Carabineros", jurisdiccion: "region" },
];

export const UNIDADES: Unidad[] = [
  { id: "LC-M12", fuerza: "sc-las-condes", tipo: "camioneta", jurisdiccion: "LAS CONDES", estado: "disponible", lat: -33.406, lon: -70.566 },
  { id: "LC-M07", fuerza: "sc-las-condes", tipo: "camioneta", jurisdiccion: "LAS CONDES", estado: "disponible", lat: -33.4155, lon: -70.568 },
  { id: "LC-B03", fuerza: "sc-las-condes", tipo: "motocicleta", jurisdiccion: "LAS CONDES", estado: "ocupada", lat: -33.403, lon: -70.575 },
  { id: "VI-M04", fuerza: "sc-vitacura", tipo: "camioneta", jurisdiccion: "VITACURA", estado: "disponible", lat: -33.396, lon: -70.591 },
  { id: "VI-M02", fuerza: "sc-vitacura", tipo: "camioneta", jurisdiccion: "VITACURA", estado: "disponible", lat: -33.3995, lon: -70.604 },
  { id: "CB-P1", fuerza: "carabineros", tipo: "patrulla", jurisdiccion: "region", estado: "disponible", lat: -33.41, lon: -70.575 },
  { id: "CB-P2", fuerza: "carabineros", tipo: "patrulla", jurisdiccion: "region", estado: "disponible", lat: -33.397, lon: -70.6 },
];

export const EVENTOS: EventoReplay[] = [
  {
    hora: "21:04",
    tipo: "llamada",
    fuente: "Llamada a la central de Las Condes (transcripción simulada)",
    texto:
      "Acaban de hacer un portonazo acá en Kennedy con Manquehue. Eran dos tipos, uno tenía una " +
      "pistola, la vi clarito. Se fueron en un auto gris, tipo sedán, por Kennedy hacia el " +
      "poniente, hacia Vespucio.",
    lugar: "kennedy-manquehue",
  },
  {
    hora: "21:07",
    tipo: "red_social",
    fuente: "Publicación en un grupo de vecinos de Facebook (simulada, sin autor)",
    texto: "Ojo vecinos, un auto gris pasó volando por Kennedy a la altura del Parque Arauco, casi choca.",
    lugar: "kennedy-parque-arauco",
  },
  {
    hora: "21:09",
    tipo: "posicion",
    fuente: "Cámara municipal de Las Condes (simulada)",
    texto: "Auto gris sedán pasa Américo Vespucio por Kennedy hacia el poniente, a metros del límite con Vitacura.",
    lugar: "kennedy-vespucio",
  },
];

export const ESCENARIO = {
  id: "portonazo-kennedy",
  nombre: "Portonazo en Las Condes con huida hacia Vitacura",
  fuente: {
    nombre: "Escenario simulado del equipo (modo replay)",
    nota:
      "Basado en el caso de la frontera Las Condes–Vitacura que contó Joaquín Lavín. Unidades, " +
      "eventos y textos son simulados. Coordenadas aproximadas y límite comunal simplificado.",
  },
} as const;
