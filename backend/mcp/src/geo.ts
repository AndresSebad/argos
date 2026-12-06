// Utilidades geográficas compartidas (escenario de replay e incidentes simulados).

export interface Punto {
  lng: number;
  lat: number;
}

/** Distancia en metros entre dos puntos (haversine). */
export function distanciaM(a: Punto, b: Punto): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "ÑUÑOA" -> "Ñuñoa" (los nombres de comuna de D1 vienen en mayúsculas). */
export function capitalizar(texto: string): string {
  return texto.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (l) => l.toUpperCase());
}
