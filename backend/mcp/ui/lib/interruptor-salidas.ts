// Interruptor "Salidas" sobre el mapa del panel: prende y apaga la capa de lib/salidas.ts. El botón
// está en el HTML (id "interruptor-salidas", aria-pressed="false") para que se vea desde el inicio.
// Un clic en un punto abre un popup con el nombre y la fuente.
import mapboxgl from "./mapbox";
import { CAPA_SALIDAS, DATOS_SALIDAS, NOTA_SALIDAS, SALIDAS_VISIBLES_POR_DEFECTO, agregarCapaSalidas, mostrarCapaSalidas, textoSalida } from "./salidas";

let visible = SALIDAS_VISIBLES_POR_DEFECTO;
let mapaActual: mapboxgl.Map | undefined;
/** Mapas que ya tienen los eventos de la capa (sobreviven a un cambio de estilo). */
const conEventos = new WeakSet<mapboxgl.Map>();

function boton(): HTMLButtonElement | null {
  return document.getElementById("interruptor-salidas") as HTMLButtonElement | null;
}

/** Conecta el botón del HTML. Llamar una vez al cargar el panel. */
export function prepararInterruptorSalidas(): void {
  const b = boton();
  if (!b) return;
  b.setAttribute("aria-pressed", String(visible));
  b.title = `Accesos a autopista y cruces de límite comunal (${DATOS_SALIDAS.features.length} puntos).\n${NOTA_SALIDAS}`;
  b.addEventListener("click", () => {
    visible = !visible;
    b.setAttribute("aria-pressed", String(visible));
    if (mapaActual) mostrarCapaSalidas(mapaActual, visible);
  });
}

/** Dibuja la capa (con el estado actual del interruptor). Llamar en cada style.load, después de las otras capas. */
export function dibujarSalidas(mapa: mapboxgl.Map): void {
  mapaActual = mapa;
  agregarCapaSalidas(mapa, visible);
  if (conEventos.has(mapa)) return;
  conEventos.add(mapa);
  mapa.on("click", CAPA_SALIDAS, (ev) => {
    const f = ev.features?.[0];
    if (!f || f.geometry.type !== "Point") return;
    const { titulo, detalle } = textoSalida(f.properties as Parameters<typeof textoSalida>[0]);
    const cont = document.createElement("div");
    const t = document.createElement("strong");
    t.textContent = titulo;
    const d = document.createElement("div");
    d.textContent = detalle;
    cont.append(t, d);
    new mapboxgl.Popup({ offset: 8, closeButton: false, maxWidth: "260px" })
      .setLngLat(f.geometry.coordinates as [number, number])
      .setDOMContent(cont)
      .addTo(mapa);
  });
  mapa.on("mouseenter", CAPA_SALIDAS, () => (mapa.getCanvas().style.cursor = "pointer"));
  mapa.on("mouseleave", CAPA_SALIDAS, () => (mapa.getCanvas().style.cursor = ""));
}
