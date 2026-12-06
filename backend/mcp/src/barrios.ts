// Barrios e hitos conocidos de Santiago, con un punto y un radio. Mapbox casi no tiene barrios
// en Chile (Geocoding v6 no trae "Bellavista" como barrio y ubica "Yungay" en Quinta Normal) y
// no conoce los nombres populares ("Plaza Italia" es oficialmente Plaza Baquedano). Esta lista se
// consulta antes que Mapbox.
//
// Puntos revisados contra Mapbox Search Box (diciembre 2026). Son aproximados: sirven para centrar
// el mapa y fijar el radio "cerca", no son límites oficiales. Los barrios no tienen límite legal.
//
// `comunas`: solo cuando el barrio o hito cruza el límite comunal; así las cifras de Carabineros
// se entregan para cada comuna en vez de elegir una por el punto.
// `alias`: frases completas, sin tildes y en minúscula, tal como las escribiría alguien. Un nombre
// suelto que también es una avenida o una comuna ("brasil", "italia", "estacion central") va
// solo con "barrio" delante, para no tapar la calle.

import { normalizar } from "./datos";

export interface LugarConocido {
  nombre: string;
  tipo: "barrio" | "hito";
  lng: number;
  lat: number;
  radio_m: number;
  alias: string[];
  comunas?: string[];
  /** Precisión útil para el modelo (p. ej. qué calle separa las comunas). */
  nota?: string;
}

export const LUGARES_CONOCIDOS: LugarConocido[] = [
  // ---- Centro (Santiago) ----
  {
    nombre: "Plaza Baquedano (Plaza Italia)",
    tipo: "hito",
    lng: -70.63456,
    lat: -33.43689,
    radio_m: 400,
    alias: ["plaza italia", "plaza baquedano", "baquedano", "plaza de la dignidad", "plaza dignidad"],
    comunas: ["Santiago", "Providencia"],
    nota: "Está en el límite de Santiago y Providencia.",
  },
  {
    nombre: "Barrio Bellavista",
    tipo: "barrio",
    lng: -70.63583,
    lat: -33.43278,
    radio_m: 600,
    alias: ["bellavista", "barrio bellavista", "pio nono"],
    comunas: ["Recoleta", "Providencia"],
    nota: "Pío Nono es el límite: al poniente es Recoleta, al oriente Providencia.",
  },
  { nombre: "Barrio Lastarria", tipo: "barrio", lng: -70.6405, lat: -33.4375, radio_m: 350, alias: ["lastarria", "barrio lastarria"] },
  { nombre: "Barrio Bellas Artes", tipo: "barrio", lng: -70.6438, lat: -33.4362, radio_m: 350, alias: ["barrio bellas artes", "bellas artes"] },
  { nombre: "Parque Forestal", tipo: "hito", lng: -70.6411, lat: -33.4358, radio_m: 500, alias: ["parque forestal"] },
  { nombre: "Cerro Santa Lucía", tipo: "hito", lng: -70.64417, lat: -33.44028, radio_m: 400, alias: ["cerro santa lucia", "santa lucia"] },
  {
    nombre: "Plaza de Armas de Santiago",
    tipo: "hito",
    lng: -70.6504,
    lat: -33.43797,
    radio_m: 400,
    alias: ["plaza de armas", "plaza de armas de santiago", "plaza de armas santiago"],
  },
  { nombre: "Paseo Ahumada", tipo: "hito", lng: -70.6507, lat: -33.4408, radio_m: 400, alias: ["paseo ahumada", "ahumada"] },
  {
    nombre: "Palacio de La Moneda (Barrio Cívico)",
    tipo: "hito",
    lng: -70.65386,
    lat: -33.44296,
    radio_m: 400,
    alias: ["la moneda", "palacio de la moneda", "barrio civico"],
  },
  { nombre: "Mercado Central", tipo: "hito", lng: -70.65103, lat: -33.43368, radio_m: 300, alias: ["mercado central", "mercado central de santiago"] },
  { nombre: "Barrio París-Londres", tipo: "barrio", lng: -70.64842, lat: -33.44462, radio_m: 200, alias: ["barrio paris londres", "paris londres"] },
  { nombre: "Barrio Brasil", tipo: "barrio", lng: -70.66586, lat: -33.4407, radio_m: 500, alias: ["barrio brasil", "plaza brasil"] },
  { nombre: "Barrio Concha y Toro", tipo: "barrio", lng: -70.66633, lat: -33.44602, radio_m: 200, alias: ["barrio concha y toro"] },
  { nombre: "Barrio Yungay", tipo: "barrio", lng: -70.67317, lat: -33.44128, radio_m: 600, alias: ["barrio yungay", "plaza yungay"] },
  { nombre: "Barrio República", tipo: "barrio", lng: -70.6644, lat: -33.4512, radio_m: 500, alias: ["barrio republica", "barrio universitario"] },
  { nombre: "Barrio Dieciocho", tipo: "barrio", lng: -70.6573, lat: -33.4515, radio_m: 400, alias: ["barrio dieciocho"] },
  {
    nombre: "Barrio Meiggs",
    tipo: "barrio",
    lng: -70.6772,
    lat: -33.4525,
    radio_m: 500,
    alias: ["meiggs", "barrio meiggs"],
    comunas: ["Santiago", "Estación Central"],
    nota: "Junto a Estación Central; el comercio cruza el límite comunal.",
  },
  {
    nombre: "Estación Central (estación de trenes)",
    tipo: "hito",
    lng: -70.67889,
    lat: -33.45194,
    radio_m: 400,
    alias: ["barrio estacion central", "estacion central de santiago", "estacion de trenes", "terminal estacion central"],
  },
  { nombre: "Barrio Franklin (Persa Bío Bío)", tipo: "barrio", lng: -70.6455, lat: -33.4728, radio_m: 600, alias: ["barrio franklin", "franklin", "persa bio bio", "persa biobio", "mercado franklin"] },
  { nombre: "Barrio Matta Sur", tipo: "barrio", lng: -70.6315, lat: -33.4655, radio_m: 600, alias: ["barrio matta", "matta sur", "barrio matta sur"] },
  { nombre: "Parque O'Higgins", tipo: "hito", lng: -70.66001, lat: -33.46338, radio_m: 600, alias: ["parque o'higgins", "parque ohiggins", "parque o higgins"] },

  // ---- Recoleta ----
  { nombre: "Barrio Patronato", tipo: "barrio", lng: -70.64459, lat: -33.43066, radio_m: 400, alias: ["patronato", "barrio patronato"] },
  { nombre: "La Vega Central", tipo: "hito", lng: -70.64966, lat: -33.43024, radio_m: 400, alias: ["la vega", "vega central", "la vega central"] },
  {
    nombre: "Cerro San Cristóbal (Parque Metropolitano)",
    tipo: "hito",
    lng: -70.63313,
    lat: -33.42521,
    radio_m: 800,
    alias: ["cerro san cristobal", "san cristobal", "parque metropolitano"],
    comunas: ["Providencia", "Recoleta"],
  },

  // ---- Providencia, Las Condes, Ñuñoa ----
  {
    nombre: "Barrio Italia",
    tipo: "barrio",
    lng: -70.62679,
    lat: -33.44364,
    radio_m: 500,
    alias: ["barrio italia"],
    comunas: ["Providencia", "Ñuñoa"],
  },
  { nombre: "Barrio Suecia", tipo: "barrio", lng: -70.6072, lat: -33.4208, radio_m: 300, alias: ["barrio suecia"] },
  { nombre: "Costanera Center", tipo: "hito", lng: -70.60677, lat: -33.41693, radio_m: 300, alias: ["costanera center", "mall costanera", "gran torre costanera", "torre costanera"] },
  {
    nombre: "Sanhattan (distrito financiero)",
    tipo: "barrio",
    lng: -70.6045,
    lat: -33.4142,
    radio_m: 600,
    alias: ["sanhattan", "distrito financiero"],
    comunas: ["Providencia", "Las Condes"],
  },
  { nombre: "Barrio El Golf", tipo: "barrio", lng: -70.5935, lat: -33.4145, radio_m: 500, alias: ["el golf", "barrio el golf"] },
  {
    nombre: "Universidad del Desarrollo (campus Las Condes)",
    tipo: "hito",
    lng: -70.5017,
    lat: -33.3921,
    radio_m: 500,
    // Mapbox pone "UDD" en La Florida y "Universidad del Desarrollo" también en La Reina, San Ramón
    // y Macul (fichas mal ubicadas). El campus principal está en San Carlos de Apoquindo.
    alias: ["udd", "universidad del desarrollo", "campus udd", "udd las condes", "la udd", "san carlos de apoquindo"],
  },
  { nombre: "Pueblito Los Dominicos", tipo: "hito", lng: -70.5458, lat: -33.4105, radio_m: 400, alias: ["los dominicos", "pueblito los dominicos", "parque los dominicos"] },
  { nombre: "Plaza Ñuñoa", tipo: "hito", lng: -70.5958, lat: -33.4552, radio_m: 400, alias: ["plaza nunoa", "plaza de nunoa"] },
  {
    nombre: "Plaza Egaña",
    tipo: "hito",
    lng: -70.57122,
    lat: -33.45301,
    radio_m: 400,
    alias: ["plaza egana"],
    comunas: ["Ñuñoa", "La Reina"],
    nota: "Está en el límite de Ñuñoa y La Reina.",
  },
  { nombre: "Estadio Nacional", tipo: "hito", lng: -70.61062, lat: -33.4644, radio_m: 600, alias: ["estadio nacional"] },

  // ---- Otras comunas ----
  { nombre: "Plaza de Maipú", tipo: "hito", lng: -70.75635, lat: -33.50966, radio_m: 400, alias: ["plaza de maipu", "plaza de armas de maipu", "plaza maipu"] },
  { nombre: "Plaza de Puente Alto", tipo: "hito", lng: -70.57544, lat: -33.60946, radio_m: 400, alias: ["plaza de puente alto", "plaza de armas de puente alto", "plaza puente alto"] },
  { nombre: "Mall Plaza Vespucio", tipo: "hito", lng: -70.598, lat: -33.5173, radio_m: 400, alias: ["mall plaza vespucio", "plaza vespucio"] },
];

/** "el Barrio Bellavista, Santiago" -> "BARRIO BELLAVISTA". Sin tildes, artículos ni ", Santiago/Chile". */
function clave(texto: string): string {
  return normalizar(texto)
    .replace(/[.]/g, "")
    .replace(/[’`]/g, "'")
    .replace(/,\s*(SANTIAGO|REGION METROPOLITANA|RM|CHILE)\s*$/g, "")
    .replace(/^(EN|CERCA DE|POR|EL|LA|LOS|LAS)\s+/, "")
    .replace(/^SECTOR\s+/, "BARRIO ")
    .trim();
}

const INDICE = new Map<string, LugarConocido>();
for (const l of LUGARES_CONOCIDOS) for (const a of [...l.alias, l.nombre]) INDICE.set(clave(a), l);

/**
 * Lugar conocido que nombra `texto` completo ("Barrio Bellavista", "plaza italia", "sector
 * Lastarria"). Solo calza la frase entera: "Bellavista 0550" o "Bellavista, La Florida" siguen al
 * geocodificador.
 */
export function lugarConocido(texto: string): LugarConocido | null {
  return INDICE.get(clave(texto)) ?? null;
}

/** "Están robando en la UDD!!" -> " ESTAN ROBANDO EN LA UDD ": palabras separadas por un espacio. */
const palabras = (texto: string) => ` ${normalizar(texto).replace(/[’`]/g, "'").replace(/[^A-Z0-9']+/g, " ").trim()} `;

/** Alias de todos los lugares, del más largo al más corto (gana la frase más específica). */
const MENCIONES = LUGARES_CONOCIDOS.flatMap((l) => [...l.alias, l.nombre].map((a) => ({ frase: palabras(a), lugar: l })))
  .filter((m) => m.frase.trim().length >= 3)
  .sort((a, b) => b.frase.length - a.frase.length);

/**
 * Lugar conocido que se nombra DENTRO de un texto más largo ("Están robando en la UDD",
 * "Campus UDD San Carlos de Apoquindo"), como palabras completas. A diferencia de lugarConocido no
 * exige que el texto sea solo el lugar: úsalo como último recurso y comprobando la comuna, porque
 * un alias corto ("franklin", "santa lucia") también puede ser otra cosa.
 */
export function lugarMencionado(texto: string): LugarConocido | null {
  const t = palabras(texto);
  return MENCIONES.find((m) => t.includes(m.frase))?.lugar ?? null;
}
