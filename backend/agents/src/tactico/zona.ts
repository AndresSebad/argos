// Zona de búsqueda viva: el área que el auto puede alcanzar desde el último avistamiento.
// Con cada avistamiento nuevo se calcula desde ese punto: la zona se cierra y vuelve a crecer.

import type { Coordenada, Isocrona, Poligono, ZonaBusqueda } from "../contrato";
import type { Avistamiento } from "./avistamientos";
import { largoM, poligonoEstrella, puntoALo, recortar } from "./geo";
import { PARAMETROS } from "./parametros";
import type { ArbolCaminos, Grafo, Peso } from "./red";

/** Puntos de la red que el auto alcanza en `segundos` (incluye tramos a medias). */
export function puntosAlcanzables(grafo: Grafo, arbol: ArbolCaminos, peso: Peso, segundos: number): Coordenada[] {
  const puntos: Coordenada[] = [];
  for (const f of arbol.fuentes) {
    const largo = largoM(f.geometria);
    const hasta = f.costo_s <= segundos ? largo : f.costo_s > 0 ? (largo * segundos) / f.costo_s : 0;
    puntos.push(...recortar(f.geometria, 0, hasta));
  }
  for (const [id, t] of arbol.tiempo) {
    if (t > segundos) continue;
    puntos.push(grafo.nodos.get(id)!.coord);
    for (const a of grafo.salidas.get(id) ?? []) {
      const w = peso(a);
      if (t + w <= segundos) puntos.push(...a.geometria);
      else puntos.push(...recortar(a.geometria, 0, (largoM(a.geometria) * (segundos - t)) / w));
    }
  }
  return puntos;
}

/** Polígono alcanzable en `segundos` desde el último avistamiento. */
export function isocrona(grafo: Grafo, arbol: ArbolCaminos, peso: Peso, centro: Coordenada, segundos: number): Poligono {
  const radioMin = (segundos * (PARAMETROS.velocidad_calle_kmh / 3.6)) / PARAMETROS.tortuosidad;
  return poligonoEstrella(centro, puntosAlcanzables(grafo, arbol, peso, segundos), {
    margen_m: PARAMETROS.margen_isocrona_m,
    radio_min_m: Math.max(100, radioMin),
  });
}

export interface EntradaZona {
  grafo: Grafo;
  arbol: ArbolCaminos;
  peso: Peso;
  incidente_id: string;
  ultimo: Avistamiento;
  velocidad_kmh: number;
  /** Segundos desde el último avistamiento. */
  transcurrido_s: number;
  simulada: boolean;
}

export function zonaBusqueda(e: EntradaZona): { zona: ZonaBusqueda; area_alcanzable: Poligono } {
  const isocronas: Isocrona[] = [...PARAMETROS.isocronas_min]
    .sort((a, b) => a - b)
    .map((m) => ({ minutos: m, poligono: isocrona(e.grafo, e.arbol, e.peso, e.ultimo.coord, m * 60) }));
  const segundos = Math.min(Math.max(e.transcurrido_s, 60), PARAMETROS.max_minutos_area * 60);
  return {
    zona: {
      incidente_id: e.incidente_id,
      ultimo_avistamiento: { lat: e.ultimo.coord[1], lon: e.ultimo.coord[0], hora: e.ultimo.hora, senal_id: e.ultimo.senal_id },
      velocidad_estimada: e.velocidad_kmh,
      isocronas,
      simulada: e.simulada,
    },
    area_alcanzable: isocrona(e.grafo, e.arbol, e.peso, e.ultimo.coord, segundos),
  };
}

/** Punto de la ruta donde estaría el auto ahora (para el front y la unidad que sigue). */
export function posicionEstimada(geometria: Coordenada[], metros: number): Coordenada {
  return puntoALo(geometria, metros);
}
