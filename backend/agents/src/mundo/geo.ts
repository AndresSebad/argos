// Geometría pura para el mundo vivo (D27): distancias, rumbo, largo y simplificación de líneas.
// Los puntos van como [lon, lat] (orden GeoJSON).

export type Punto = [number, number];

/** Línea por calles con su largo en metros. En una ronda es un bucle cerrado (último = primero). */
export interface Trazado {
  largo_m: number;
  puntos: Punto[];
}

const R = 6_371_000;
const rad = (g: number) => (g * Math.PI) / 180;

/** Distancia en metros entre dos puntos (haversine). */
export function distancia(a: Punto, b: Punto): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rumbo en grados (0 = norte, 90 = este) de a hacia b. */
export function rumbo(a: Punto, b: Punto): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function largo(puntos: Punto[]): number {
  let total = 0;
  for (let i = 1; i < puntos.length; i++) total += distancia(puntos[i - 1], puntos[i]);
  return total;
}

/** Arma un trazado con el largo calculado sobre los mismos puntos. */
export function trazado(puntos: Punto[]): Trazado {
  return { largo_m: Math.round(largo(puntos) * 10) / 10, puntos };
}

/** Douglas-Peucker en metros (proyección local). Conserva el primer y el último punto. */
export function simplificar(puntos: Punto[], tolerancia_m: number): Punto[] {
  if (puntos.length <= 2) return puntos.slice();
  const lat0 = rad(puntos[0][1]);
  const xy = puntos.map(([lon, lat]) => [rad(lon) * R * Math.cos(lat0), rad(lat) * R] as const);
  const guardar = new Array<boolean>(puntos.length).fill(false);
  guardar[0] = guardar[puntos.length - 1] = true;
  const pila: [number, number][] = [[0, puntos.length - 1]];
  while (pila.length) {
    const [i, j] = pila.pop()!;
    let max = 0;
    let k = -1;
    for (let m = i + 1; m < j; m++) {
      const d = distanciaASegmento(xy[m], xy[i], xy[j]);
      if (d > max) {
        max = d;
        k = m;
      }
    }
    if (k >= 0 && max > tolerancia_m) {
      guardar[k] = true;
      pila.push([i, k], [k, j]);
    }
  }
  return puntos.filter((_, i) => guardar[i]);
}

/** Simplifica a ~tolerancia y sube la tolerancia hasta no pasar de `max` puntos. */
export function simplificarHasta(puntos: Punto[], tolerancia_m: number, max: number): Punto[] {
  let tol = tolerancia_m;
  let salida = simplificar(puntos, tol);
  while (salida.length > max) {
    tol *= 1.25;
    salida = simplificar(puntos, tol);
  }
  return salida;
}

function distanciaASegmento(p: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Punto y rumbo a `avance_m` metros desde el inicio de la línea (se acota al largo). */
export function puntoEn(t: Trazado, avance_m: number): { punto: Punto; rumbo: number } {
  const p = t.puntos;
  if (p.length === 1) return { punto: p[0], rumbo: 0 };
  let resto = Math.max(0, avance_m);
  for (let i = 1; i < p.length; i++) {
    const tramo = distancia(p[i - 1], p[i]);
    if (resto <= tramo || i === p.length - 1) {
      const f = tramo === 0 ? 0 : Math.min(1, resto / tramo);
      const punto: Punto = [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f];
      return { punto, rumbo: rumbo(p[i - 1], p[i]) };
    }
    resto -= tramo;
  }
  return { punto: p[p.length - 1], rumbo: 0 };
}

/** Metros desde el inicio de la línea hasta el punto de ella más cercano a `q`. */
export function avanceMasCercano(t: Trazado, q: Punto): number {
  const p = t.puntos;
  const lat0 = rad(q[1]);
  const aXY = (x: Punto) => [rad(x[0]) * R * Math.cos(lat0), rad(x[1]) * R] as const;
  const qxy = aXY(q);
  let mejor = Infinity;
  let avance = 0;
  let acumulado = 0;
  for (let i = 1; i < p.length; i++) {
    const a = aXY(p[i - 1]);
    const b = aXY(p[i]);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const f = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((qxy[0] - a[0]) * dx + (qxy[1] - a[1]) * dy) / l2));
    const d = Math.hypot(qxy[0] - (a[0] + f * dx), qxy[1] - (a[1] + f * dy));
    const tramo = distancia(p[i - 1], p[i]);
    if (d < mejor) {
      mejor = d;
      avance = acumulado + f * tramo;
    }
    acumulado += tramo;
  }
  return avance;
}
