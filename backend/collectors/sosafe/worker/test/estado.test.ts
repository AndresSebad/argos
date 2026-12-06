import { describe, expect, it } from "vitest";

import { debidas, guardarCelda, leerEstado, liberarLease, ponerEstado, tomarLease, consumoHoy, sumarConsumo } from "../src/d1";
import { leerCfg } from "../src/config";
import { semillar } from "../src/grilla";

/** D1 en memoria con lo justo para estado, lease y celdas. */
function dbFalsa() {
  const kv = new Map<string, string>();
  const celdas = new Map<string, Record<string, unknown>>();

  const preparar = (sql: string) => {
    const sentencia = {
      sql,
      valores: [] as unknown[],
      bind(...valores: unknown[]) {
        sentencia.valores = valores;
        return sentencia;
      },
      async all() {
        if (/FROM ingest_celdas WHERE due <=/.test(sql)) {
          const [ahora, limite] = sentencia.valores.map(Number);
          const results = [...celdas.values()]
            .filter((c) => Number(c.due) <= ahora)
            .sort((a, b) => Number(a.due) - Number(b.due))
            .slice(0, limite);
          return { results };
        }
        if (/FROM ingest_celdas/.test(sql)) return { results: [...celdas.values()] };
        return { results: [] };
      },
      async first() {
        if (/FROM ingest_estado/.test(sql)) return kv.has(String(sentencia.valores[0])) ? { valor: kv.get(String(sentencia.valores[0])) } : null;
        return null;
      },
      async run() {
        if (/INSERT OR IGNORE INTO ingest_estado \(clave, valor\) VALUES \('lease'/.test(sql)) {
          if (!kv.has("lease")) kv.set("lease", "|0");
          return { meta: { changes: 1 } };
        }
        if (/UPDATE ingest_estado SET valor = \? WHERE clave = 'lease'\s+AND CAST/.test(sql)) {
          const [nuevo, antes] = sentencia.valores.map(String);
          const viejo = Number((kv.get("lease") ?? "|0").split("|")[1] ?? 0);
          if (viejo < Number(antes)) {
            kv.set("lease", nuevo);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (/UPDATE ingest_estado SET valor = \? WHERE clave = 'lease' AND valor LIKE/.test(sql)) {
          const [nuevo, patron] = sentencia.valores.map(String);
          const actual = kv.get("lease") ?? "";
          if (actual.startsWith(patron.replace("%", ""))) {
            kv.set("lease", nuevo);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (/INSERT INTO ingest_estado .* ON CONFLICT/.test(sql)) {
          const [clave, valor, suma] = sentencia.valores as [string, string, number];
          kv.set(clave, String(Number(kv.get(clave) ?? 0) + Number(valor) * 0 + Number(suma)));
          return { meta: { changes: 1 } };
        }
        if (/INSERT OR REPLACE INTO ingest_estado/.test(sql)) {
          kv.set(String(sentencia.valores[0]), String(sentencia.valores[1]));
          return { meta: { changes: 1 } };
        }
        if (/INSERT OR REPLACE INTO ingest_celdas/.test(sql)) {
          const [id, , , , lat, lng, r, due, ultima_ok, sat, en_suelo, hits] = sentencia.valores;
          celdas.set(String(id), { id, depth: 0, lat, lng, r, due, ultima_ok, sat, en_suelo, hits });
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 1 } };
      },
    };
    return sentencia;
  };

  return { kv, celdas, prepare: preparar, batch: async (l: unknown[]) => l.map(() => ({ meta: { changes: 1 } })) };
}

const db = () => dbFalsa() as unknown as D1Database & ReturnType<typeof dbFalsa>;
const AHORA = 1_760_000_000_000;

describe("estado clave/valor", () => {
  it("guarda y lee", async () => {
    const d = db();
    await ponerEstado(d, "degradado", "x");
    expect(await leerEstado(d, "degradado")).toBe("x");
    expect(await leerEstado(d, "nada")).toBeNull();
  });
});

describe("tomarLease", () => {
  it("la primera toma pasa y la segunda no", async () => {
    const d = db();
    expect(await tomarLease(d, AHORA, 60_000, "a")).toBe(true);
    expect(await tomarLease(d, AHORA + 1000, 60_000, "b")).toBe(false);
  });

  it("se puede tomar cuando venció", async () => {
    const d = db();
    await tomarLease(d, AHORA, 60_000, "a");
    expect(await tomarLease(d, AHORA + 61_000, 60_000, "b")).toBe(true);
  });

  it("solo suelta el dueño: una corrida lenta no le borra el lease a la siguiente", async () => {
    const d = db();
    await tomarLease(d, AHORA, 60_000, "a");
    await tomarLease(d, AHORA + 61_000, 60_000, "b");
    await liberarLease(d, "a", AHORA + 61_500);
    expect(await leerEstado(d, "lease")).toBe(`b|${AHORA + 121_000}`);
    await liberarLease(d, "b", AHORA + 61_900);
    expect(await leerEstado(d, "lease")).toBe(`b|${AHORA + 61_900}`);
    expect(await tomarLease(d, AHORA + 62_000, 60_000, "c")).toBe(true);
  });
});

describe("consumo", () => {
  it("suma sobre el día", async () => {
    const d = db();
    await sumarConsumo(d, "2026-12-06", 3);
    await sumarConsumo(d, "2026-12-06", 4);
    expect(await consumoHoy(d, "2026-12-06")).toBe(7);
    expect(await consumoHoy(d, "2026-12-07")).toBe(0);
  });
});

describe("debidas", () => {
  const cfg = leerCfg({});
  const celdas = semillar([-33.45, -70.66, -33.43, -70.64], 500, AHORA - 10_000);

  it("devuelve solo las vencidas, las más atrasadas primero y con tope", async () => {
    const d = db();
    for (const c of celdas) await guardarCelda(d, { ...c, due: c.due + celdas.indexOf(c) * 1000 });
    const lote = await debidas(d, AHORA, 2);
    expect(lote).toHaveLength(2);
    expect(lote[0].due).toBeLessThanOrEqual(lote[1].due);
    expect(lote[0].id).toBe(celdas[0].id);
  });

  it("sin vencidas no devuelve nada", async () => {
    const d = db();
    for (const c of celdas) await guardarCelda(d, { ...c, due: AHORA + 60_000 });
    expect(await debidas(d, AHORA, 10)).toEqual([]);
  });
});
