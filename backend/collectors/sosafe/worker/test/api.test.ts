import { describe, expect, it, vi } from "vitest";

import respuesta from "./fixtures/respuesta.json";
import { TokenCaido, jitter, pedir } from "../src/api";
import { traerCatalogo } from "../src/catalogo";

const opciones = { token: "t".repeat(32), deviceId: "d", dormir: async () => {} };

describe("pedir", () => {
  it("manda los headers del contrato y devuelve los reportes con su catálogo", async () => {
    const fetchFalso = vi.fn(async () => new Response(JSON.stringify(respuesta), { status: 200 }));
    const r = await pedir(-33.43, -70.65, 400, { ...opciones, fetchImpl: fetchFalso as unknown as typeof fetch });

    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api-v3.sosafeapp.com/app-content/map/reports");
    expect((init.headers as Record<string, string>)["x-sosafe-accesstoken"]).toBe("t".repeat(32));
    expect((init.headers as Record<string, string>)["x-sosafe-proto"]).toBe("x128");
    expect(JSON.parse(String(init.body))).toEqual({ latitude: -33.43, longitude: -70.65, filterCode: "all-reports", radius: 400 });

    expect(r.reportes).toHaveLength(respuesta.data.reports.length);
    // `reportTypes` llega como objeto indexado por id, no como lista.
    expect(r.tipos.get(respuesta.data.reports[0].typeId)).toBeTruthy();
  });

  it("corta con TokenCaido ante 401 y 403, sin reintentar", async () => {
    for (const estado of [401, 403]) {
      const fetchFalso = vi.fn(async () => new Response("{}", { status: estado }));
      await expect(pedir(0, 0, 400, { ...opciones, fetchImpl: fetchFalso as unknown as typeof fetch })).rejects.toBeInstanceOf(TokenCaido);
      expect(fetchFalso).toHaveBeenCalledTimes(1);
    }
  });

  it("reintenta un 429 y sigue", async () => {
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(respuesta), { status: 200 }));
    const r = await pedir(0, 0, 400, { ...opciones, fetchImpl: fetchFalso as unknown as typeof fetch });
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    expect(r.reportes.length).toBeGreaterThan(0);
  });

  it("falla tras agotar los reintentos", async () => {
    const fetchFalso = vi.fn(async () => new Response("{}", { status: 500 }));
    await expect(
      pedir(0, 0, 400, { ...opciones, reintentos: 2, fetchImpl: fetchFalso as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 500|no se pudo pedir/);
    expect(fetchFalso).toHaveBeenCalledTimes(3);
  });

  it("descarta reportes sin id", async () => {
    const cuerpo = { data: { reports: [{ id: 1 }, { uuid: "x" }], reportTypes: {} } };
    const fetchFalso = vi.fn(async () => new Response(JSON.stringify(cuerpo), { status: 200 }));
    const r = await pedir(0, 0, 400, { ...opciones, fetchImpl: fetchFalso as unknown as typeof fetch });
    expect(r.reportes).toHaveLength(1);
  });
});

describe("jitter", () => {
  it("cae en el rango y es entero", () => {
    expect(jitter(150, 400, () => 0)).toBe(150);
    expect(jitter(150, 400, () => 0.999)).toBe(399);
    expect(Number.isInteger(jitter(0, 10))).toBe(true);
    expect(jitter(5, 5)).toBe(5);
  });
});

describe("traerCatalogo", () => {
  it("traduce los tipos al español", async () => {
    const cuerpo = {
      result: {
        categories: [
          { id: 1, nameLocalized: { es: "ROBO" }, types: [{ id: 17, nameLocalized: { es: "Robo a persona", en: "Robbery" } }, { id: 6, nameLocalized: { es: "Actividad sospechosa" } }] },
        ],
      },
    };
    const fetchFalso = vi.fn(async () => new Response(JSON.stringify(cuerpo), { status: 200 }));
    const mapa = await traerCatalogo("t", "d", fetchFalso as unknown as typeof fetch);
    expect(mapa.get(17)).toBe("Robo a persona");
    // La categoría (id 1) no pisa a ningún tipo.
    expect(mapa.has(1)).toBe(false);
    expect(mapa.get(6)).toBe("Actividad sospechosa");
  });

  it("revienta si el catálogo viene vacío o con 401", async () => {
    const vacio = vi.fn(async () => new Response(JSON.stringify({ result: { categories: [] } }), { status: 200 }));
    await expect(traerCatalogo("t", "d", vacio as unknown as typeof fetch)).rejects.toThrow(/vacío/);

    const noAutorizado = vi.fn(async () => new Response("{}", { status: 401 }));
    await expect(traerCatalogo("t", "d", noAutorizado as unknown as typeof fetch)).rejects.toBeInstanceOf(TokenCaido);
  });
});
