// Historial de hechos (#26): lectura de la tabla `hechos` de D1, término historial del motor
// (D26), capa de puntos calientes y plan del turno en la vista del caso (#30, criterio 3).
//
// Las filas de `hechos` son de prueba (con la forma de la tabla de ingest, backend/ingest/src/app/
// repositories/hechos.py): la D1 local no trae hechos con punto propio. El incidente es la
// VistaIncidente real de argos-agents en local (portonazo en Kennedy con Manquehue, test/fixtures/vivo).

import { beforeEach, describe, expect, it } from "vitest";
import type { Expediente, Unidad, VistaIncidente } from "../src/contrato";
import { contextoDelCaso, historialDelPlan } from "../src/historial/contexto";
import {
  aHistorial,
  capaPuntosCalientes,
  filtrarHechos,
  leerHechosCerca,
  textoPeriodo,
  vaciarCacheHechos,
  type BaseHechos,
  type FilaHecho,
} from "../src/historial/hechos";
import { vistaCaso } from "../src/incidente/caso";
import { PLAN_TURNO } from "../src/mundo/flota";
import { contextoDelPlan } from "../src/mundo/plan";
import { armarPlan } from "../src/playbooks/plan";
import generalJson from "./fixtures/vivo/04-incidente-general.json";

const general = generalJson as unknown as VistaIncidente;
const expediente = generalJson as unknown as Expediente;
const unidades = general.unidades as Unidad[];
/** Origen del fixture: la llamada en Kennedy con Manquehue. */
const ORIGEN = { lat: -33.398, lon: -70.571, hora: "2026-12-06T08:57:34.000Z" };
const dias = (n: number) => new Date(Date.parse(ORIGEN.hora) - n * 86_400_000).toISOString();

const fila = (item_id: string, extra: Partial<FilaHecho> = {}): FilaHecho => ({
  item_id,
  tipo: "robo-violento",
  fecha: dias(3),
  lat: -33.3985,
  lon: -70.5712,
  precision: "esquina",
  ...extra,
});

const FILAS: FilaHecho[] = [
  fila("a"),
  fila("a", { tipo: "armas", fecha: dias(4) }), // mismo suceso en otro tipo: queda uno
  fila("b", { precision: "comuna" }), // centro de la comuna: no dice dónde pasó
  fila("c", { precision: null }),
  fila("d", { fecha: dias(45) }), // fuera de la ventana de 30 días
  fila("e", { tipo: "accidente-vial" }), // no es delito
  fila("f", { lat: -33.52, lon: -70.6 }), // a más de 6,3 km
  fila("g", { tipo: "hurto", fecha: dias(10), lat: -33.4012, lon: -70.5731, precision: "calle" }),
  fila("h", { fecha: new Date(Date.parse(ORIGEN.hora) + 3_600_000).toISOString() }), // después del origen
  fila("i", { tipo: "robo-vehiculo", fecha: dias(1), lat: -33.39849, lon: -70.57118, precision: "hito" }),
];

/** D1 falsa: guarda la consulta y responde las filas (o falla como una D1 sin la tabla). */
function baseFalsa(filas: FilaHecho[] | Error) {
  const llamadas: { sql: string; valores: unknown[] }[] = [];
  const db: BaseHechos = {
    prepare: (sql) => ({
      bind: (...valores) => ({
        all: async <T>() => {
          llamadas.push({ sql, valores });
          if (filas instanceof Error) throw filas;
          return { results: filas as unknown as T[] };
        },
      }),
    }),
  };
  return { db, llamadas };
}

beforeEach(() => vaciarCacheHechos());

describe("filtrarHechos", () => {
  it("deja solo delitos con punto propio, en el radio y en los 30 días antes del origen, uno por suceso", () => {
    const r = filtrarHechos(FILAS, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora });
    expect(r.map((f) => f.item_id)).toEqual(["i", "a", "g"]);
    expect(r.find((f) => f.item_id === "a")!.tipo).toBe("robo-violento"); // el más reciente del suceso
  });
});

describe("leerHechosCerca", () => {
  it("consulta D1 con caja, ventana, precisión y sin accidentes, y filtra en memoria", async () => {
    const { db, llamadas } = baseFalsa(FILAS);
    const r = await leerHechosCerca(db, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora });
    expect(r.map((f) => f.item_id)).toEqual(["i", "a", "g"]);
    expect(llamadas).toHaveLength(1);
    const { sql, valores } = llamadas[0];
    expect(sql).toMatch(/FROM hechos/);
    expect(sql).toMatch(/precision != 'comuna'/);
    expect(sql).not.toMatch(/titulo|texto|url/); // no se leen textos ni enlaces
    expect(valores.slice(4, 6)).toEqual(["2026-11-06", "2026-12-06"]);
    expect(valores).toContain("accidente-vial");
  });

  it("sin binding o sin tabla devuelve [] sin fallar", async () => {
    expect(await leerHechosCerca(null, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora })).toEqual([]);
    const { db } = baseFalsa(new Error("D1_ERROR: no such table: hechos"));
    expect(await leerHechosCerca(db, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora })).toEqual([]);
  });

  it("reusa la lectura en el mismo isolate", async () => {
    const { db, llamadas } = baseFalsa(FILAS);
    const c = { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora };
    await leerHechosCerca(db, c, 0);
    await leerHechosCerca(db, c, 1000);
    expect(llamadas).toHaveLength(1);
    await leerHechosCerca(db, c, 10 * 60_000);
    expect(llamadas).toHaveLength(2);
  });
});

describe("aHistorial", () => {
  it("un portonazo cuenta los robos de vehículo y violentos, no el hurto", () => {
    const r = aHistorial(filtrarHechos(FILAS, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora }), "robo_vehiculo");
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ lat: -33.39849, lon: -70.57118, ocurrio_en: dias(1), tipo: null, simulado: false });
  });

  it("un tipo sin lista usa todos los delitos", () => {
    expect(aHistorial(filtrarHechos(FILAS, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora }), "otro")).toHaveLength(3);
  });
});

describe("término historial en el plan táctico", () => {
  it("sin hechos el plan sale igual, con historial 0 y el aviso del motor", async () => {
    const { db } = baseFalsa(new Error("no such table: hechos"));
    const h = await historialDelPlan(db, expediente);
    expect(h.hechos).toEqual([]);
    expect(h.nota).toMatch(/0 hechos parecidos/);
    const r = await armarPlan({ expediente, unidades, ahora: ORIGEN.hora, tipo_plan: "huida", hechos: h.hechos });
    const base = await armarPlan({ expediente, unidades, ahora: ORIGEN.hora, tipo_plan: "huida" });
    expect(r).not.toBeNull();
    expect(r!.plan.prediccion).toEqual(base!.plan.prediccion);
    expect(r!.supuestos.avisos.join(" ")).toMatch(/Sin hechos del historial/);
  });

  it("los hechos de D1 sobre una ruta le suben la probabilidad y se citan", async () => {
    const base = await armarPlan({ expediente, unidades, ahora: ORIGEN.hora, tipo_plan: "huida" });
    const rutas = base!.plan.prediccion.rutas;
    const objetivo = rutas[rutas.length - 1];
    const [lon, lat] = objetivo.polilinea[objetivo.polilinea.length - 1];
    const { db } = baseFalsa([
      fila("x1", { tipo: "robo-vehiculo", lat, lon, fecha: dias(2), precision: "calle" }),
      fila("x2", { tipo: "robo-violento", lat, lon, fecha: dias(8), precision: "esquina" }),
      fila("x3", { tipo: "robo-vehiculo", lat, lon, fecha: dias(5), precision: "comuna" }), // no cuenta
    ]);
    const h = await historialDelPlan(db, expediente);
    expect(h.hechos).toHaveLength(2);
    expect(h.nota).toMatch(/2 hechos parecidos .*hechos recientes, 06\/11 a 06\/12\/2026/);
    const con = await armarPlan({ expediente, unidades, ahora: ORIGEN.hora, tipo_plan: "huida", hechos: h.hechos, nota_historial: h.nota });
    const fin = (r: (typeof rutas)[number]) => JSON.stringify(r.polilinea[r.polilinea.length - 1]);
    const misma = con!.plan.prediccion.rutas.find((r) => fin(r) === fin(objetivo))!;
    expect(misma.probabilidad).toBeGreaterThan(objetivo.probabilidad);
    expect(con!.supuestos.avisos.join(" ")).not.toMatch(/Sin hechos del historial/);
    expect(con!.notas).toContain(h.nota);
  });
});

describe("capa de puntos calientes", () => {
  it("agrupa por coordenada a 3 decimales, con fuente y período explícitos", () => {
    const c = capaPuntosCalientes(FILAS, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora, tipo: "robo_vehiculo" })!;
    expect(c.periodo).toEqual({ desde: "2026-11-06", hasta: "2026-12-06", texto: "hechos recientes, 06/11 a 06/12/2026" });
    expect(c.fuente).toMatch(/ingest .*sin verificar/);
    expect(c.limites).toMatch(/no delitos confirmados/);
    expect(c.simulado).toBe(false);
    expect(c.total).toBe(3);
    expect(c.parecidos).toBe(2);
    expect(c.puntos).toEqual([
      { lat: -33.398, lon: -70.571, n: 2, tipos: ["robo-vehiculo", "robo-violento"], ultima: dias(1).slice(0, 10) },
      { lat: -33.401, lon: -70.573, n: 1, tipos: ["hurto"], ultima: dias(10).slice(0, 10) },
    ]);
  });

  it("limita los puntos a los más cercanos al origen", () => {
    const muchas = Array.from({ length: 200 }, (_, i) => fila(`m${i}`, { lat: ORIGEN.lat + i * 0.0002, lon: ORIGEN.lon }));
    const c = capaPuntosCalientes(muchas, { lat: ORIGEN.lat, lon: ORIGEN.lon, hasta: ORIGEN.hora }, 60)!;
    expect(c.total).toBe(200);
    expect(c.puntos.length).toBeLessThanOrEqual(60);
    expect(c.puntos[0].lat).toBe(-33.398);
  });

  it("escribe el año en los dos extremos si la ventana cruza el año", () => {
    expect(textoPeriodo("2026-12-20T12:00:00Z", "2027-01-19T12:00:00Z")).toBe("hechos recientes, 20/12/2026 a 19/01/2027");
  });
});

describe("plan del turno en el caso (#30, criterio 3)", () => {
  it("cita el período de Ley STOP del plan que dio los sectores y el daño esperado del sector", () => {
    const c = contextoDelPlan(PLAN_TURNO, { lat: ORIGEN.lat, lon: ORIGEN.lon, comuna: "13114" })!;
    expect(c.periodo).toBe("semanas 47 a 48/2026");
    expect(c.fuente).toBe("Carabineros de Chile (Ley STOP), semanas 47 a 48/2026");
    expect(c.fuente).toBe(PLAN_TURNO.fuente);
    expect(c.sector).not.toBeNull();
    expect(c.sector!.comuna).toBe("13114");
    expect(c.sector!.id).toMatch(/^13114-\d{3}$/);
    expect(c.sector!.dano_esperado).toBeGreaterThan(0);
    expect(c.nota).toMatch(/ESTIMADOS|estimados/);
    // El sector es la unidad vecinal más cercana de la comuna.
    const zona = PLAN_TURNO.comunas.find((x) => x.comuna === "13114")!.plan.zonas.find((z) => z.id === c.sector!.id)!;
    expect(c.sector!.dano_esperado).toBeCloseTo(zona.daño, 1);
  });

  it("una comuna sin plan cita el período igual, sin sector", () => {
    const c = contextoDelPlan(PLAN_TURNO, { lat: -33.456, lon: -70.598, comuna: "13120" })!;
    expect(c.periodo).toBe("semanas 47 a 48/2026");
    expect(c.sector).toBeNull();
    expect(contextoDelPlan(null, { lat: 0, lon: 0 })).toBeNull();
  });
});

describe("vista del caso con contexto", () => {
  it("lleva puntos calientes y plan del turno, y sigue liviana", async () => {
    const { db } = baseFalsa(Array.from({ length: 400 }, (_, i) => fila(`p${i}`, { lat: ORIGEN.lat + (i % 40) * 0.001, lon: ORIGEN.lon - Math.floor(i / 40) * 0.001 })));
    const ctx = await contextoDelCaso(db, general);
    const c = vistaCaso(general, null, null, "2026-12-06T08:59:20.000Z", ctx);
    expect(c.puntos_calientes!.periodo.texto).toBe("hechos recientes, 06/11 a 06/12/2026");
    expect(c.puntos_calientes!.puntos.length).toBeLessThanOrEqual(40);
    expect(c.contexto_plan!.periodo).toBe("semanas 47 a 48/2026");
    expect(c.contexto_plan!.sector!.comuna).toBe("13114");
    const sin = JSON.stringify(vistaCaso(general, null, null, "2026-12-06T08:59:20.000Z")).length;
    const con = JSON.stringify(c).length;

    expect(con - sin).toBeLessThan(5_000);
    // Margen para campos chicos de la vista (accion de los avisos y cortes: ~70 bytes aquí).
    expect(con).toBeLessThan(25_500);
  });

  it("sin datos de D1, la capa queda vacía y el plan se cita igual", async () => {
    const { db } = baseFalsa(new Error("no such table: hechos"));
    const c = vistaCaso(general, null, null, "2026-12-06T08:59:20.000Z", await contextoDelCaso(db, general));
    expect(c.puntos_calientes).toMatchObject({ total: 0, puntos: [] });
    expect(c.contexto_plan!.fuente).toMatch(/Ley STOP/);
  });

  it("sin contexto, los campos nuevos son null", () => {
    const c = vistaCaso(general, null, null, "2026-12-06T08:59:20.000Z");
    expect(c.puntos_calientes).toBeNull();
    expect(c.contexto_plan).toBeNull();
  });
});
