// Pruebas del final de la persecución (#42): captura, escape, interceptora en escena y regreso
// automático de las demás unidades con aviso. Sin red: red empaquetada.

import { describe, expect, it } from "vitest";
import type { Propuesta, ResumenIncidente, Unidad } from "../src/contrato";
import { autoEnMundo, posicionCriminal, type FinalCriminal } from "../src/criminal/criminal";
import { esFinalDelMundo, estadoPublico, hallazgoFinal, hallazgoVuelta } from "../src/criminal/vistas";
import { planFinal } from "../src/mundo/final";
import { armarMoviles, FLOTA, unidadDeMovil } from "../src/mundo/flota";
import {
  asignarMision,
  liberar,
  liberarAutomatico,
  posicionMovil,
  proximoCambio,
  quedarseEnEscena,
  SIN_FIN_MS,
  puntoDeRetoma,
  type Movil,
} from "../src/mundo/rondas";
import { CONFIG } from "../src/config";
import { grafoEmpaquetado } from "../src/tactico";
import { distanciaALinea, distanciaM } from "../../shared/tactico/geo";

const grafo = grafoEmpaquetado();
const T = Date.parse("2026-12-06T21:04:00-03:00");
const MIN = 60_000;
const HORA = 60 * MIN;
const INICIO = new Date(T).toISOString();
const KENNEDY_MANQUEHUE = { lat: -33.39793, lon: -70.57118 };
const APOQUINDO_MANQUEHUE = { lat: -33.4146, lon: -70.5831 };

const movil = (id: string): Movil => {
  const s = FLOTA.find((x) => x.unidad_id === id)!;
  return armarMoviles(grafo, s.central).find((m) => m.unidad_id === id)!;
};
const coord = (p: { lon: number; lat: number }) => [p.lon, p.lat];

const propuesta = (unidad: string, rol: Propuesta["rol"], cambios: Partial<Propuesta> = {}): Propuesta => ({
  id: `P-${unidad}`,
  incidente_id: "INC-1",
  central: FLOTA.find((s) => s.unidad_id === unidad)?.central ?? "municipal-13114",
  unidad,
  rol,
  destino: { ...KENNEDY_MANQUEHUE, nombre: null },
  ruta: [],
  eta: 120,
  margen: 30,
  motivo: "prueba",
  evidencia: [],
  accion: rol === "interceptar" ? "ruta.cortar" : "unidad.despachar",
  autonomia: "aprobacion",
  estado: "confirmada",
  version_plan: 1,
  creada_en: INICIO,
  vence_en: null,
  simulada: true,
  ...cambios,
});

const ATRAPADO: FinalCriminal = { resultado: "atrapado", unidad: "lc-r1", central: "municipal-13114", texto: "Simulado: atrapado." };
const ESCAPADO: FinalCriminal = { resultado: "escapado", texto: "Simulado: el auto salió del radio de búsqueda. Escapó." };

// La interceptora (rol interceptar) y una que sigue, las dos en el incidente INC-1.
const interceptora = asignarMision(grafo, movil("lc-r1"), T, { destino: KENNEDY_MANQUEHUE, incidente_id: "INC-1", quedarse: true });
const seguidora = asignarMision(grafo, movil("lc-r2"), T, { destino: APOQUINDO_MANQUEHUE, incidente_id: "INC-1" });
const llegada = interceptora.mision!.ida.hasta_ms;

describe("interceptora en escena (#42)", () => {
  it("llega y queda atendiendo sin fin: no vuelve sola", () => {
    expect(interceptora.mision!.en_escena).toBe(true);
    for (const t of [llegada + MIN, llegada + 11 * MIN, llegada + 24 * HORA]) {
      const p = posicionMovil(interceptora, t);
      expect(p.fase).toBe("atencion");
      expect(p.incidente_id).toBe("INC-1");
      expect(distanciaM(coord(p), coord(KENNEDY_MANQUEHUE))).toBeLessThan(5);
      expect(unidadDeMovil(interceptora, t)!.estado).toBe("ocupada");
    }
  });

  it("no agenda alarma para una vuelta que no existe", () => {
    expect(proximoCambio(interceptora, T)).toBe(llegada);
    expect(proximoCambio(interceptora, llegada)).toBeNull();
  });

  it("el regreso automático no la mueve", () => {
    const r = liberarAutomatico(grafo, interceptora, llegada + 5 * MIN, { incidente_id: "INC-1" });
    expect(r.volvio).toBe(false);
    expect(posicionMovil(r.movil, llegada + HORA).fase).toBe("atencion");
  });

  it("solo sale cuando el operador la libera; luego vuelve a su ronda", () => {
    const t = llegada + 30 * MIN;
    const libre = liberar(grafo, interceptora, t);
    expect(libre.mision!.en_escena).toBe(false);
    expect(posicionMovil(libre, t + 1000).fase).toBe("vuelta");
    const fin = libre.mision!.vuelta.hasta_ms;
    expect(fin).toBeLessThan(SIN_FIN_MS);
    // Vuelve al punto de su ronda más cercano, no al inicio.
    expect(distanciaALinea(interceptora.ronda.geometria, libre.mision!.vuelta.geometria.at(-1)!)).toBeLessThan(5);
    expect(posicionMovil(libre, fin + MIN).fase).toBe("ronda");
  });

  it("la que capturó sin ser interceptora también queda en la escena", () => {
    const t = (T + seguidora.mision!.ida.hasta_ms) / 2;
    const fija = quedarseEnEscena(seguidora, t);
    expect(fija.mision!.en_escena).toBe(true);
    expect(posicionMovil(fija, seguidora.mision!.ida.hasta_ms + HORA).fase).toBe("atencion");
    expect(liberarAutomatico(grafo, fija, t + MIN, { incidente_id: "INC-1" }).volvio).toBe(false);
  });
});

describe("regreso automático (#42)", () => {
  it("vuelve desde donde está a su ronda, sin ir a un punto nuevo", () => {
    const t = (T + seguidora.mision!.ida.hasta_ms) / 2;
    const aqui = posicionMovil(seguidora, t);
    const r = liberarAutomatico(grafo, seguidora, t, { incidente_id: "INC-1" });
    expect(r.volvio).toBe(true);
    const p = posicionMovil(r.movil, t + 1000);
    expect(p.fase).toBe("vuelta");
    expect(distanciaM(coord(p), coord(aqui))).toBeLessThan(50);
    // Vuelve al punto de su ronda más cercano a donde estaba (ahí la retoma).
    expect(distanciaM(r.movil.mision!.vuelta.geometria.at(-1)!, puntoDeRetoma(seguidora, coord(aqui)).punto)).toBeLessThan(5);
    expect(r.movil.mision!.destino).toEqual(seguidora.mision!.destino);
  });

  it("no toca unidades de otro incidente ni las que ya están en ronda", () => {
    expect(liberarAutomatico(grafo, seguidora, T + MIN, { incidente_id: "INC-2" }).volvio).toBe(false);
    expect(liberarAutomatico(grafo, movil("vi-r1"), T, { incidente_id: "INC-1" }).volvio).toBe(false);
  });

  it("al escapar, también vuelve la interceptora", () => {
    const r = liberarAutomatico(grafo, interceptora, llegada + 5 * MIN, { incidente_id: "INC-1", incluye_escena: true });
    expect(r.volvio).toBe(true);
    expect(posicionMovil(r.movil, llegada + 5 * MIN + 1000).fase).toBe("vuelta");
  });
});

describe("plan del final (#42)", () => {
  const propuestas = [
    propuesta("lc-r1", "interceptar"),
    propuesta("lc-r2", "seguir"),
    propuesta("cb-r2", "observar"),
    propuesta("vi-r1", "seguir", { estado: "pendiente" }),
  ];

  it("al capturar, la interceptora queda y las demás confirmadas vuelven", () => {
    const plan = planFinal(ATRAPADO, propuestas);
    expect(plan.en_escena.map((u) => u.unidad)).toEqual(["lc-r1"]);
    expect(plan.vuelven.map((u) => u.unidad).sort()).toEqual(["cb-r2", "lc-r2"]);
    expect(plan.vuelven.find((u) => u.unidad === "cb-r2")!.central).toBe("carabineros");
    expect(plan.incluye_escena).toBe(false);
  });

  it("si captura una que sigue, ella y la interceptora quedan en la escena", () => {
    const plan = planFinal({ ...ATRAPADO, unidad: "lc-r2" }, propuestas);
    expect(plan.en_escena.map((u) => u.unidad).sort()).toEqual(["lc-r1", "lc-r2"]);
    expect(plan.vuelven.map((u) => u.unidad)).toEqual(["cb-r2"]);
  });

  it("al escapar, todas vuelven", () => {
    const plan = planFinal(ESCAPADO, propuestas);
    expect(plan.en_escena).toEqual([]);
    expect(plan.vuelven.map((u) => u.unidad).sort()).toEqual(["cb-r2", "lc-r1", "lc-r2"]);
    expect(plan.incluye_escena).toBe(true);
  });

  it("de punta a punta: tras capturar, solo la interceptora sigue en la escena", () => {
    const t = llegada + 2 * MIN;
    const plan = planFinal(ATRAPADO, propuestas.slice(0, 2));
    const moviles = new Map([
      ["lc-r1", interceptora],
      ["lc-r2", seguidora],
    ]);
    for (const u of plan.en_escena) moviles.set(u.unidad, quedarseEnEscena(moviles.get(u.unidad)!, t));
    for (const u of plan.vuelven) {
      const r = liberarAutomatico(grafo, moviles.get(u.unidad)!, t, { incidente_id: "INC-1", incluye_escena: plan.incluye_escena });
      moviles.set(u.unidad, r.movil);
    }
    expect(posicionMovil(moviles.get("lc-r1")!, t + HORA).fase).toBe("atencion");
    expect(posicionMovil(moviles.get("lc-r2")!, t + HORA).fase).toBe("ronda");
  });
});

describe("bitácora y estado público (#42)", () => {
  it("el hallazgo de la captura dice atrapado y quién queda en la escena", async () => {
    const h = await hallazgoFinal({ crimen_id: "LLA-x", incidente_id: "INC-1", final: ATRAPADO, evidencia: [], t: INICIO, en_escena: ["lc-r1"] });
    expect(h.datos).toMatchObject({ resultado: "atrapado", unidad: "lc-r1", en_escena: ["lc-r1"] });
    expect(h.simulada).toBe(true);
  });

  it("el hallazgo del escape dice escapó", async () => {
    const h = await hallazgoFinal({ crimen_id: "LLA-x", incidente_id: "INC-1", final: ESCAPADO, evidencia: [], t: INICIO });
    expect(h.datos).toMatchObject({ resultado: "escapado" });
    expect(h.texto).toContain("Escapó");
  });

  it("cada regreso automático deja «<unidad> volvió a su ronda»", async () => {
    const h = await hallazgoVuelta({ crimen_id: "LLA-x", incidente_id: "INC-1", unidad: "lc-r2", central: "municipal-13114", resultado: "atrapado", evidencia: [], t: INICIO });
    expect(h.texto).toContain("lc-r2 volvió a su ronda");
    expect(h.datos).toMatchObject({ aviso: "volvio_a_ronda", unidad: "lc-r2", automatico: true });
    const otra = await hallazgoVuelta({ crimen_id: "LLA-x", incidente_id: "INC-1", unidad: "cb-r2", central: "carabineros", resultado: "atrapado", evidencia: [], t: INICIO });
    expect(otra.id).not.toBe(h.id);
  });

  it("tras el final, el auto desaparece", () => {
    const criminal = { huida: { linea: [coord(KENNEDY_MANQUEHUE), coord(APOQUINDO_MANQUEHUE)] }, inicio_ms: T };
    expect(autoEnMundo(criminal, null, T + MIN)).toEqual(posicionCriminal(criminal.huida.linea, T, CONFIG.criminal.velocidad_auto_kmh, T + MIN));
    expect(autoEnMundo(criminal, ATRAPADO, T + MIN)).toBeNull();
    expect(autoEnMundo(criminal, ESCAPADO, T + MIN)).toBeNull();
  });

  it("/api/mundo/estado muestra la interceptora en escena y el resultado, sin auto", () => {
    const t = llegada + 2 * MIN;
    const unidades = [unidadDeMovil(interceptora, t)!, unidadDeMovil(movil("lc-r2"), t)!] as Unidad[];
    const indice = [
      {
        id: "INC-1",
        estado: "abierto",
        tipo: "portonazo",
        gravedad: "alta",
        arma: false,
        comuna_actual: "13114",
        lat: KENNEDY_MANQUEHUE.lat,
        lon: KENNEDY_MANQUEHUE.lon,
        centrales: ["municipal-13114"],
        ultima_senal_en: INICIO,
        simulada: true,
      },
    ] as unknown as ResumenIncidente[];
    const e = estadoPublico(unidades, indice, INICIO, { "INC-1": { resultado: "atrapado", en_escena: ["lc-r1"] } });
    const lc1 = e.moviles.find((m) => m.id === "lc-r1")!;
    expect(lc1.fase).toBe("atencion");
    expect(lc1.en_escena).toBe(true);
    expect(e.moviles.find((m) => m.id === "lc-r2")!.en_escena).toBe(false);
    expect(e.incidentes[0]).toMatchObject({ resultado: "atrapado", en_escena: ["lc-r1"] });
    const texto = JSON.stringify(e);
    expect(texto).not.toContain("posicion_ahora");
    expect(texto).not.toContain("linea");
    // Sin final, sigue la persecución.
    expect(estadoPublico(unidades, indice, INICIO).incidentes[0].resultado).toBeNull();
  });
});

describe("planFinal con la escena", () => {
  it("solo las interceptoras cerca del lugar de la captura quedan; las lejanas vuelven", () => {
    const p = (unidad: string): Propuesta => propuesta(unidad, "interceptar");
    const plan = planFinal(ATRAPADO, [p("lc-r1"), p("lc-r9"), p("lc-r8")], [], {
      punto: [-70.58, -33.4],
      posiciones: new Map([
        ["lc-r1", [-70.58, -33.4]],
        ["lc-r9", [-70.5805, -33.4005]],
        ["lc-r8", [-70.6, -33.41]],
      ]),
    });
    expect(plan.en_escena.map((u) => u.unidad).sort()).toEqual(["lc-r1", "lc-r9"]);
    expect(plan.vuelven.map((u) => u.unidad)).toContain("lc-r8");
  });
});

describe("esFinalDelMundo (sin plan nuevo tras el final)", () => {
  it("reconoce la captura y el escape, no el aviso de vuelta a ronda", async () => {
    expect(esFinalDelMundo(await hallazgoFinal({ crimen_id: "LLA-x", incidente_id: "INC-1", final: ATRAPADO, evidencia: [], t: INICIO }))).toBe(true);
    expect(esFinalDelMundo(await hallazgoFinal({ crimen_id: "LLA-x", incidente_id: "INC-1", final: ESCAPADO, evidencia: [], t: INICIO }))).toBe(true);
    const vuelta = await hallazgoVuelta({ crimen_id: "LLA-x", incidente_id: "INC-1", unidad: "lc-r2", central: "municipal-13114", resultado: "atrapado", evidencia: [], t: INICIO });
    expect(esFinalDelMundo(vuelta)).toBe(false);
    expect(esFinalDelMundo({ especialista: "huida", datos: { resultado: "atrapado" } })).toBe(false);
  });
});
