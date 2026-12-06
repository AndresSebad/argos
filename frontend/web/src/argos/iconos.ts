// Íconos de los paneles: Ionicons, variante "sharp" (ionicons@7.4.0, dist/svg/<nombre>-sharp.svg),
// en línea porque cada panel se compila a un solo HTML. Nada de emojis: los íconos van siempre
// como SVG de esta familia, en el color del texto (fill: currentColor).

const svg = (cuerpo: string) => `<svg viewBox="0 0 512 512" aria-hidden="true" fill="currentColor">${cuerpo}</svg>`;

export const ICONOS = {
  /** Incidentes (lugar y ciudad). */
  escudo: svg(
    '<path d="M256 32C174 69.06 121.38 86.46 32 96c0 77.59 5.27 133.36 25.29 184.51a348.86 348.86 0 0071.43 112.41c49.6 52.66 104.17 80.4 127.28 87.08 23.11-6.68 77.68-34.42 127.28-87.08a348.86 348.86 0 0071.43-112.41C474.73 229.36 480 173.59 480 96c-89.38-9.54-142-26.94-224-64z"/>',
  ),
  /** Llamada real a la central. */
  llamada: svg(
    '<path d="M478.94 370.14c-5.22-5.56-23.65-22-57.53-43.75-34.13-21.94-59.3-35.62-66.52-38.81a3.83 3.83 0 00-3.92.49c-11.63 9.07-31.21 25.73-32.26 26.63-6.78 5.81-6.78 5.81-12.33 4-9.76-3.2-40.08-19.3-66.5-45.78s-43.35-57.55-46.55-67.3c-1.83-5.56-1.83-5.56 4-12.34.9-1.05 17.57-20.63 26.64-32.25a3.83 3.83 0 00.49-3.92c-3.19-7.23-16.87-32.39-38.81-66.52-21.78-33.87-38.2-52.3-43.76-57.52a3.9 3.9 0 00-3.89-.87 322.35 322.35 0 00-56 25.45A338 338 0 0033.35 92a3.83 3.83 0 00-1.26 3.74c2.09 9.74 12.08 50.4 43.08 106.72 31.63 57.48 53.55 86.93 100 133.22S252 405.21 309.54 436.84c56.32 31 97 41 106.72 43.07a3.86 3.86 0 003.75-1.26A337.73 337.73 0 00454.35 430a322.7 322.7 0 0025.45-56 3.9 3.9 0 00-.86-3.86z"/>',
  ),
  /** Publicado en prensa o redes (sin verificar). */
  prensa: svg(
    '<path d="M468 112h-52v304a32 32 0 0032 32 32 32 0 0032-32V124a12 12 0 00-12-12z"/><path d="M431.15 477.75A64.11 64.11 0 01384 416V44a12 12 0 00-12-12H44a12 12 0 00-12 12v380a56 56 0 0056 56h342.85a1.14 1.14 0 00.3-2.25zM96 208v-96h96v96zm224 192H96v-32h224zm0-64H96v-32h224zm0-64H96v-32h224zm0-64h-96v-32h96zm0-64h-96v-32h96z"/>',
  ),
  /** Reporte de un vecino en la app SoSafe (phone-portrait-sharp). */
  app: svg('<path d="M382 0H130a18 18 0 00-18 18v476a18 18 0 0018 18h252a18 18 0 0018-18V18a18 18 0 00-18-18zM148 448V64h216v384z"/>'),
  /** Patrullas. */
  auto: svg(
    '<path d="M447.68 220.78a16.44 16.44 0 00-1-3.1l-48-112A16 16 0 00384 96H128a16 16 0 00-14.71 9.7l-48 112a16.44 16.44 0 00-1 3.1A16.15 16.15 0 0064 224v184a8 8 0 008 8h32a8 8 0 008-8v-24h288v24a8 8 0 008 8h32a8 8 0 008-8V224a16.15 16.15 0 00-.32-3.22zM144 320a32 32 0 1132-32 32 32 0 01-32 32zm224 0a32 32 0 1132-32 32 32 0 01-32 32zM104.26 208l34.29-80h234.9l34.29 80z"/>',
  ),
  /** El caso: rutas probables de huida. */
  rutas: svg(
    '<path d="M352 96a64 64 0 00-58.86 89.11l-101.14 88V151.39a64 64 0 10-64 0v209.22a64 64 0 1064 0V358l154.25-134.27c1.9.17 3.81.27 5.75.27a64 64 0 000-128zM160 64a32 32 0 11-32 32 32 32 0 0132-32zm0 384a32 32 0 1132-32 32 32 0 01-32 32zm192-256a32 32 0 1132-32 32 32 0 01-32 32z"/>',
  ),
  /** Semáforo de comunas (cifras de Carabineros). */
  cifras: svg(
    '<path d="M128 496H48V304h80zM352 496h-80V208h80zM464 496h-80V96h80zM240 496h-80V16h80z"/>',
  ),
  /** Volver al norte (compass-sharp). */
  brujula: svg(
    '<circle cx="256" cy="256" r="24"/><path d="M256 48C141.31 48 48 141.31 48 256s93.31 208 208 208 208-93.31 208-208S370.69 48 256 48zm48 256l-160 64 64-160 160-64z"/>',
  ),
  /** Asignación automática de patrullas (flash-sharp). */
  /**
   * Asignación automática. Ionicons no tiene un robot: este se dibujó a mano con el mismo trazo
   * "sharp" (formas rectas y rellenas, 512×512).
   */
  robot: svg(
    '<path fill-rule="evenodd" d="M232 40h48v48h-12v40h164v288H80V128h164V88h-12zM160 208v64h64v-64zm128 0v64h64v-64zM176 320v32h160v-32zM32 224h32v96H32zm416 0h32v96h-32z"/>',
  ),
  confirmar: '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="44" d="M416 128L192 384l-96-96"/></svg>',
  cambiar:
    '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="32" d="M304 48l112 112-112 112M398.87 160H96M208 464L96 352l112-112M114 352h302"/></svg>',
  frenar:
    '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="10" stroke-width="40" d="M192 128h128v256H192z"/></svg>',
} as const;

export type Icono = keyof typeof ICONOS;

/** Un `<span>` con el ícono dentro, para mezclar con texto en listas y popups. */
export function icono(nombre: Icono, clase = "icono"): HTMLSpanElement {
  const s = document.createElement("span");
  s.className = clase;
  s.innerHTML = ICONOS[nombre];
  return s;
}
