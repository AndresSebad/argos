// Rutas inventadas para cuando no hay una grabada: trazado en escalera (como la cuadrícula de
// calles) y tiempos por distancia. Sin red ni costo. La misma petición da siempre lo mismo.
// Responde con la forma de Mapbox para que el cliente las lea igual que a las grabadas.

import { distanciaM, largoM } from "../geo";
import type { Coordenada, Polilinea } from "../tipos";
import type { Peticion } from "./clave";

/** Velocidad media en ciudad. */
const VELOCIDAD_MS = 30 / 3.6;
/** Cuánto más largo es ir por calle que en línea recta. */
const RODEO = 1.35;

/** Azar repetible a partir de un texto. */
function azarDe(semilla: string): () => number {
  let h = 2166136261;
  for (const c of semilla) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Escalera de `desde` a `hasta`: avanza por turnos en un eje y en el otro, en pasos desiguales. */
function escalera(desde: Coordenada, hasta: Coordenada, azar: () => number): Polilinea {
  const pasos = 2 + Math.floor(azar() * 3);
  const cortes = () => [...Array.from({ length: pasos - 1 }, azar).sort(), 1];
  const x = cortes();
  const y = cortes();
  const linea: Polilinea = [desde];
  let [lon, lat] = desde;
  const horizontalPrimero = azar() < 0.5;
  const sumar = (p: Coordenada) => {
    const u = linea[linea.length - 1];
    if (u[0] !== p[0] || u[1] !== p[1]) linea.push(p);
  };
  for (let i = 0; i < pasos; i++) {
    for (const horizontal of [horizontalPrimero, !horizontalPrimero]) {
      if (horizontal) lon = desde[0] + (hasta[0] - desde[0]) * x[i];
      else lat = desde[1] + (hasta[1] - desde[1]) * y[i];
      sumar([lon, lat]);
    }
  }
  sumar(hasta);
  return linea.length > 1 ? linea : [desde, hasta];
}

function rutaDe(linea: Polilinea) {
  const distance = largoM(linea);
  return { geometry: { type: "LineString", coordinates: linea }, distance, duration: distance / VELOCIDAD_MS };
}

/** La respuesta inventada de una petición. */
export function estimar(p: Peticion, clave: string): unknown {
  switch (p.tipo) {
    case "ruta":
      return { routes: [rutaDe(escalera(p.origen, p.destino, azarDe(clave)))] };
    case "alternativas": {
      const azar = azarDe(clave);
      const [a, b] = [p.origen, p.destino];
      // Las otras dos pasan por un punto a un lado del camino directo.
      const rutas = [0, 0.35, -0.35].map((lado) => {
        if (!lado) return rutaDe(escalera(a, b, azar));
        const via: Coordenada = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * lado, (a[1] + b[1]) / 2 + (b[0] - a[0]) * lado];
        return rutaDe([...escalera(a, via, azar), ...escalera(via, b, azar).slice(1)]);
      });
      return { routes: rutas.sort((x, y) => x.duration - y.duration) };
    }
    case "isocronas": {
      const [lon, lat] = p.origen;
      // El mismo borde irregular para todos los minutos: así cada contorno contiene al anterior.
      const azar = azarDe(`${lon},${lat}`);
      const borde = Array.from({ length: 24 }, () => 0.75 + azar() * 0.35);
      return {
        features: p.minutos.map((contour) => {
          const radio = (contour * 60 * VELOCIDAD_MS) / RODEO;
          const anillo: Polilinea = borde.map((f, i) => {
            const angulo = (i / borde.length) * 2 * Math.PI;
            return [lon + (Math.cos(angulo) * radio * f) / (111_320 * Math.cos((lat * Math.PI) / 180)), lat + (Math.sin(angulo) * radio * f) / 110_540];
          });
          return { properties: { contour }, geometry: { type: "Polygon", coordinates: [[...anillo, anillo[0]]] } };
        }),
      };
    }
    case "matriz": {
      const distances = p.origenes.map((o) => p.destinos.map((d) => distanciaM(o, d) * RODEO));
      return { durations: distances.map((f) => f.map((m) => m / VELOCIDAD_MS)), distances };
    }
  }
}
