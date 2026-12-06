import { describe, expect, it } from "vitest";
import comunas from "../../../mcp/ui/geo/comunas.json";
import { ARCHIVO_SALIDAS, salidasCandidatas, salidasGeoJSON } from "./index";

type Coordenada = [number, number];

const M_LAT = 110_950;
const M_LON = 110_950 * Math.cos((-33.42 * Math.PI) / 180);

function distanciaSegmentoM(p: Coordenada, a: Coordenada, b: Coordenada): number {
  const [px, py] = [(p[0] - a[0]) * M_LON, (p[1] - a[1]) * M_LAT];
  const [bx, by] = [(b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT];
  const l2 = bx * bx + by * by;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / l2));
  return Math.hypot(px - t * bx, py - t * by);
}

/** Anillos de todos los límites comunales DPA. */
const ANILLOS: Coordenada[][] = (
  comunas as { features: { geometry: { type: string; coordinates: unknown } }[] }
).features.flatMap((f) =>
  f.geometry.type === "Polygon"
    ? (f.geometry.coordinates as Coordenada[][])
    : (f.geometry.coordinates as Coordenada[][][]).flat(),
);

function distanciaALimiteM(p: Coordenada): number {
  let d = Infinity;
  for (const anillo of ANILLOS) {
    for (let i = 1; i < anillo.length; i++) d = Math.min(d, distanciaSegmentoM(p, anillo[i - 1], anillo[i]));
  }
  return d;
}

describe("salidas candidatas", () => {
  const salidas = ARCHIVO_SALIDAS.salidas;

  it("tiene entre 15 y 40 salidas, con id único", () => {
    expect(salidas.length).toBeGreaterThanOrEqual(15);
    expect(salidas.length).toBeLessThanOrEqual(40);
    expect(new Set(salidas.map((s) => s.id)).size).toBe(salidas.length);
  });

  it("tiene salidas de los dos tipos", () => {
    expect(salidasCandidatas({ tipo: "autopista" }).length).toBeGreaterThan(0);
    expect(salidasCandidatas({ tipo: "limite" }).length).toBeGreaterThan(0);
  });

  it("todas tienen fuente, nombre y coordenadas en Santiago", () => {
    for (const s of salidas) {
      expect(s.fuente.trim().length, s.id).toBeGreaterThan(0);
      expect(s.nombre.trim().length, s.id).toBeGreaterThan(0);
      expect(s.lat, s.id).toBeGreaterThan(-33.7);
      expect(s.lat, s.id).toBeLessThan(-33.2);
      expect(s.lon, s.id).toBeGreaterThan(-70.9);
      expect(s.lon, s.id).toBeLessThan(-70.2);
    }
  });

  it("cada salida tipo limite está a menos de 150 m de un límite comunal", () => {
    for (const s of salidasCandidatas({ tipo: "limite" })) {
      expect(distanciaALimiteM([s.lon, s.lat]), s.id).toBeLessThan(150);
      expect(s.comuna_vecina, s.id).toBeTruthy();
    }
  });

  it("filtra por comuna sin tildes", () => {
    const lasCondes = salidasCandidatas({ comuna: "las condes" });
    expect(lasCondes.length).toBeGreaterThan(0);
    expect(salidasCandidatas({ comuna: "nunoa" }).every((s) => s.comuna_vecina === "Ñuñoa")).toBe(true);
  });

  it("expone una capa GeoJSON con la fuente en cada punto", () => {
    const capa = salidasGeoJSON();
    expect(capa.type).toBe("FeatureCollection");
    expect(capa.features).toHaveLength(salidas.length);
    for (const f of capa.features) {
      expect(f.geometry.type).toBe("Point");
      expect(f.geometry.coordinates).toHaveLength(2);
      expect(f.properties.fuente.length).toBeGreaterThan(0);
    }
    expect(salidasGeoJSON({ tipo: "limite" }).features.every((f) => f.properties.tipo === "limite")).toBe(true);
  });
});
