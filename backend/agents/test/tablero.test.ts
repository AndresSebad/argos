// Pruebas del tablero de la ciudad (GET /api/tablero, src/mundo/tablero.ts). Usa respuestas
// reales de argos-agents en local tras un portonazo en Kennedy con Manquehue (test/fixtures/vivo).
// 99-dios.json es la verdad del criminal de esa corrida: solo sirve para probar que no sale.

import { describe, expect, it } from "vitest";
import type { Propuesta, ResumenIncidente, RutaEnResumen, Unidad } from "../src/contrato";
import type { EstadoMundo } from "../src/criminal/vistas";
import { armarTablero, MAX_PUNTOS_RUTA, rutaPrincipal, simplificarLinea } from "../src/mundo/tablero";
import incidentesJson from "./fixtures/vivo/03-incidentes.json";
import mundoJson from "./fixtures/vivo/07-mundo-estado.json";
import bandejaCarabinerosJson from "./fixtures/vivo/08-bandeja-carabineros.json";
import bandejaLasCondesJson from "./fixtures/vivo/08-bandeja-municipal-13114.json";
import crimenJson from "./fixtures/vivo/crimen.json";
import diosJson from "./fixtures/vivo/99-dios.json";

const indice = incidentesJson as unknown as ResumenIncidente[];
const mundo = mundoJson as unknown as EstadoMundo;
const bandejas = [...bandejaCarabinerosJson, ...bandejaLasCondesJson] as unknown as Propuesta[];
const dios = diosJson as unknown as { crimenes: { huida: Record<string, unknown>; posicion_ahora: { punto: number[] } }[] };

const AHORA = "2026-12-06T08:59:18.303Z";
const INC = "inc_aae3gne1ehs4";

const unidades: Unidad[] = mundo.moviles.map((m) => ({
  id: m.id,
  fuerza: m.fuerza,
  central: m.central,
  comuna: m.comuna,
  lat: m.lat,
  lon: m.lon,
  estado: m.estado,
  actualizada_en: AHORA,
  simulada: m.simulada,
}));

const tablero = () => armarTablero(unidades, indice, [{ incidente_id: INC, crimen_id: crimenJson.id }], {}, bandejas, AHORA);

describe("armarTablero", () => {
  it("trae los móviles igual que /api/mundo/estado", () => {
    const t = tablero();
    expect(t.simulado).toBe(true);
    expect(t.fuente).toMatch(/simulado/);
    expect(t.limites).toMatch(/no la ruta real/);
    expect(t.moviles).toEqual(mundo.moviles);
  });

  it("une el incidente con su llamada (para no duplicar la llamada de D1)", () => {
    const [inc] = tablero().incidentes;
    expect(inc.id).toBe(INC);
    expect(inc.llamadas).toEqual(["LLA-conv_mapeo_1796547454"]);
    expect(inc.llamadas[0]).toMatch(/^LLA-conv_mapeo_/);
    expect(inc.tipo).toBe("robo_vehiculo");
    expect(inc.prioridad).toBe("critica");
    expect(inc.lat).toBe(-33.398);
    expect(inc.lon).toBe(-70.571);
    expect(inc.abierto_en).toBeNull(); // el índice grabado es anterior a abierto_en
    expect(inc.centrales).toEqual(["municipal-13114", "carabineros", "municipal-13132"]);
  });

  it("da la ruta más probable (R1) con 80 puntos o menos y 5 decimales", () => {
    const [inc] = tablero().incidentes;
    expect(inc.rutas).toBe(3);
    expect(inc.ruta_principal?.id).toBe("R1");
    expect(inc.ruta_principal?.probabilidad).toBe(0.356);
    expect(inc.ruta_principal?.duracion_s).toBe(239);
    const linea = inc.ruta_principal!.polilinea;
    expect(linea.length).toBeGreaterThan(1);
    expect(linea.length).toBeLessThanOrEqual(MAX_PUNTOS_RUTA);
    for (const [lon, lat] of linea) {
      expect(Math.round(lon * 1e5) / 1e5).toBe(lon);
      expect(Math.round(lat * 1e5) / 1e5).toBe(lat);
    }
  });

  it("junta las propuestas pendientes de todas las bandejas", () => {
    const [inc] = tablero().incidentes;
    expect(inc.pendientes.map((p) => p.id).sort()).toEqual(["pro_0btu5la", "pro_0iso0qv", "pro_c1phabnp2wpj"]);
    expect(inc.pendientes.find((p) => p.id === "pro_c1phabnp2wpj")).toEqual({
      id: "pro_c1phabnp2wpj",
      central: "municipal-13114",
      unidad: "lc-r1",
      rol: "seguir",
      vence_en: "2026-12-06T09:00:36.394Z",
    });
  });

  it("no repite propuestas y deja fuera las que ya no están pendientes", () => {
    const confirmada = { ...bandejas[0], id: "pro_ya", estado: "confirmada" as const };
    const t = armarTablero(unidades, indice, [], {}, [...bandejas, bandejas[0], confirmada], AHORA);
    expect(t.incidentes[0].pendientes).toHaveLength(3);
    expect(t.incidentes[0].llamadas).toEqual([]);
  });

  it("muestra el final público y deja fuera los incidentes cerrados", () => {
    const cerrado = { ...indice[0], id: "inc_cerrado", estado: "cerrado" as const };
    const t = armarTablero(unidades, [...indice, cerrado], [], { [INC]: { resultado: "atrapado", en_escena: ["cb-r2"] } }, [], AHORA);
    expect(t.incidentes.map((i) => i.id)).toEqual([INC]);
    expect(t.incidentes[0].resultado).toBe("atrapado");
    expect(t.incidentes[0].en_escena).toEqual(["cb-r2"]);
    expect(t.incidentes[0].pendientes).toEqual([]);
  });

  it("no publica la verdad del criminal ni patentes", () => {
    const texto = JSON.stringify(tablero());
    for (const clave of ["huida", "posicion_ahora", "semilla", "cambio_en_m", "ruta_inicial", "ruta_final", "patente", "vehiculo"]) {
      expect(texto).not.toContain(`"${clave}"`);
    }
    for (const c of dios.crimenes) {
      expect(texto).not.toContain(JSON.stringify(c.huida.linea));
      expect(texto).not.toContain(String(c.huida.semilla));
      expect(texto).not.toContain(JSON.stringify(c.posicion_ahora.punto));
    }
  });

  it("pesa poco: unos 5 KB con un crimen", () => {
    expect(JSON.stringify(tablero()).length).toBeLessThan(8_000);
  });
});

describe("rutaPrincipal y simplificarLinea", () => {
  const larga = Array.from({ length: 237 }, (_, i) => [-70.5 - i * 1e-4, -33.4 + i * 1e-4]);

  it("deja 80 puntos o menos y conserva el primero y el último", () => {
    for (const n of [80, 81, 159, 160, 237, 1000]) {
      const linea = larga.length >= n ? larga.slice(0, n) : Array.from({ length: n }, (_, i) => [i * 1e-3, i * 1e-3]);
      const s = simplificarLinea(linea);
      expect(s.length).toBeLessThanOrEqual(MAX_PUNTOS_RUTA);
      expect(s[0]).toEqual(linea[0].map((x) => Math.round(x * 1e5) / 1e5));
      expect(s[s.length - 1]).toEqual(linea[n - 1].map((x) => Math.round(x * 1e5) / 1e5));
    }
  });

  it("elige la de mayor probabilidad y devuelve null sin rutas", () => {
    const r = (id: string, probabilidad: number): RutaEnResumen => ({ id, probabilidad, polilinea: [[0, 0], [1, 1]], desde: AHORA, duracion_s: null });
    expect(rutaPrincipal([r("R1", 0.2), r("R2", 0.5), r("R3", 0.3)])?.id).toBe("R2");
    expect(rutaPrincipal([])).toBeNull();
    expect(rutaPrincipal(undefined)).toBeNull();
    expect(rutaPrincipal([{ ...r("R1", 0.9), polilinea: [] }])).toBeNull();
  });
});
