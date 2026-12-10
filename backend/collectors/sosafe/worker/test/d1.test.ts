import { describe, expect, it } from "vitest";

import respuesta from "./fixtures/respuesta.json";
import { COLUMNAS, FILAS_POR_SENTENCIA, fechaUtc, filaDe, frescura, guardarTipos, idsConocidos, insertar } from "../src/d1";

/** D1 mínima: registra lo ejecutado y responde lo justo para estas funciones. */
function dbFalsa(enBase: number[] = []) {
  const filas = new Set(enBase);
  const ejecutadas: { sql: string; valores: unknown[] }[] = [];

  const preparar = (sql: string) => {
    const sentencia = {
      sql,
      valores: [] as unknown[],
      bind(...valores: unknown[]) {
        sentencia.valores = valores;
        return sentencia;
      },
      async all() {
        ejecutadas.push({ sql, valores: sentencia.valores });
        if (/SELECT id FROM reports WHERE id IN/.test(sql)) {
          const pedidos = sentencia.valores.map(Number);
          const { results } = { results: pedidos.filter((id) => filas.has(id)).map((id) => ({ id })) };
          return { results };
        }
        if (/GROUP BY type_name/.test(sql)) return { results: [{ tipo: "Robo a persona", n: 3 }] };
        return { results: [] };
      },
      async first() {
        ejecutadas.push({ sql, valores: sentencia.valores });
        return { ultimo_reporte: "2026-12-06 08:00:00", ultimo_scrapeo: "2026-12-06 09:00:00", ultimas_24h: 10, ultimas_2h: 2 };
      },
      async run() {
        ejecutadas.push({ sql, valores: sentencia.valores });
        return { meta: { changes: 1 } };
      },
    };
    return sentencia;
  };

  return {
    filas,
    ejecutadas,
    prepare: preparar,
    async batch(sentencias: ReturnType<typeof preparar>[]) {
      const salida = [];
      for (const s of sentencias) {
        ejecutadas.push({ sql: s.sql, valores: s.valores });
        if (/INSERT OR IGNORE INTO reports/.test(s.sql)) {
          let entraron = 0;
          // Una sentencia lleva todas las columnas de cada fila, en orden: el id va primero.
          for (let i = 0; i < s.valores.length; i += COLUMNAS.length) {
            const id = Number(s.valores[i]);
            if (!filas.has(id)) {
              filas.add(id);
              entraron++;
            }
          }
          salida.push({ meta: { changes: entraron } });
        } else {
          salida.push({ meta: { changes: 1 } });
        }
      }
      return salida;
    },
  };
}

const base = (db: ReturnType<typeof dbFalsa>) => db as unknown as D1Database;

describe("fechaUtc", () => {
  it("normaliza a la forma con espacio que compara argos-mcp", () => {
    expect(fechaUtc("2026-12-06T08:15:34.000Z")).toBe("2026-12-06 08:15:34");
    expect(fechaUtc("2026-12-06 08:15:34")).toBe("2026-12-06 08:15:34");
    expect(fechaUtc("2026-12-06T05:15:34-03:00")).toBe("2026-12-06 08:15:34");
  });

  it("null e inválidas quedan en null", () => {
    expect(fechaUtc(null)).toBeNull();
    expect(fechaUtc("  ")).toBeNull();
    expect(fechaUtc("ayer")).toBeNull();
  });
});

describe("filaDe", () => {
  const reporte = respuesta.data.reports[0];
  const tipos = new Map<number, string>([[reporte.typeId, "Robo a persona"]]);

  it("mapea el reporte a las columnas del esquema", () => {
    const fila = filaDe(reporte as never, tipos);
    expect(Object.keys(fila)).toEqual([...COLUMNAS]);
    expect(fila.id).toBe(reporte.id);
    expect(fila.type_name).toBe("Robo a persona");
    expect(fila.media).toMatch(/^\[/);
    expect(fila.lat).toBeCloseTo(reporte.location.latitude, 6);
  });

  it("sin tipo en el catálogo deja el nombre en null y recorta el texto", () => {
    const fila = filaDe({ ...reporte, description: "x".repeat(3000) } as never, new Map());
    expect(fila.type_name).toBeNull();
    expect(fila.description).toHaveLength(2000);
  });
});

describe("idsConocidos", () => {
  it("parte las consultas por el tope de variables", async () => {
    const db = dbFalsa([1, 2]);
    const ids = Array.from({ length: 95 }, (_, i) => i + 1);
    const conocidos = await idsConocidos(base(db), ids);
    expect(conocidos).toEqual(new Set([1, 2]));
    expect(db.ejecutadas).toHaveLength(Math.ceil(ids.length / FILAS_POR_SENTENCIA));
    for (const e of db.ejecutadas) expect(e.valores.length).toBeLessThanOrEqual(FILAS_POR_SENTENCIA);
  });

  it("deduplica antes de consultar", async () => {
    const db = dbFalsa();
    await idsConocidos(base(db), [7, 7, 7]);
    expect(db.ejecutadas[0].valores).toEqual([7]);
  });
});

describe("insertar", () => {
  it("usa INSERT OR IGNORE por fila y cuenta solo las que entran", async () => {
    const db = dbFalsa([1]);
    const filas = Array.from({ length: FILAS_POR_SENTENCIA + 1 }, (_, i) => filaDe({ ...respuesta.data.reports[0], id: i + 1 } as never, new Map()));
    const r = await insertar(base(db), filas);
    expect(r).toEqual({ intentos: FILAS_POR_SENTENCIA + 1, entraron: FILAS_POR_SENTENCIA });
    const sentencias = db.ejecutadas.filter((e) => /INSERT OR IGNORE INTO reports/.test(e.sql));
    // Una sentencia por fila (15 columnas), en lotes de 25.
    expect(sentencias).toHaveLength(FILAS_POR_SENTENCIA + 1);
    expect(sentencias[0].valores).toHaveLength(COLUMNAS.length);
    expect(sentencias[0].valores).toHaveLength(sentencias[0].sql.match(/\?/g)!.length);
  });
});

describe("guardarTipos", () => {
  it("siembra el catálogo y completa los reportes que estaban sin nombre", async () => {
    const db = dbFalsa();
    await guardarTipos(base(db), new Map([[6, "Actividad sospechosa"]]));
    const sentencias = db.ejecutadas.map((e) => e.sql);
    expect(sentencias[0]).toContain("INSERT OR IGNORE INTO report_types");
    expect(sentencias[1]).toContain("UPDATE reports SET type_name = ?");
    expect(db.ejecutadas[1].valores).toEqual(["Actividad sospechosa", 6]);
  });
});

describe("frescura", () => {
  it("devuelve el último scrapeo y el desglose", async () => {
    const r = await frescura(base(dbFalsa()));
    expect(r.ultimo_scrapeo).toBe("2026-12-06 09:00:00");
    expect(r.por_tipo_24h[0]).toEqual({ tipo: "Robo a persona", n: 3 });
  });
});
