// El tablero solo pregunta a las centrales con algo en curso; las tranquilas se calculan en el
// mundo con la misma flota y sus mismos eventos.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MundoAgent } from "../src/agentes/mundo";
import { armarMoviles, FLOTA, unidadDeMovil } from "../src/mundo/flota";
import { grafo } from "./ayudas-mundo";

const stubs = vi.hoisted(() => ({ central: vi.fn(), orquestador: vi.fn(), incidente: vi.fn(), mundo: vi.fn(), especialista: vi.fn() }));
vi.mock("../src/stubs", () => stubs);
vi.mock("agents", () => ({ Agent: class {}, callable: () => () => undefined }));

const CENTRALES = [...new Set(FLOTA.map((s) => s.central))];

function mundoDePrueba(abiertos: { centrales: string[] }[] = []) {
  const datos = new Map<string, unknown>();
  const preguntas: { central: string; que: string }[] = [];
  stubs.orquestador.mockResolvedValue({ indiceIncidentes: async () => abiertos });
  stubs.central.mockImplementation(async (_env: unknown, id: string) => ({
    resumenMundo: async () => (preguntas.push({ central: id, que: "resumen" }), { activa: false, eventos: {} }),
    unidades: async () => (preguntas.push({ central: id, que: "unidades" }), []),
  }));
  const agente = Object.assign(Object.create(MundoAgent.prototype), {
    env: { MODO: "vivo" },
    ctx: {
      storage: {
        put: async (k: string, v: unknown) => void datos.set(k, v),
        list: async ({ prefix }: { prefix: string }) => new Map([...datos].filter(([k]) => k.startsWith(prefix))),
      },
    },
  }) as MundoAgent;
  // `unidades` es privada: es lo que usan estado() y tablero().
  const mundo = {
    unidades: () => (agente as unknown as { unidades(): Promise<{ id: string }[]> }).unidades(),
    anotarCentral: (id: string, r: { activa: boolean; eventos: Record<string, never> }) => agente.anotarCentral(id, r),
  };
  return { mundo, preguntas };
}

describe("tablero: solo las centrales con algo en curso", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sin nada en curso pregunta una vez el resumen y después a ninguna", async () => {
    const { mundo, preguntas } = mundoDePrueba();
    const primera = await mundo.unidades();
    expect(preguntas.filter((p) => p.que === "resumen")).toHaveLength(CENTRALES.length);
    preguntas.length = 0;
    const segunda = await mundo.unidades();
    expect(preguntas).toEqual([]);
    expect(segunda.map((u) => u.id)).toEqual(primera.map((u) => u.id));
    const esperadas = CENTRALES.flatMap((c) => armarMoviles(grafo, c, undefined, false).map((m) => unidadDeMovil(m, Date.now())!.id));
    expect(segunda.map((u) => u.id)).toEqual(esperadas);
  });

  it("pregunta a la central con una misión y a la del incidente abierto", async () => {
    const [conMision, enIncidente] = CENTRALES;
    const { mundo, preguntas } = mundoDePrueba([{ centrales: [enIncidente] }]);
    await mundo.unidades();
    await mundo.anotarCentral(conMision, { activa: true, eventos: {} });
    preguntas.length = 0;
    await mundo.unidades();
    expect(preguntas.map((p) => p.central).sort()).toEqual([conMision, enIncidente].sort());
  });
});
