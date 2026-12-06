// Red troncal de la primera etapa: puntos clave (cruces de vías principales) y las vías que los
// unen. Es la definición que usa scripts/matriz.ts para pedir a OSRM los tiempos y la forma de
// cada tramo. La red es configuración, no lógica: para sumar una comuna se agregan sus puntos.
//
// Las coordenadas son aproximadas: el script las ajusta a la calle más cercana (OSRM nearest) y
// calcula su comuna con los límites de la BCN. Algunas salen de las maniobras de OSRM.

import type { Coordenada } from "../contrato";

export type TipoVia = "autopista" | "avenida" | "calle";

export interface NodoTroncal {
  id: string;
  nombre: string;
  /** [lon, lat] aproximado. */
  coord: Coordenada;
}

export interface AristaTroncal {
  desde: string;
  hasta: string;
  /** Nombre de la vía. */
  via: string;
  tipo: TipoVia;
}

export const NODOS_TRONCAL: NodoTroncal[] = [
  // Eje Kennedy y Costanera Norte
  { id: "kennedy-las-condes", nombre: "Av. Kennedy con Av. Las Condes", coord: [-70.53201, -33.38195] },
  { id: "kennedy-manquehue", nombre: "Av. Kennedy con Manquehue", coord: [-70.57118, -33.39793] },
  { id: "kennedy-parque-arauco", nombre: "Av. Kennedy a la altura de Parque Arauco", coord: [-70.577657, -33.400212] },
  { id: "kennedy-alonso-cordova", nombre: "Av. Kennedy con Alonso de Córdova", coord: [-70.58448, -33.40348] },
  { id: "kennedy-vespucio", nombre: "Av. Kennedy con Américo Vespucio", coord: [-70.5885, -33.4046] },
  { id: "kennedy-los-conquistadores", nombre: "Av. Kennedy con Los Conquistadores", coord: [-70.60367, -33.40827] },
  { id: "costanera-tobalaba", nombre: "Costanera Norte a la altura de Tobalaba", coord: [-70.60705, -33.41184] },
  { id: "costanera-salida-providencia", nombre: "Costanera Norte, salida Los Conquistadores", coord: [-70.617847, -33.422129] },
  // Av. Vitacura, Manquehue Norte y Av. Santa María
  { id: "alonso-cordova-vitacura", nombre: "Alonso de Córdova con Av. Vitacura", coord: [-70.59404, -33.40195] },
  { id: "vitacura-los-conquistadores", nombre: "Av. Vitacura con Los Conquistadores", coord: [-70.60042, -33.40772] },
  { id: "vitacura-tajamar", nombre: "Av. Vitacura con Av. Tajamar", coord: [-70.60484, -33.41697] },
  { id: "vitacura-vespucio", nombre: "Av. Vitacura con Américo Vespucio", coord: [-70.596497, -33.404203] },
  { id: "manquehue-juan-xxiii", nombre: "Manquehue Norte con Juan XXIII", coord: [-70.57225, -33.39097] },
  { id: "vitacura-oriente", nombre: "Av. Vitacura, sector oriente", coord: [-70.537, -33.38] },
  { id: "santa-maria-pasteur", nombre: "Av. Santa María con Luis Pasteur", coord: [-70.56875, -33.37706] },
  { id: "costanera-santa-maria", nombre: "Costanera Norte, acceso Santa María", coord: [-70.55596, -33.37594] },
  // Lo Barnechea
  { id: "las-condes-san-francisco", nombre: "Av. Las Condes con Nueva Las Condes", coord: [-70.51892, -33.37333] },
  { id: "costanera-la-dehesa", nombre: "Costanera Norte, salida La Dehesa", coord: [-70.51435, -33.36615] },
  { id: "la-dehesa-el-rodeo", nombre: "Av. La Dehesa con El Rodeo", coord: [-70.51849, -33.35282] },
  // Av. Apoquindo
  { id: "apoquindo-tobalaba", nombre: "Av. Apoquindo con Tobalaba", coord: [-70.60129, -33.417983] },
  { id: "apoquindo-vespucio", nombre: "Av. Apoquindo con Américo Vespucio (Escuela Militar)", coord: [-70.58415, -33.414001] },
  { id: "apoquindo-manquehue", nombre: "Av. Apoquindo con Manquehue", coord: [-70.56728, -33.40872] },
  { id: "apoquindo-magallanes", nombre: "Av. Apoquindo con Hernando de Magallanes", coord: [-70.555896, -33.407975] },
  { id: "apoquindo-oriente", nombre: "Av. Apoquindo con Patagonia", coord: [-70.54517, -33.40794] },
  // Américo Vespucio
  { id: "vespucio-oriente-sur", nombre: "Vespucio Oriente, salida Av. Ossa", coord: [-70.57491, -33.42955] },
  { id: "vespucio-norte", nombre: "Américo Vespucio con El Salto", coord: [-70.62343, -33.39456] },
  // Providencia
  { id: "providencia-pedro-valdivia", nombre: "Av. Providencia con Pedro de Valdivia", coord: [-70.614, -33.4247] },
  { id: "providencia-salvador", nombre: "Av. Providencia con Del Arzobispo", coord: [-70.62532, -33.4324] },
  { id: "plaza-italia", nombre: "Plaza Baquedano", coord: [-70.63451, -33.43718] },
  { id: "los-leones-eliodoro", nombre: "Los Leones con Eliodoro Yáñez", coord: [-70.60271, -33.42998] },
  { id: "suecia-diego-almagro", nombre: "Av. Suecia con Diego de Almagro", coord: [-70.60139, -33.44279] },
];

export const ARISTAS_TRONCAL: AristaTroncal[] = [
  // Kennedy y Costanera Norte
  { desde: "kennedy-las-condes", hasta: "kennedy-manquehue", via: "Av. Presidente Kennedy", tipo: "autopista" },
  { desde: "kennedy-manquehue", hasta: "kennedy-parque-arauco", via: "Av. Presidente Kennedy", tipo: "autopista" },
  { desde: "kennedy-parque-arauco", hasta: "kennedy-alonso-cordova", via: "Av. Presidente Kennedy", tipo: "autopista" },
  { desde: "kennedy-alonso-cordova", hasta: "kennedy-vespucio", via: "Av. Presidente Kennedy", tipo: "autopista" },
  { desde: "kennedy-vespucio", hasta: "kennedy-los-conquistadores", via: "Av. Presidente Kennedy", tipo: "autopista" },
  { desde: "kennedy-los-conquistadores", hasta: "costanera-tobalaba", via: "Costanera Norte", tipo: "autopista" },
  { desde: "costanera-tobalaba", hasta: "costanera-salida-providencia", via: "Costanera Norte", tipo: "autopista" },
  { desde: "costanera-salida-providencia", hasta: "providencia-salvador", via: "Los Conquistadores y Bellavista", tipo: "calle" },
  { desde: "costanera-santa-maria", hasta: "costanera-la-dehesa", via: "Costanera Norte", tipo: "autopista" },
  // Alonso de Córdova y Av. Vitacura
  { desde: "kennedy-alonso-cordova", hasta: "alonso-cordova-vitacura", via: "Alonso de Córdova", tipo: "avenida" },
  { desde: "alonso-cordova-vitacura", hasta: "vitacura-vespucio", via: "Av. Vitacura", tipo: "avenida" },
  { desde: "vitacura-vespucio", hasta: "vitacura-los-conquistadores", via: "Av. Vitacura", tipo: "avenida" },
  { desde: "vitacura-los-conquistadores", hasta: "vitacura-tajamar", via: "Av. Vitacura", tipo: "avenida" },
  { desde: "vitacura-los-conquistadores", hasta: "kennedy-los-conquistadores", via: "Los Conquistadores", tipo: "calle" },
  { desde: "alonso-cordova-vitacura", hasta: "manquehue-juan-xxiii", via: "Av. Vitacura", tipo: "avenida" },
  { desde: "manquehue-juan-xxiii", hasta: "vitacura-oriente", via: "Av. Vitacura", tipo: "avenida" },
  { desde: "vitacura-oriente", hasta: "kennedy-las-condes", via: "Av. Vitacura", tipo: "avenida" },
  { desde: "vitacura-tajamar", hasta: "apoquindo-tobalaba", via: "Av. Tajamar", tipo: "avenida" },
  { desde: "vitacura-tajamar", hasta: "costanera-tobalaba", via: "Av. Tajamar", tipo: "avenida" },
  // Manquehue y Santa María
  { desde: "kennedy-manquehue", hasta: "manquehue-juan-xxiii", via: "Av. Manquehue Norte", tipo: "avenida" },
  { desde: "kennedy-manquehue", hasta: "apoquindo-manquehue", via: "Av. Manquehue", tipo: "avenida" },
  { desde: "manquehue-juan-xxiii", hasta: "santa-maria-pasteur", via: "Juan XXIII y Luis Pasteur", tipo: "avenida" },
  { desde: "santa-maria-pasteur", hasta: "costanera-santa-maria", via: "Av. Santa María", tipo: "avenida" },
  // Lo Barnechea
  { desde: "kennedy-las-condes", hasta: "las-condes-san-francisco", via: "Av. Las Condes", tipo: "avenida" },
  { desde: "las-condes-san-francisco", hasta: "costanera-la-dehesa", via: "Av. Las Condes", tipo: "avenida" },
  { desde: "costanera-la-dehesa", hasta: "la-dehesa-el-rodeo", via: "Av. La Dehesa", tipo: "avenida" },
  // Apoquindo
  { desde: "apoquindo-tobalaba", hasta: "apoquindo-vespucio", via: "Av. Apoquindo", tipo: "avenida" },
  { desde: "apoquindo-vespucio", hasta: "apoquindo-manquehue", via: "Av. Apoquindo", tipo: "avenida" },
  { desde: "apoquindo-manquehue", hasta: "apoquindo-magallanes", via: "Av. Apoquindo", tipo: "avenida" },
  { desde: "apoquindo-magallanes", hasta: "apoquindo-oriente", via: "Av. Apoquindo", tipo: "avenida" },
  { desde: "apoquindo-oriente", hasta: "kennedy-las-condes", via: "Padre Hurtado y Av. Las Condes", tipo: "avenida" },
  // Américo Vespucio
  { desde: "apoquindo-vespucio", hasta: "kennedy-vespucio", via: "Américo Vespucio", tipo: "autopista" },
  { desde: "kennedy-vespucio", hasta: "vitacura-vespucio", via: "Américo Vespucio", tipo: "autopista" },
  { desde: "vitacura-vespucio", hasta: "vespucio-norte", via: "Américo Vespucio", tipo: "autopista" },
  { desde: "apoquindo-vespucio", hasta: "vespucio-oriente-sur", via: "Vespucio Oriente", tipo: "autopista" },
  // Providencia
  { desde: "apoquindo-tobalaba", hasta: "providencia-pedro-valdivia", via: "Av. Providencia", tipo: "avenida" },
  { desde: "providencia-pedro-valdivia", hasta: "providencia-salvador", via: "Av. Providencia", tipo: "avenida" },
  { desde: "providencia-salvador", hasta: "plaza-italia", via: "Av. Providencia", tipo: "avenida" },
  { desde: "apoquindo-tobalaba", hasta: "los-leones-eliodoro", via: "Av. Holanda y Los Leones", tipo: "avenida" },
  { desde: "providencia-pedro-valdivia", hasta: "los-leones-eliodoro", via: "Eliodoro Yáñez", tipo: "calle" },
  { desde: "los-leones-eliodoro", hasta: "suecia-diego-almagro", via: "Av. Los Leones y Av. Suecia", tipo: "avenida" },
];
