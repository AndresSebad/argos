// Marco común de las tarjetas con mapa (el diseño de la vista del lugar): el mapa llena la tarjeta,
// arriba a la izquierda una pila de cajas negras (la hora y lo que el panel agregue: leyenda, línea
// de tiempo), arriba a la derecha el logo de Argos y abajo un pie negro que flota sobre el mapa,
// con un bloque blanco con el ícono (Ionicons sharp), el título y un chevrón que abre el cuerpo
// (listas, propuestas). Sobre la esquina del pie, el botón para volver al norte.
//
// Cada panel lo arma al cargar (armarMarco) dentro de su `.lienzo`, en vez de repetir el HTML:
// así las cuatro tarjetas comparten exactamente las mismas piezas. Estilos en tema.css (`.marco`).
import type mapboxgl from "./mapbox";
import { ICONOS, type Icono } from "./iconos";

// Logo del producto (60 × 40, se dibuja a 30 × 20). Reemplaza al de Mapbox: OJO, las condiciones de
// Mapbox piden mostrar su logo y la atribución; hay que devolverlos antes de un uso público.
const LOGO = `<svg class="logo" width="60" height="40" viewBox="0 0 60 40" fill="none" aria-hidden="true">
  <g clip-path="url(#logo-recorte)">
    <mask id="logo-mascara" style="mask-type:luminance" maskUnits="userSpaceOnUse" x="0" y="0" width="60" height="40"><path d="M60 0H0V40H60V0Z" fill="white"/></mask>
    <g mask="url(#logo-mascara)">
      <path d="M0 0H60V40H0V0Z" fill="black"/>
      <path d="M-0.0917969 -0.0922852H20.0928V20.092H-0.0917969V-0.0922852Z" fill="black" stroke="white"/>
      <path d="M0 20H60V40H0V20Z" fill="black" stroke="white"/>
      <path d="M10.0002 5L8.45508 9.75528L10.8327 10.5278" fill="white"/>
      <path d="M10.0005 5L11.5456 9.75528L9.16797 10.5278" fill="white"/>
      <path d="M14.7559 8.45483L9.75676 8.45666L9.75586 10.9548" fill="white"/>
      <path d="M14.7567 8.45386L10.7108 11.3937L9.24219 9.37209" fill="white"/>
      <path d="M12.9403 14.0446L11.3959 9.28979L9.01758 10.0628" fill="white"/>
      <path d="M12.9391 14.045L8.89453 11.1066L10.3645 9.0835" fill="white"/>
      <path d="M7.0625 14.045L11.1071 11.1066L9.63711 9.0835" fill="white"/>
      <path d="M7.0625 14.0446L8.60686 9.28979L10.9852 10.0628" fill="white"/>
      <path d="M5.24609 8.45386L9.29201 11.3937L10.7606 9.37209" fill="white"/>
      <path d="M5.24609 8.45483L10.2452 8.45666L10.2461 10.9548" fill="white"/>
    </g>
    <path d="M0.0917969 0.0922852H59.9072V39.908H0.0917969V0.0922852Z" stroke="white"/>
  </g>
  <defs><clipPath id="logo-recorte"><rect width="60" height="40" fill="white"/></clipPath></defs>
</svg>`;

const CHEVRON =
  '<svg class="pie-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 7.5 6 4.5l3 3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export interface OpcionesMarco {
  /** Ícono del bloque blanco del pie. */
  icono: Icono;
  /** Punto rojo latiendo junto a la hora (datos que se actualizan solos o en curso). */
  enVivo?: boolean;
  /** Texto del botón del pie cerrado y abierto (title). */
  abrir?: string;
  cerrar?: string;
}

export interface Marco {
  tarjeta: HTMLElement;
  /** Pila de cajas de arriba a la izquierda (la hora va primero). */
  arriba: HTMLElement;
  hora: HTMLElement;
  pie: HTMLElement;
  titulo: HTMLElement;
  /** Línea fija bajo el título (fuente, leyenda de lo simulado). Oculta si está vacía. */
  nota: HTMLElement;
  /** Lo que se abre con el chevrón. Se desplaza dentro del pie. */
  cuerpo: HTMLElement;
  abierto(): boolean;
  /** Abre o cierra el cuerpo (sin argumento, alterna). */
  alternar(abrir?: boolean): void;
  /** Con el cuerpo vacío no hay nada que abrir: el chevrón se esconde. */
  marcarVacio(vacio: boolean): void;
  /** Llamar cuando cambia el alto del pie (encuadres que lo esquivan). */
  alCambiar(fn: () => void): void;
}

/** Arma el marco dentro de `.lienzo` (después del `#mapa`) y marca la tarjeta con `.marco`. */
export function armarMarco(op: OpcionesMarco): Marco {
  const tarjeta = document.getElementById("tarjeta")!;
  tarjeta.classList.add("marco");
  const lienzo = tarjeta.querySelector<HTMLElement>(".lienzo")!;

  const arriba = document.createElement("div");
  arriba.className = "arriba";
  const sello = document.createElement("div");
  sello.className = "sello caja";
  if (op.enVivo) {
    const punto = document.createElement("span");
    punto.className = "en-vivo";
    punto.setAttribute("aria-hidden", "true");
    sello.append(punto);
  }
  const hora = document.createElement("span");
  hora.id = "hora";
  hora.className = "hora";
  sello.append(hora);
  arriba.append(sello);

  const pie = document.createElement("section");
  pie.id = "pie";
  pie.className = "pie caja";
  pie.innerHTML = `
    <button id="norte" type="button" class="norte" title="Volver al norte" aria-label="Volver al norte">${ICONOS.brujula}</button>
    <button id="pie-abrir" type="button" class="pie-cabeza" aria-expanded="false" aria-controls="pie-cuerpo">
      <span class="pie-icono">${ICONOS[op.icono]}</span>
      <h2 id="pie-titulo"></h2>
      ${CHEVRON}
    </button>
    <div id="pie-nota" class="pie-nota" hidden></div>
    <div id="pie-cuerpo" class="pie-cuerpo" hidden></div>`;
  lienzo.append(arriba);
  lienzo.insertAdjacentHTML("beforeend", LOGO);
  lienzo.append(pie);

  const boton = pie.querySelector<HTMLButtonElement>("#pie-abrir")!;
  const cuerpo = pie.querySelector<HTMLElement>("#pie-cuerpo")!;
  const nota = pie.querySelector<HTMLElement>("#pie-nota")!;
  const textoAbrir = op.abrir ?? "Ver el detalle";
  const textoCerrar = op.cerrar ?? "Ocultar el detalle";
  boton.title = textoAbrir;
  let abierto = false;
  const oyentes: (() => void)[] = [];
  const avisar = () => requestAnimationFrame(() => oyentes.forEach((fn) => fn()));

  const marco: Marco = {
    tarjeta,
    arriba,
    hora,
    pie,
    titulo: pie.querySelector("#pie-titulo")!,
    nota,
    cuerpo,
    abierto: () => abierto,
    alternar(abrir) {
      const vacio = tarjeta.classList.contains("cuerpo-vacio");
      abierto = vacio ? false : (abrir ?? !abierto);
      cuerpo.hidden = !abierto;
      tarjeta.classList.toggle("cuerpo-abierto", abierto);
      boton.setAttribute("aria-expanded", String(abierto));
      boton.title = abierto ? textoCerrar : textoAbrir;
      avisar();
    },
    marcarVacio(vacio) {
      tarjeta.classList.toggle("cuerpo-vacio", vacio);
      if (vacio && abierto) marco.alternar(false);
      else cuerpo.hidden = !abierto;
    },
    alCambiar(fn) {
      oyentes.push(fn);
    },
  };
  boton.addEventListener("click", () => marco.alternar());
  // La nota aparece sola cuando tiene texto.
  new MutationObserver(() => {
    nota.hidden = !nota.textContent?.trim();
    avisar();
  }).observe(nota, { childList: true, characterData: true, subtree: true });
  return marco;
}

/**
 * Opciones del mapa comunes a todas las tarjetas: sin atribución ni logo de Mapbox (los tapa el
 * marco; ver la nota del LOGO) y con gestos cooperativos para no secuestrar el scroll del chat.
 */
export const OPCIONES_MAPA = {
  attributionControl: false,
  logoPosition: "top-right",
  cooperativeGestures: true,
} as const;

/** Botón "volver al norte": la aguja sigue al norte mientras el mapa gira; al tocarlo, gira el mapa al norte. */
export function conectarNorte(mapa: mapboxgl.Map) {
  const flecha = document.querySelector<SVGElement>("#norte svg");
  const orientar = () => flecha && (flecha.style.transform = `rotate(${-45 - mapa.getBearing()}deg)`);
  orientar();
  mapa.on("rotate", orientar);
  document.getElementById("norte")!.onclick = () => mapa.easeTo({ bearing: 0, duration: menosMovimiento() ? 0 : 600 });
}

/**
 * Los popups no quedan bajo el pie ni bajo la pila de arriba: el mapa tiene su propio contexto de
 * apilado (tema.css), así que el pie los taparía. Al abrir uno (o al crecer, como cuando aparece la
 * patrulla asignada), se corre el mapa lo justo para que quepa entre la pila y el pie.
 */
export function encajarPopups(mapa: mapboxgl.Map) {
  const cont = mapa.getContainer();
  const pie = document.getElementById("pie");
  const arriba = document.querySelector<HTMLElement>(".marco .arriba");
  const encajar = (popup: HTMLElement) => {
    if (!popup.isConnected) return;
    // A mitad de un movimiento la medida engaña: se vuelve a medir al terminar.
    if (mapa.isMoving()) return void mapa.once("moveend", () => encajar(popup));
    const r = popup.getBoundingClientRect();
    const c = cont.getBoundingClientRect();
    const tope = Math.max(c.top, arriba?.getBoundingClientRect().bottom ?? c.top) + 8;
    const fondo = Math.min(c.bottom, pie?.getBoundingClientRect().top ?? c.bottom) - 8;
    // Nunca más alta que el hueco entre la pila y el pie: lo que sobra se recorre dentro del popup
    // (las fotos de SoSafe pueden alargarla).
    const contenido = popup.querySelector<HTMLElement>(".mapboxgl-popup-content");
    const hueco = Math.max(120, Math.floor(fondo - tope));
    if (contenido && contenido.style.maxHeight !== `${hueco}px`) contenido.style.maxHeight = `${hueco}px`;
    // Si no cabe entera, que se vea el principio (el título).
    let dy = 0;
    if (r.bottom > fondo) dy = Math.min(r.bottom - fondo, r.top - tope);
    else if (r.top < tope) dy = r.top - tope;
    if (Math.abs(dy) > 1) mapa.panBy([0, dy], { duration: menosMovimiento() ? 0 : 250 });
  };
  const tamanos = new ResizeObserver((entradas) => entradas.forEach((e) => encajar(e.target as HTMLElement)));
  new MutationObserver((cambios) => {
    for (const c of cambios) {
      for (const n of c.addedNodes) {
        if (n instanceof HTMLElement && n.classList.contains("mapboxgl-popup")) {
          requestAnimationFrame(() => encajar(n));
          tamanos.observe(n);
        }
      }
      for (const n of c.removedNodes) if (n instanceof HTMLElement) tamanos.unobserve(n);
    }
  }).observe(cont, { childList: true });
}

/** La persona pidió menos movimiento (prefers-reduced-motion): sin vuelos ni animaciones. */
export const menosMovimiento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Caja de texto para popups de Mapbox con el estilo del marco (negra, cuadrada, sin flecha). */
export function contenidoPopup(titulo: string, ...lineas: (string | Node)[]): HTMLElement {
  const cont = document.createElement("div");
  const t = document.createElement("strong");
  t.textContent = titulo;
  cont.append(t);
  for (const l of lineas) {
    const d = document.createElement("div");
    d.append(l);
    cont.append(d);
  }
  return cont;
}
