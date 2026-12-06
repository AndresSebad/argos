// Genera la red y la matriz de tiempos del plan táctico (POR DEFINIR D20: precalculada).
//
//   bun scripts/matriz.ts            # usa OSRM público y escribe data/matriz/*.json
//   bun scripts/matriz.ts --sin-red  # sin red: geometría recta y sin matriz (respaldo)
//
// Pasos: (1) ajusta cada punto clave a la calle más cercana (OSRM nearest), (2) calcula su
// comuna con los límites de la BCN, (3) pide la matriz de tiempos y distancias entre todos los
// puntos (OSRM /table/v1/driving) y (4) la forma de cada tramo (OSRM /route).
//
// Salida: data/matriz/red.json (puntos y tramos) y data/matriz/tiempos.json (la matriz). En vivo,
// tiempos.json se sube a R2 con la clave CONFIG.tactico.clave_matriz:
//   wrangler r2 object put <bucket>/matriz/tiempos.json --file data/matriz/tiempos.json
// En replay se usa la copia empaquetada.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Coordenada, Polilinea } from "../src/contrato";
import { comunaDe } from "../src/tactico/comunas";
import { redondearCoord } from "../src/tactico/geo";
import type { ArchivoRed, AristaRed, MatrizTiempos, NodoRed } from "../src/tactico/red";
import { ARISTAS_TRONCAL, NODOS_TRONCAL } from "../src/tactico/troncal";

const OSRM = process.env.OSRM_URL ?? "https://router.project-osrm.org";
const SALIDA = fileURLToPath(new URL("../data/matriz/", import.meta.url));
const sinRed = process.argv.includes("--sin-red");

async function pedir<T>(url: string): Promise<T> {
  for (let intento = 0; intento < 3; intento++) {
    const r = await fetch(url, { headers: { "user-agent": "hack-agents-matriz/0.1" } });
    if (r.ok) return (await r.json()) as T;
    await new Promise((ok) => setTimeout(ok, 1500 * (intento + 1)));
  }
  throw new Error(`OSRM no respondió: ${url}`);
}

const pausa = () => new Promise((ok) => setTimeout(ok, 250));
const lista = (cs: Coordenada[]) => cs.map((c) => `${c[0]},${c[1]}`).join(";");

async function ajustar(c: Coordenada): Promise<{ coord: Coordenada; calle: string }> {
  const r = await pedir<{ waypoints: { location: number[]; name: string }[] }>(`${OSRM}/nearest/v1/driving/${lista([c])}`);
  const w = r.waypoints[0];
  return { coord: redondearCoord(w.location), calle: w.name };
}

async function rutaOsrm(a: Coordenada, b: Coordenada): Promise<{ distancia: number; geometria: Polilinea } | null> {
  const r = await pedir<{ routes: { distance: number; geometry: { coordinates: number[][] } }[] }>(
    `${OSRM}/route/v1/driving/${lista([a, b])}?overview=simplified&geometries=geojson`,
  );
  const ruta = r.routes[0];
  return ruta ? { distancia: ruta.distance, geometria: ruta.geometry.coordinates.map(redondearCoord) } : null;
}

async function main() {
  const generado_en = new Date().toISOString();
  const nodos: NodoRed[] = [];
  for (const n of NODOS_TRONCAL) {
    let coord = n.coord;
    if (!sinRed) {
      const a = await ajustar(n.coord);
      coord = a.coord;
      console.log(`${n.id.padEnd(30)} → ${a.calle || "(sin nombre)"}`);
      await pausa();
    }
    nodos.push({ id: n.id, nombre: n.nombre, coord, comuna: comunaDe(coord) });
  }
  const porId = new Map(nodos.map((n) => [n.id, n]));

  let matriz: MatrizTiempos | null = null;
  const aristas: AristaRed[] = [];
  if (sinRed) {
    for (const a of ARISTAS_TRONCAL) aristas.push({ ...a, geometria: null, distancia_m: null });
  } else {
    const t = await pedir<{ durations: (number | null)[][]; distances: (number | null)[][] }>(
      `${OSRM}/table/v1/driving/${lista(nodos.map((n) => n.coord))}?annotations=duration,distance`,
    );
    const r1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
    matriz = {
      version: 1,
      fuente: "OSRM (OpenStreetMap)",
      generado_en,
      nodos: nodos.map((n) => n.id),
      duraciones_s: t.durations.map((f) => f.map(r1)),
      distancias_m: t.distances.map((f) => f.map(r1)),
    };
    for (const a of ARISTAS_TRONCAL) {
      const d = porId.get(a.desde)!;
      const h = porId.get(a.hasta)!;
      // Se pide en los dos sentidos y se guarda el más corto: una vía de un solo sentido o un
      // punto en la calzada contraria pueden dar un rodeo largo.
      const ida = await rutaOsrm(d.coord, h.coord);
      await pausa();
      const vuelta = await rutaOsrm(h.coord, d.coord);
      await pausa();
      const opciones = [ida, vuelta && { ...vuelta, geometria: [...vuelta.geometria].reverse() }].filter(
        (x): x is { distancia: number; geometria: Polilinea } => x !== null,
      );
      opciones.sort((x, y) => x.distancia - y.distancia);
      const mejor = opciones[0] ?? null;
      aristas.push({ ...a, geometria: mejor?.geometria ?? null, distancia_m: mejor ? Math.round(mejor.distancia) : null });
      console.log(`${a.desde} → ${a.hasta}: ${mejor ? Math.round(mejor.distancia) : "?"} m`);
    }
  }

  const red: ArchivoRed = {
    version: 1,
    fuente: sinRed ? "Puntos clave aproximados, sin OSRM" : "Puntos clave ajustados con OSRM (OpenStreetMap)",
    generado_en,
    nodos,
    aristas,
  };
  writeFileSync(join(SALIDA, "red.json"), JSON.stringify(red) + "\n");
  if (matriz) writeFileSync(join(SALIDA, "tiempos.json"), JSON.stringify(matriz) + "\n");
  console.log(`Listo: ${nodos.length} puntos, ${aristas.length} tramos${matriz ? ", con matriz" : ", sin matriz"}.`);
}

await main();
