// Marcado de backend/mcp/ui/lib/{marco,tarjeta}.ts adaptado a los datos del tablero.
import { detalleCalor, NIVEL_TEXTO, type IncidenteVista } from "./adaptadores";
import { horaCorta, sosafeCerca } from "./capas";
import { icono, type Icono } from "./iconos";
import type { Nivel, ReporteSosafe } from "./tipos";

export function contenidoPopup(titulo: string | HTMLElement, ...lineas: (string | Node)[]): HTMLElement {
  const cont = document.createElement("div");
  const t = typeof titulo === "string" ? document.createElement("strong") : titulo;
  if (typeof titulo === "string") t.textContent = titulo;
  cont.append(t);
  for (const linea of lineas) {
    const d = document.createElement("div");
    d.append(linea);
    cont.append(d);
  }
  return cont;
}

function tituloPopup(tipo: string, origen: Icono) {
  const titulo = document.createElement("strong");
  titulo.append(icono(origen, "popup-tipo"), tipo);
  return titulo;
}

const MENORES = new Set(["a", "al", "con", "de", "del", "el", "en", "la", "las", "los", "o", "por", "sin", "y"]);
const FECHA_REPORTE = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

function tituloTipo(tipo: string) {
  return tipo.toLowerCase().split(/(\s+)/)
    .map((p, n) => (n > 0 && MENORES.has(p) ? p : p.replace(/^\p{L}/u, (l) => l.toUpperCase())))
    .join("");
}

function tarjeta(tipo: string, origen: Icono, gravedad: Nivel, ...lineas: (string | Node)[]) {
  const cont = contenidoPopup(tituloPopup(tipo, origen), ...lineas);
  cont.className = `popup-${gravedad} popup-con-tipo`;
  return cont;
}

function textoVecino(texto: string) {
  const cita = document.createElement("q");
  cita.className = "popup-texto";
  cita.textContent = texto;
  return cita;
}

export function tarjetaSosafe(r: ReporteSosafe) {
  const lineas: (string | Node)[] = [];
  const fecha = Date.parse(r.reportado_en);
  if (Number.isFinite(fecha)) lineas.push(FECHA_REPORTE.format(fecha));
  if (r.texto) lineas.push(textoVecino(r.texto));
  return tarjeta(tituloTipo(r.tipo), "app", r.gravedad, ...lineas, `${r.fuente}, reporte de un vecino`);
}

export function tarjetaPrensa(p: { n: number; tipos: string; ultima: string }) {
  return tarjeta(p.tipos || "Hecho reciente", "prensa", "baja", detalleCalor(p));
}

const ESTADOS = { nuevo: "Nuevo", en_atencion: "En atención", cerrado: "Cerrado" } as const;

export function tarjetaIncidente(
  i: IncidenteVista & { lng: number; lat: number },
  reportes: readonly ReporteSosafe[],
  alAbrir: () => void,
) {
  const llamada = i.llamadas > 0;
  const tipo = i.tipo === "Incidente en curso" && i.estado === "cerrado" ? "Avistamiento" : i.tipo;
  const estado = [i.comuna, horaCorta(i.desde), ESTADOS[i.estado]].filter(Boolean).join(" · ");
  const fuente = llamada ? "Llamada a la central" : "Monitoreo de Argos";
  const cont = tarjeta(tituloTipo(tipo), llamada ? "llamada" : "escudo", i.nivel, estado, `Gravedad ${NIVEL_TEXTO[i.nivel].toLowerCase()} · ${fuente}`);
  const cerca = llamada ? sosafeCerca(i, reportes) : [];
  if (cerca.length) {
    const seccion = document.createElement("div");
    seccion.className = "popup-sosafe";
    const titulo = document.createElement("div");
    titulo.className = "popup-sosafe-titulo";
    titulo.append(icono("app"), "Vecinos en SoSafe, cerca");
    seccion.append(titulo);
    for (const { reporte, metros } of cerca) {
      const fila = document.createElement("div");
      fila.className = `popup-sosafe-fila popup-${reporte.gravedad}`;
      const tipo = document.createElement("span");
      tipo.className = "popup-sosafe-tipo";
      tipo.textContent = reporte.tipo;
      fila.append(tipo, ` · ${Math.round(metros / 10) * 10} m · ${horaCorta(reporte.reportado_en)}`);
      if (reporte.texto) fila.append(textoVecino(reporte.texto));
      seccion.append(fila);
    }
    cont.append(seccion);
  }
  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "popup-abrir";
  boton.textContent = "Ver caso";
  boton.addEventListener("click", alAbrir);
  cont.append(boton);
  return cont;
}
