// Geometría pura del plan táctico. Coordenadas [lon, lat] (orden GeoJSON), distancias en
// metros y rumbos en grados (0 = norte, 90 = oriente). Basado en backend/mcp/src/geo.ts.

import type { Coordenada, DireccionHuida, Polilinea } from "../contrato";

const R_TIERRA = 6371000;
const rad = (g: number) => (g * Math.PI) / 180;
const grados = (r: number) => (r * 180) / Math.PI;

/** Distancia en metros entre dos puntos (haversine). */
export function distanciaM(a: Coordenada, b: Coordenada): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_TIERRA * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rumbo inicial de a hacia b, en grados [0, 360). */
export function rumbo(a: Coordenada, b: Coordenada): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x =
    Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (grados(Math.atan2(y, x)) + 360) % 360;
}

/** Diferencia entre dos rumbos, de 0 a 180 grados. */
export function diferenciaAngular(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Punto a `distancia` metros desde `origen` con rumbo `grados`. */
export function destino(origen: Coordenada, rumboGrados: number, distancia: number): Coordenada {
  const d = distancia / R_TIERRA;
  const th = rad(rumboGrados);
  const la1 = rad(origen[1]);
  const lo1 = rad(origen[0]);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(th));
  const lo2 = lo1 + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [redondear(grados(lo2)), redondear(grados(la2))];
}

/** Redondea a 6 decimales (unos 10 cm): salidas estables para pruebas y replay. */
export function redondear(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

export function redondearCoord(c: Coordenada): Coordenada {
  return [redondear(c[0]), redondear(c[1])];
}

/** Rumbo de cada dirección de huida. Null si es "desconocido". */
export function rumboDeDireccion(direccion: DireccionHuida | null | undefined): number | null {
  switch (direccion) {
    case "norte":
      return 0;
    case "nororiente":
      return 45;
    case "oriente":
      return 90;
    case "suroriente":
      return 135;
    case "sur":
      return 180;
    case "surponiente":
      return 225;
    case "poniente":
      return 270;
    case "norponiente":
      return 315;
    default:
      return null;
  }
}

/** Largo de una polilínea, en metros. */
export function largoM(linea: Polilinea): number {
  let total = 0;
  for (let i = 1; i < linea.length; i++) total += distanciaM(linea[i - 1], linea[i]);
  return total;
}

/** Punto a `metros` del inicio de la polilínea (el último si se pasa del largo). */
export function puntoALo(linea: Polilinea, metros: number): Coordenada {
  if (linea.length === 0) throw new Error("polilínea vacía");
  if (metros <= 0) return linea[0];
  let resto = metros;
  for (let i = 1; i < linea.length; i++) {
    const tramo = distanciaM(linea[i - 1], linea[i]);
    if (resto <= tramo && tramo > 0) return interpolar(linea[i - 1], linea[i], resto / tramo);
    resto -= tramo;
  }
  return linea[linea.length - 1];
}

/** Parte de la polilínea entre `desde` y `hasta` metros del inicio. */
export function recortar(linea: Polilinea, desde: number, hasta: number): Polilinea {
  if (linea.length < 2 || hasta <= desde) return linea.length ? [puntoALo(linea, desde)] : [];
  const salida: Polilinea = [puntoALo(linea, desde)];
  let acumulado = 0;
  for (let i = 1; i < linea.length; i++) {
    acumulado += distanciaM(linea[i - 1], linea[i]);
    if (acumulado > desde && acumulado < hasta) salida.push(linea[i]);
  }
  salida.push(puntoALo(linea, hasta));
  return sinRepetidos(salida);
}

export function interpolar(a: Coordenada, b: Coordenada, f: number): Coordenada {
  return [redondear(a[0] + (b[0] - a[0]) * f), redondear(a[1] + (b[1] - a[1]) * f)];
}

/** Quita puntos consecutivos iguales. */
export function sinRepetidos(linea: Polilinea): Polilinea {
  const salida: Polilinea = [];
  for (const p of linea) {
    const u = salida[salida.length - 1];
    if (!u || u[0] !== p[0] || u[1] !== p[1]) salida.push(p);
  }
  return salida;
}

/** Une polilíneas seguidas, sin repetir el punto de unión. */
export function concatenar(...lineas: Polilinea[]): Polilinea {
  return sinRepetidos(lineas.flat());
}

/** Proyección de un punto sobre una polilínea: punto más cercano y metros desde el inicio. */
export function proyectar(linea: Polilinea, p: Coordenada): { punto: Coordenada; metros: number; distancia: number } {
  let mejor = { punto: linea[0], metros: 0, distancia: distanciaM(linea[0], p) };
  let acumulado = 0;
  // Plano local equirectangular: suficiente para tramos de pocos km.
  const kx = Math.cos(rad(p[1]));
  for (let i = 1; i < linea.length; i++) {
    const a = linea[i - 1];
    const b = linea[i];
    const tramo = distanciaM(a, b);
    const ax = (b[0] - a[0]) * kx;
    const ay = b[1] - a[1];
    const px = (p[0] - a[0]) * kx;
    const py = p[1] - a[1];
    const l2 = ax * ax + ay * ay;
    const f = l2 > 0 ? Math.max(0, Math.min(1, (px * ax + py * ay) / l2)) : 0;
    const q = interpolar(a, b, f);
    const d = distanciaM(q, p);
    if (d < mejor.distancia) mejor = { punto: q, metros: acumulado + tramo * f, distancia: d };
    acumulado += tramo;
  }
  return mejor;
}

/** Distancia mínima de un punto a una polilínea, en metros. */
export function distanciaALinea(linea: Polilinea, p: Coordenada): number {
  if (linea.length === 0) return Infinity;
  if (linea.length === 1) return distanciaM(linea[0], p);
  return proyectar(linea, p).distancia;
}

/** Punto dentro de un anillo (ray casting). */
export function puntoEnAnillo(p: Coordenada, anillo: Coordenada[]): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Punto dentro de un polígono GeoJSON (anillo exterior menos los huecos). */
export function puntoEnPoligono(p: Coordenada, poligono: Coordenada[][]): boolean {
  if (!poligono.length || !puntoEnAnillo(p, poligono[0])) return false;
  for (let i = 1; i < poligono.length; i++) if (puntoEnAnillo(p, poligono[i])) return false;
  return true;
}

/**
 * Polígono "estrella" alrededor de un centro: para cada rayo toma el punto más lejano que cae
 * en su sector y suma un margen. Determinista y simple; el front anima entre isócronas.
 */
export function poligonoEstrella(
  centro: Coordenada,
  puntos: Coordenada[],
  opciones: { rayos?: number; margen_m?: number; radio_min_m?: number } = {},
): Coordenada[][] {
  const rayos = opciones.rayos ?? 32;
  const margen = opciones.margen_m ?? 150;
  const radioMin = opciones.radio_min_m ?? 200;
  const paso = 360 / rayos;
  const alcance = new Array<number>(rayos).fill(radioMin);
  for (const p of puntos) {
    const d = distanciaM(centro, p);
    if (d < 1) continue;
    const i = Math.round(rumbo(centro, p) / paso) % rayos;
    alcance[i] = Math.max(alcance[i], d + margen);
  }
  // Suaviza: un rayo no baja de la mitad de sus vecinos (evita picos de un solo rayo).
  const suave = alcance.map((r, i) => Math.max(r, (alcance[(i + rayos - 1) % rayos] + alcance[(i + 1) % rayos]) / 4));
  const anillo: Coordenada[] = suave.map((r, i) => destino(centro, i * paso, r));
  anillo.push(anillo[0]);
  return [anillo];
}

/** Dirección de huida (8 rumbos) más cercana a un rumbo. */
export function direccionDeRumbo(r: number): DireccionHuida {
  const nombres: DireccionHuida[] = [
    "norte",
    "nororiente",
    "oriente",
    "suroriente",
    "sur",
    "surponiente",
    "poniente",
    "norponiente",
  ];
  return nombres[Math.round(r / 45) % 8];
}
