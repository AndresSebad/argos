// Genera las unidades vecinales (UV) de las comunas pedidas, para usarlas como sectores del plan.
// Todo es público, del INE (geodatos abiertos, ArcGIS):
// - Unidades_Vecinales_Censo2017: límite oficial de cada UV (lo define el municipio por decreto)
//   con su población y hogares del Censo 2017.
// - DNE_AGOL_PUNTOS: Directorio Nacional de Empresas 2017, un punto por establecimiento. Se cuentan
//   los de comercio (sección CIIU G) y de alojamiento y comida (sección I) que caen en cada UV.
// Salidas:
// - src/unidades-vecinales.json: atributos por UV (los usa el servidor, sin polígonos).
// - ui/geo/unidades-vecinales.json: polígonos para el mapa.
// Uso: bun scripts/unidades-vecinales.ts (o compilado con tsc y node) [códigos CUT separados por coma, default 13114,13132]
import { writeFile } from "node:fs/promises";

const BASE = "https://services5.arcgis.com/hUyD8u3TeZLKPe4T/arcgis/rest/services";
const comunas = (process.argv[2] ?? "13114,13132").split(",").map((c) => c.trim());
const SECCIONES_COMERCIO = new Set(["G", "I"]);

type Anillo = number[][];
type Geometria = { type: "Polygon"; coordinates: Anillo[] } | { type: "MultiPolygon"; coordinates: Anillo[][] };
interface Feature<P> {
  properties: P;
  geometry: Geometria | { type: "Point"; coordinates: number[] } | null;
}

async function geojson<P>(servicio: string, params: Record<string, string>): Promise<Feature<P>[]> {
  const url = `${BASE}/${servicio}/FeatureServer/0/query?${new URLSearchParams({ outSR: "4326", f: "geojson", ...params })}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${servicio}: HTTP ${res.status}`);
  const fc = (await res.json()) as { features?: Feature<P>[]; error?: unknown };
  if (!fc.features) throw new Error(`${servicio}: ${JSON.stringify(fc.error)}`);
  return fc.features;
}

/** Todos los establecimientos de una comuna (el servicio entrega de a 2000). */
async function establecimientos(cut: string) {
  const todos: Feature<{ SECCION_CIIU4CL: string }>[] = [];
  for (let offset = 0; ; offset += 2000) {
    const pagina = await geojson<{ SECCION_CIIU4CL: string }>("DNE_AGOL_PUNTOS", {
      where: `COMUNA='${cut}'`,
      outFields: "SECCION_CIIU4CL",
      orderByFields: "OBJECTID",
      resultOffset: String(offset),
      resultRecordCount: "2000",
    });
    todos.push(...pagina);
    if (pagina.length < 2000) return todos;
  }
}

const poligonos = (g: Geometria): Anillo[][] => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);

function dentroDeAnillo([x, y]: number[], anillo: Anillo): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

function contiene(g: Geometria, p: number[]): boolean {
  return poligonos(g).some(([exterior, ...hoyos]) => dentroDeAnillo(p, exterior) && !hoyos.some((h) => dentroDeAnillo(p, h)));
}

/** Centroide del anillo exterior más grande (fórmula del área con signo). */
function centroide(g: Geometria): [number, number] {
  let mejor = { area: 0, x: 0, y: 0 };
  for (const [anillo] of poligonos(g)) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
      const f = anillo[j][0] * anillo[i][1] - anillo[i][0] * anillo[j][1];
      a += f;
      cx += (anillo[j][0] + anillo[i][0]) * f;
      cy += (anillo[j][1] + anillo[i][1]) * f;
    }
    if (Math.abs(a) > Math.abs(mejor.area)) mejor = { area: a, x: cx / (3 * a), y: cy / (3 * a) };
  }
  return [Math.round(mejor.x * 1e5) / 1e5, Math.round(mejor.y * 1e5) / 1e5];
}

// 5 decimales ≈ 1 m, como ui/geo/comunas.json.
const redondear = (a: Anillo): Anillo => a.map(([lng, lat]) => [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]);

interface PropsUV {
  T_COM: string;
  T_COM_NOM: string;
  T_UV_COD: string;
  T_UV_NOM: string;
  PERSONAS: number;
  HOGARES: number;
}

const atributos: Record<string, unknown>[] = [];
const features: Record<string, unknown>[] = [];
for (const cut of comunas) {
  const uvs = (await geojson<PropsUV>("Unidades_Vecinales_Censo2017", {
    where: `T_COM='${cut}'`,
    outFields: "T_COM,T_COM_NOM,T_UV_COD,T_UV_NOM,PERSONAS,HOGARES",
  })).sort((a, b) => a.properties.T_UV_COD.localeCompare(b.properties.T_UV_COD));
  if (!uvs.length) throw new Error(`Sin unidades vecinales para la comuna ${cut}`);
  const puntos = await establecimientos(cut);
  const conteo = uvs.map(() => ({ total: 0, comercio: 0 }));
  let fuera = 0;
  for (const p of puntos) {
    if (p.geometry?.type !== "Point") continue;
    const i = uvs.findIndex((uv) => contiene(uv.geometry as Geometria, p.geometry!.coordinates as number[]));
    if (i < 0) {
      fuera++;
      continue;
    }
    conteo[i].total++;
    if (SECCIONES_COMERCIO.has(p.properties.SECCION_CIIU4CL)) conteo[i].comercio++;
  }
  uvs.forEach((uv, i) => {
    const g = uv.geometry as Geometria;
    const id = `${cut}-${uv.properties.T_UV_COD}`;
    atributos.push({
      id,
      comuna_id: Number(cut),
      comuna: uv.properties.T_COM_NOM,
      codigo: uv.properties.T_UV_COD,
      nombre: `Unidad vecinal ${uv.properties.T_UV_NOM}`,
      personas: uv.properties.PERSONAS,
      hogares: uv.properties.HOGARES,
      establecimientos: conteo[i].total,
      comercio: conteo[i].comercio,
      centro: centroide(g),
    });
    features.push({
      type: "Feature",
      id,
      properties: { id, comuna_id: Number(cut), nombre: `UV ${uv.properties.T_UV_NOM}` },
      geometry:
        g.type === "Polygon"
          ? { type: g.type, coordinates: g.coordinates.map(redondear) }
          : { type: g.type, coordinates: g.coordinates.map((p) => p.map(redondear)) },
    });
  });
  console.log(`${cut}: ${uvs.length} UV, ${puntos.length} establecimientos (${fuera} fuera de toda UV)`);
}

const raiz = new URL("../", import.meta.url);
await writeFile(new URL("src/unidades-vecinales.json", raiz), JSON.stringify(atributos, null, 1) + "\n");
await writeFile(new URL("ui/geo/unidades-vecinales.json", raiz), JSON.stringify({ type: "FeatureCollection", features }));
console.log(`${atributos.length} unidades vecinales → src/unidades-vecinales.json y ui/geo/unidades-vecinales.json`);
