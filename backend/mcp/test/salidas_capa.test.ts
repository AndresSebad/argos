// Capa de salidas del panel (issue #17): existe, está apagada por defecto, tiene las 40 salidas
// con su fuente y el interruptor está en el HTML de los paneles con mapa del caso y de patrullas.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CAPA_SALIDAS,
  DATOS_SALIDAS,
  FUENTE_SALIDAS,
  SALIDAS_VISIBLES_POR_DEFECTO,
  agregarCapaSalidas,
  capaSalidas,
  mostrarCapaSalidas,
  textoSalida,
} from "../ui/lib/salidas";

/** Mapa falso con lo que usa la capa: fuentes, capas y visibilidad. */
function mapaFalso() {
  const fuentes = new Map<string, unknown>();
  const capas = new Map<string, { layout?: { visibility?: string } }>();
  const mapa = {
    getSource: (id: string) => fuentes.get(id),
    addSource: (id: string, fuente: unknown) => void fuentes.set(id, fuente),
    getLayer: (id: string) => capas.get(id),
    addLayer: (capa: { id: string; layout?: { visibility?: string } }) => void capas.set(capa.id, structuredClone(capa)),
    setLayoutProperty: (id: string, prop: string, valor: string) => {
      const capa = capas.get(id)!;
      capa.layout = { ...capa.layout, [prop]: valor };
    },
  };
  return { mapa: mapa as unknown as Parameters<typeof agregarCapaSalidas>[0], fuentes, capas };
}

describe("capa de salidas del panel", () => {
  test("tiene las 40 salidas, cada una con fuente y coordenadas en la zona", () => {
    assert.equal(DATOS_SALIDAS.type, "FeatureCollection");
    assert.equal(DATOS_SALIDAS.features.length, 40);
    const tipos = new Set(DATOS_SALIDAS.features.map((f) => f.properties.tipo));
    assert.deepEqual([...tipos].sort(), ["autopista", "limite"]);
    for (const f of DATOS_SALIDAS.features) {
      assert.ok(f.properties.fuente.length > 0, `${f.id} sin fuente`);
      const [lon, lat] = f.geometry.coordinates;
      assert.ok(lon > -70.8 && lon < -70.3 && lat > -33.6 && lat < -33.2, `${f.id} fuera de Santiago oriente`);
    }
  });

  test("está apagada por defecto", () => {
    assert.equal(SALIDAS_VISIBLES_POR_DEFECTO, false);
    assert.equal(capaSalidas().layout?.visibility, "none");
    const { mapa, fuentes, capas } = mapaFalso();
    agregarCapaSalidas(mapa);
    assert.ok(fuentes.has(FUENTE_SALIDAS));
    assert.equal(capas.get(CAPA_SALIDAS)?.layout?.visibility, "none");
    const fuente = fuentes.get(FUENTE_SALIDAS) as { data: { features: unknown[] } };
    assert.equal(fuente.data.features.length, 40);
  });

  test("el interruptor la prende y la apaga sin duplicar la fuente", () => {
    const { mapa, fuentes, capas } = mapaFalso();
    agregarCapaSalidas(mapa);
    mostrarCapaSalidas(mapa, true);
    assert.equal(capas.get(CAPA_SALIDAS)?.layout?.visibility, "visible");
    agregarCapaSalidas(mapa, false); // un segundo style.load no la agrega de nuevo
    assert.equal(fuentes.size, 1);
    assert.equal(capas.get(CAPA_SALIDAS)?.layout?.visibility, "none");
  });

  test("el popup cita la fuente del punto", () => {
    const acceso = DATOS_SALIDAS.features.find((f) => f.properties.tipo === "autopista")!.properties;
    const limite = DATOS_SALIDAS.features.find((f) => f.properties.tipo === "limite")!.properties;
    assert.match(textoSalida(acceso).detalle, /^Acceso a .+Fuente: OpenStreetMap/);
    assert.match(textoSalida(limite).detalle, new RegExp(`→ ${limite.comuna_vecina}.+Fuente: `));
  });

  test("los paneles del caso y de patrullas traen el interruptor apagado", () => {
    for (const panel of ["caso", "patrullas"]) {
      const html = readFileSync(new URL(`../ui/${panel}.html`, import.meta.url), "utf8");
      assert.match(html, /<button id="interruptor-salidas"[^>]*aria-pressed="false"/, panel);
    }
  });
});
