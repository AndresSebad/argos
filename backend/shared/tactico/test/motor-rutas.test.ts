// Pruebas del motor de rutas (#18 y #19) y de la regla D19 por ruta. Corren sin red: el
// cliente lee las fixtures de Mapbox grabadas con bun run rutas:grabar.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ESCENARIO_PRINCIPAL, ESCENARIOS_EMPAQUETADOS } from "../../../agents/data/escenarios/index";
import {
  actualizar,
  actualizarCon,
  centralesPorRutas,
  crearClienteRutas,
  distanciaALinea,
  fraccionSobre,
  FUENTE_RUTAS,
  NODOS_TRONCAL,
  rutaJSON,
  rutasProbables,
  type Coordenada,
  type DireccionHuida,
  type ExpedienteMotor,
  type IncidenteRutas,
  type RutaHuida,
  type SenalRutas,
} from "../index";

// La demo no usa la red: cualquier fetch hace fallar la prueba.
const fetchReal = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = vi.fn(() => {
    throw new Error("La prueba intentó usar la red.");
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = fetchReal;
});

// El escenario de la demo es el del MCP (#50), traducido por backend/agents/src/replay/mcp.ts.
const escenario = ESCENARIOS_EMPAQUETADOS[ESCENARIO_PRINCIPAL] as { inicio: string };
const VERDAD = (escenario as unknown as { verdad: { polilinea: Coordenada[] } }).verdad.polilinea;
const SENALES = (escenario as unknown as { pasos: { tipo: string; senal?: SenalRutas }[] }).pasos
  .filter((p) => p.tipo === "senal")
  .map((p) => p.senal!);
const senal = (id: string) => SENALES.find((s) => s.id === id)!;

/** Origen como lo ubica la llamada: "Kennedy con Manquehue" (punto clave de la red troncal). */
const KENNEDY_MANQUEHUE = NODOS_TRONCAL.find((n) => n.id === "kennedy-manquehue")!.coord;
const llamada = (direccion: DireccionHuida | null = "poniente"): IncidenteRutas => ({
  id: "inc_lcv",
  origen: { lat: KENNEDY_MANQUEHUE[1], lon: KENNEDY_MANQUEHUE[0] },
  hora: escenario.inicio,
  direccion,
  senal_id: "sen_llamada",
  simulada: true,
});

/**
 * El avistamiento en terreno del escenario (simulado): un móvil ve el auto entrar a Kennedy por
 * Costanera Sur a las 21:10:45, al final de `verdad`.
 */
const TERRENO: SenalRutas = senal("sen_demo_lcv_t1");

/** Qué tanto calza una ruta con el trazado real (F1 de las dos fracciones a ≤ 60 m). */
function calce(linea: Coordenada[]): number {
  const a = fraccionSobre(VERDAD, linea, 60);
  const b = fraccionSobre(linea, VERDAD, 60);
  return a + b > 0 ? (2 * a * b) / (a + b) : 0;
}

/** La salida de la candidata que mejor calza con `verdad`, entre todas las candidatas. */
async function salidaDeVerdad(): Promise<{ salida: string; calce: number }> {
  const todas = await rutasProbables(llamada(), { ajustes: { min_rutas: 100, max_rutas: 100, prob_min_ruta: 0 } });
  const mejor = [...todas.rutas].sort((x, y) => calce(y.linea) - calce(x.linea))[0];
  return { salida: mejor.salida.id, calce: calce(mejor.linea) };
}

const suma = (rutas: RutaHuida[]) => rutas.reduce((s, r) => s + r.probabilidad, 0);
const primera = (rutas: RutaHuida[]) => [...rutas].sort((a, b) => b.probabilidad - a.probabilidad)[0];

describe("rutasProbables (#18)", () => {
  it("con solo la llamada, la ruta de verdad queda entre las 3 primeras", async () => {
    const verdad = await salidaDeVerdad();
    expect(verdad.calce).toBeGreaterThan(0.6);
    const r = await rutasProbables(llamada());
    const orden = [...r.rutas].sort((a, b) => b.probabilidad - a.probabilidad).map((x) => x.salida.id);
    expect(orden.slice(0, 3)).toContain(verdad.salida);
  });

  it("devuelve de 3 a 5 rutas R1.. con salida, línea, minutos, aportes y explicación", async () => {
    const { rutas } = await rutasProbables(llamada());
    expect(rutas.length).toBeGreaterThanOrEqual(3);
    expect(rutas.length).toBeLessThanOrEqual(5);
    rutas.forEach((r, i) => {
      expect(r.id).toBe(`R${i + 1}`);
      expect(r.salida.nombre).toBeTruthy();
      expect(["autopista", "limite"]).toContain(r.salida.tipo);
      expect(r.linea.length).toBeGreaterThan(1);
      expect(r.polilinea).toBe(r.linea);
      expect(r.tiempos_s).toHaveLength(r.linea.length);
      expect(r.minutos).toBeGreaterThan(0);
      expect(r.aportes.escape).toBeCloseTo(1.0 * r.terminos.escape, 2);
      expect(r.aportes.direccion).toBeCloseTo(1.5 * r.terminos.direccion, 2);
      expect(r.aportes.historial).toBe(0);
      expect(r.explicacion).toMatch(/^Llega a .+ en \d+(,\d)? min, coincide con «hacia el poniente»\.$/);
      expect(r.explicacion).not.toContain("\n");
      expect(r.fuente).toBe(FUENTE_RUTAS);
    });
    // Mayor probabilidad primero.
    expect(rutas.map((r) => r.probabilidad)).toEqual([...rutas.map((r) => r.probabilidad)].sort((a, b) => b - a));
  });

  it("las probabilidades suman 1 y dos corridas dan lo mismo", async () => {
    const a = await rutasProbables(llamada());
    const b = await rutasProbables(llamada());
    expect(suma(a.rutas)).toBeCloseTo(1, 9);
    expect(a.rutas.reduce((s, r) => s + r.probabilidad_exacta, 0)).toBeCloseTo(1, 9);
    expect(JSON.stringify(a.rutas.map(rutaJSON))).toBe(JSON.stringify(b.rutas.map(rutaJSON)));
    expect(a.supuestos).toEqual(b.supuestos);
  });

  it("cambiar la dirección reportada cambia el orden de las rutas", async () => {
    const poniente = (await rutasProbables(llamada("poniente"))).rutas.map((r) => r.salida.id);
    const oriente = (await rutasProbables(llamada("oriente"))).rutas.map((r) => r.salida.id);
    expect(oriente).not.toEqual(poniente);
    expect(oriente[0]).not.toBe(poniente[0]);
    const sin = await rutasProbables(llamada(null));
    sin.rutas.forEach((r) => expect(r.terminos.direccion).toBe(0));
    expect(sin.supuestos.avisos.join(" ")).toContain("Sin dirección reportada");
  });

  it("supuestos lista pesos, radio, σ y velocidad, con fuente y real o simulado", async () => {
    const { supuestos } = await rutasProbables(llamada());
    expect(supuestos.pesos).toEqual({ escape: 1, direccion: 1.5, historial: 0.5 });
    expect(supuestos.radio_candidatas_m).toBe(6000);
    expect(supuestos.sigma_m).toBe(400);
    expect(supuestos.velocidad.factor).toBe(1);
    expect(supuestos.velocidad.media_kmh).toBeGreaterThan(10);
    expect(supuestos.velocidad.fuente).toContain("Mapbox");
    expect(supuestos.fuente_rutas).toBe("© Mapbox, © OpenStreetMap");
    expect(supuestos.proveedor_rutas).toBe("fixtures");
    expect(supuestos.sin_ruta).toBe(0);
    expect(supuestos.candidatas).toBeGreaterThan(supuestos.salidas_en_radio - 1);
    expect(supuestos.origen_datos).toEqual({ calles: "real", salidas: "real", hechos: "sin_datos", incidente: "simulado" });
  });

  it("los pesos D26 se cambian por parámetro y salen en supuestos", async () => {
    const r = await rutasProbables(llamada(), { parametros: { pesos: { direccion: 0 }, radio_candidatas_m: 3000 } });
    expect(r.supuestos.pesos).toEqual({ escape: 1, direccion: 0, historial: 0.5 });
    expect(r.supuestos.radio_candidatas_m).toBe(3000);
    r.rutas.forEach((x) => expect(x.aportes.direccion).toBe(0));
  });

  it("el historial suma los hechos parecidos a ≤300 m de los últimos 30 días", async () => {
    const base = await rutasProbables(llamada());
    const objetivo = base.rutas[base.rutas.length - 1];
    // La salida de la última ruta: ninguna otra pasa a ≤300 m.
    const punto = objetivo.linea[objetivo.linea.length - 1];
    base.rutas.filter((r) => r !== objetivo).forEach((r) => expect(distanciaALinea(r.linea, punto)).toBeGreaterThan(300));
    const hecho = (dias: number, tipo: string | null = null) => ({
      lat: punto[1],
      lon: punto[0],
      ocurrio_en: new Date(Date.parse(escenario.inicio) - dias * 86_400_000).toISOString(),
      tipo,
      simulado: true,
    });
    const con = await rutasProbables({ ...llamada(), tipo: "robo_vehiculo" }, { hechos: [hecho(3), hecho(10), hecho(45), hecho(5, "hurto")] });
    const misma = con.rutas.find((r) => r.salida.id === objetivo.salida.id)!;
    expect(misma.hechos_cerca).toBe(2); // el de 45 días y el de otro tipo no cuentan
    expect(misma.terminos.historial).toBeGreaterThan(0);
    expect(misma.probabilidad).toBeGreaterThan(objetivo.probabilidad);
    expect(misma.explicacion).toContain("2 hechos parecidos");
    expect(con.supuestos.origen_datos.hechos).toBe("simulado");
  });

  it("acepta el expediente de hack-agents (origen = primera señal con lugar)", async () => {
    const expediente: ExpedienteMotor = {
      incidente: {
        id: "inc_lcv",
        version: 1,
        arma: true,
        huida: { direccion: "poniente", lat: KENNEDY_MANQUEHUE[1], lon: KENNEDY_MANQUEHUE[0], hora: escenario.inicio },
        comuna_actual: "13114",
        senales: ["sen_llamada"],
        procedencia: { huida: ["sen_llamada"] },
        centrales: [{ central: "municipal-13114", unidades: [] }],
        actualizado_en: escenario.inicio,
        simulada: true,
      },
      senales: [],
    };
    const a = await rutasProbables(expediente);
    const b = await rutasProbables(llamada());
    expect(a.incidente_id).toBe("inc_lcv");
    expect(a.rutas.map((r) => [r.salida.id, r.probabilidad])).toEqual(b.rutas.map((r) => [r.salida.id, r.probabilidad]));
  });

  it("con fixtures, un origen sin rutas grabadas usa el punto clave más cercano y lo dice", async () => {
    // Providencia con Pedro de Valdivia según el perfil de zona: a 189 m del punto clave.
    const r = await rutasProbables({ origen: { lat: -33.42358, lon: -70.61245 }, hora: "2026-12-05T23:40:00-03:00", direccion: "norte" });
    expect(r.rutas.length).toBeGreaterThanOrEqual(3);
    expect(r.supuestos.origen.ajustado_a).toBe("providencia-pedro-valdivia");
    expect(r.supuestos.avisos.join(" ")).toContain("punto clave");
  });

  it("sin fixtures ni red no inventa rutas: avisa con un mensaje legible", async () => {
    const r = await rutasProbables(llamada(), { cliente: crearClienteRutas({ fixtures: {} }) });
    expect(r.rutas).toEqual([]);
    expect(r.supuestos.sin_ruta).toBe(r.supuestos.salidas_en_radio);
    expect(r.supuestos.avisos.join(" ")).toContain("No hay fixture");
  });
});

describe("actualizar (#19)", () => {
  const posts = ["sen_demo_lcv_x1", "sen_demo_lcv_x2", "sen_demo_lcv_x3", "sen_demo_lcv_x4"].map(senal);

  it("después de los posts la ruta de verdad es la primera, y tras el avistamiento en terreno supera 85 %", async () => {
    const verdad = (await salidaDeVerdad()).salida;
    const inicio = await rutasProbables(llamada());
    expect(primera(inicio.rutas).salida.id).not.toBe(verdad); // con solo la llamada no es la primera

    const trasPosts = actualizarCon(inicio.rutas, posts);
    expect(primera(trasPosts.rutas).salida.id).toBe(verdad);
    expect(suma(trasPosts.rutas)).toBeCloseTo(1, 9);

    const trasTerreno = actualizar(trasPosts.rutas, TERRENO, { historial: trasPosts.historial });
    const r = trasTerreno.rutas.find((x) => x.salida.id === verdad)!;
    expect(r.probabilidad).toBeGreaterThan(0.85);
    expect(trasTerreno.cambio.explicacion).toMatch(/^El avistamiento en terreno de las 21:10 queda a /);
    expect(trasTerreno.historial.map((c) => c.senal_id)).toEqual([...posts.map((s) => s.id), TERRENO.id]);
  });

  it("un repost no cambia las probabilidades", async () => {
    const inicio = await rutasProbables(llamada());
    const tras1 = actualizar(inicio.rutas, senal("sen_demo_lcv_x1"));
    const tras2 = actualizar(tras1.rutas, senal("sen_demo_lcv_x2"), { historial: tras1.historial });
    expect(tras2.cambio.estado).toBe("eco");
    expect(tras2.cambio.explicacion).toContain("repite sen_demo_lcv_x1");
    expect(tras2.rutas).toEqual(tras1.rutas);
    // Un repost aplicado antes que el original tampoco cuenta.
    expect(actualizar(inicio.rutas, senal("sen_demo_lcv_x2")).rutas).toEqual(inicio.rutas);
    // El mismo texto con otra raíz también es eco (marca eco_de o texto repetido).
    const copia = { ...senal("sen_demo_lcv_x1"), id: "sen_copia", fuente_raiz: "sen_copia" };
    const tras3 = actualizar(tras1.rutas, copia, { historial: tras1.historial });
    expect(tras3.cambio.estado).toBe("eco");
    expect(tras3.rutas).toEqual(tras1.rutas);
    const marcada = actualizar(tras1.rutas, { ...TERRENO, id: "sen_eco", eco_de: TERRENO.id }, { historial: tras1.historial });
    expect(marcada.cambio.estado).toBe("eco");
  });

  it("un avistamiento en terreno con la raíz del crimen no es eco (mundo vivo)", async () => {
    const inicio = await rutasProbables(llamada());
    // El mundo vivo pone el id del crimen como fuente_raiz para unir la señal al incidente.
    const terreno = { ...TERRENO, id: "sen_mundo_t1", fuente_raiz: "LLA-conv_prueba" };
    const tras = actualizar(inicio.rutas, terreno);
    expect(tras.cambio.estado).not.toBe("eco");
    expect(tras.rutas).not.toEqual(inicio.rutas);
    // Un post con la misma raíz sí es eco.
    const post = actualizar(inicio.rutas, { ...senal("sen_demo_lcv_x1"), fuente_raiz: "LLA-conv_prueba" });
    expect(post.cambio.estado).toBe("eco");
  });

  it("una señal a más de 3σ de todas las rutas no cambia nada y queda como no compatible", async () => {
    const inicio = await rutasProbables(llamada());
    // Plaza Baquedano: lejos de todas las rutas a esa hora.
    const lejos: SenalRutas = { ...TERRENO, id: "sen_lejos", fuente: "x", fuente_raiz: "sen_lejos", lat: -33.43718, lon: -70.63451, extracto: "Auto gris en Plaza Baquedano" };
    const r = actualizar(inicio.rutas, lejos);
    expect(r.cambio.estado).toBe("no_compatible");
    expect(r.cambio.rutas.every((f) => f.distancia_m > 1200)).toBe(true);
    expect(r.cambio.explicacion).toContain("No compatible");
    expect(r.rutas).toEqual(inicio.rutas);
  });

  it("cada cambio trae su explicación con distancias por ruta", async () => {
    const inicio = await rutasProbables(llamada());
    const r = actualizar(inicio.rutas, senal("sen_demo_lcv_x1"));
    expect(r.cambio.estado).toBe("aplicada");
    expect(r.cambio.explicacion).toMatch(/^El post de las 21:06 queda a \d+ m de R\d y a (\d+ m|\d+(,\d)? km) de R\d\. R\d pasa de \d+ % a \d+ %\.$/);
    expect(r.cambio.rutas).toHaveLength(inicio.rutas.length);
    r.cambio.rutas.forEach((f, i) => {
      expect(f.antes).toBe(inicio.rutas[i].probabilidad);
      expect(f.despues).toBe(r.rutas[i].probabilidad);
      expect(f.factor).toBeGreaterThanOrEqual(0.5); // confianza 0,5: el factor va de 0,5 a 1
      expect(f.factor).toBeLessThanOrEqual(1);
    });
  });

  it("una señal sin lugar no cambia nada", async () => {
    const inicio = await rutasProbables(llamada());
    const r = actualizar(inicio.rutas, { ...TERRENO, id: "sen_sin", fuente_raiz: "sen_sin", lat: null, lon: null });
    expect(r.cambio.estado).toBe("sin_lugar");
    expect(r.rutas).toEqual(inicio.rutas);
  });

  it("es determinista", async () => {
    const a = actualizarCon((await rutasProbables(llamada())).rutas, [...posts, TERRENO]);
    const b = actualizarCon((await rutasProbables(llamada())).rutas, [...posts, TERRENO]);
    expect(a.rutas.map(rutaJSON)).toEqual(b.rutas.map(rutaJSON));
    expect(a.historial).toEqual(b.historial);
  });
});

describe("D19 por ruta (limites.ts)", () => {
  it("suma la central vecina con el porqué y Carabineros si hay arma", async () => {
    const { rutas } = await rutasProbables(llamada());
    const conArma = centralesPorRutas(rutas, { origen: KENNEDY_MANQUEHUE, arma: true });
    const vitacura = conArma.centrales.find((c) => c.central === "municipal-13132");
    expect(vitacura?.motivo).toMatch(/Regla D19/);
    expect(conArma.centrales.some((c) => c.central === "carabineros")).toBe(true);
    expect(centralesPorRutas(rutas, { origen: KENNEDY_MANQUEHUE, arma: false }).centrales.some((c) => c.central === "carabineros")).toBe(false);
  });

  it("es configurable: con prob_min 90 % la vecina no se suma", async () => {
    const { rutas } = await rutasProbables(llamada());
    const { centrales, comunas } = centralesPorRutas(rutas, {
      origen: KENNEDY_MANQUEHUE,
      arma: true,
      parametros: { ...(await import("../parametros")).conParametros({ sumar_central: { prob_min: 0.9, carabineros_si_arma: false } }) },
    });
    expect(centrales.map((c) => c.central)).toEqual(["municipal-13114"]);
    expect(comunas.find((c) => c.comuna === "13132")?.motivo).toContain("no cumple la regla D19");
  });
});
