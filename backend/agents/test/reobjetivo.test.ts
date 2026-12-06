// Pruebas del re-objetivo por cambio de ruta (#43): la propuesta espera al operador, la unidad
// sigue al punto viejo hasta que confirma y la verdad del criminal no entra. Sin red.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Propuesta, RutaProbable } from "../src/contrato";
import { ACTORES } from "../src/eventos";
import { evaluarPropuesta, propuestaSegunVeredicto } from "../src/incidente/reglas";
import { misionAlDecidir } from "../src/mundo/despacho";
import { unidadDeMovil } from "../src/mundo/flota";
import { MARCA_REOBJETIVO, misionesVigentes, primeraRuta, proponerReobjetivo, esPropuestaDelMundo, type EntradaReobjetivo } from "../src/mundo/reobjetivo";
import { asignarMision, posicionMovil, type Movil } from "../src/mundo/rondas";
import { distanciaM, largoM, puntoALo } from "../../shared/tactico/geo";
import { coord, decision, grafo, incidente, INC, INICIO, MIN, movil, plan, propuesta, punto, rutasDePrueba, T } from "./ayudas-mundo";

const fetchReal = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = vi.fn(() => {
    throw new Error("La prueba intentó usar la red.");
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = fetchReal;
});

let rutas: RutaProbable[] = [];
let vieja: RutaProbable;
let nueva: RutaProbable;
let puntoViejo: { lat: number; lon: number };
let puntoNuevo: { lat: number; lon: number };
let mision: Propuesta;
let enMision: Movil;
const t = T + MIN;

/** Final de una ruta: lo que guarda MundoAgent como ruta_vista. */
const fin = (r: RutaProbable) => r.polilinea[r.polilinea.length - 1];
/** Destino de la ida del móvil ahora. */
const destinoDe = (m: Movil) => m.mision!.ida.geometria.at(-1)!;

beforeAll(async () => {
  rutas = await rutasDePrueba();
  // Dos rutas que terminan en lugares distintos: la vieja era la más probable, la nueva lo es tras la señal.
  const pares = rutas.flatMap((a) => rutas.filter((b) => b !== a && distanciaM(fin(a), fin(b)) > 1000).map((b) => [a, b] as const));
  [vieja, nueva] = pares[0];
  const a = puntoALo(vieja.polilinea, largoM(vieja.polilinea) * 0.7);
  const b = puntoALo(nueva.polilinea, largoM(nueva.polilinea) * 0.7);
  puntoViejo = { lat: a[1], lon: a[0] };
  puntoNuevo = { lat: b[1], lon: b[0] };
  mision = propuesta("lc-r1", { destino: { ...puntoViejo, nombre: "Punto viejo" } });
  enMision = asignarMision(grafo, movil("lc-r1"), T, misionAlDecidir(mision, "confirmada")!);
});

const entrada = (cambios: Partial<EntradaReobjetivo> = {}): EntradaReobjetivo => ({
  incidente: { id: INC, simulada: true },
  plan: plan(rutas, nueva.id, [punto(nueva, "lc-r1", puntoNuevo.lat, puntoNuevo.lon)]),
  propuestas: [mision],
  decisiones: [decision(mision)],
  unidades: [unidadDeMovil(enMision, t)!],
  ruta_vista: fin(vieja),
  ahora: new Date(t).toISOString(),
  ...cambios,
});

describe("re-objetivo: cuándo se propone (#43)", () => {
  it("las rutas de prueba sirven: dos finales distintos y puntos separados", () => {
    expect(rutas.length).toBeGreaterThanOrEqual(2);
    expect(distanciaM(coord(puntoViejo), coord(puntoNuevo))).toBeGreaterThan(150);
    expect(distanciaM(destinoDe(enMision), coord(puntoViejo))).toBeLessThan(5);
  });

  it("la primera vez solo anota la ruta: no propone", async () => {
    const r = await proponerReobjetivo(entrada({ ruta_vista: null }));
    expect(r.cambio).toBe(false);
    expect(r.propuestas).toEqual([]);
    expect(r.ruta_vista).toEqual(fin(nueva));
  });

  it("si la primera ruta no cambió, no propone", async () => {
    const r = await proponerReobjetivo(entrada({ ruta_vista: fin(nueva) }));
    expect(r.cambio).toBe(false);
    expect(r.propuestas).toEqual([]);
  });

  it("sin unidad con misión, no hay a quién proponer", async () => {
    const r = await proponerReobjetivo(entrada({ propuestas: [{ ...mision, estado: "pendiente" }], decisiones: [] }));
    expect(r.cambio).toBe(true);
    expect(r.propuestas).toEqual([]);
  });

  it("una unidad que ya volvió a su ronda no recibe re-objetivo", async () => {
    const r = await proponerReobjetivo(entrada({ unidades: [unidadDeMovil(movil("lc-r1"), t)!] }));
    expect(r.propuestas).toEqual([]);
  });

  it("si el motor no le da punto a la unidad, no inventa uno", async () => {
    const r = await proponerReobjetivo(entrada({ plan: plan(rutas, nueva.id, []) }));
    expect(r.propuestas).toEqual([]);
    expect(r.notas.join(" ")).toContain("lc-r1");
  });

  it("si el punto nuevo es el mismo destino, no propone", async () => {
    const r = await proponerReobjetivo(entrada({ plan: plan(rutas, nueva.id, [punto(nueva, "lc-r1", puntoViejo.lat, puntoViejo.lon)]) }));
    expect(r.propuestas).toEqual([]);
  });

  it("la misión vigente es la última confirmada de cada unidad", () => {
    const otra = propuesta("lc-r1", { id: "P-2", destino: { ...puntoNuevo, nombre: null } });
    const vigentes = misionesVigentes([mision, otra], [decision(mision), decision(otra, "confirmada", new Date(T + 2 * MIN).toISOString())]);
    expect(vigentes.map((p) => p.id)).toEqual(["P-2"]);
    expect(primeraRuta(plan(rutas, nueva.id, []))!.id).toBe(nueva.id);
  });
});

describe("re-objetivo: espera al operador (#43)", () => {
  it("tras el cambio hay una propuesta pendiente y la unidad sigue yendo al punto viejo", async () => {
    const r = await proponerReobjetivo(entrada());
    expect(r.cambio).toBe(true);
    expect(r.propuestas).toHaveLength(1);
    const p = r.propuestas[0];
    expect(p).toMatchObject({ unidad: "lc-r1", central: "municipal-13114", rol: "interceptar", accion: "ruta.cortar", estado: "pendiente", autonomia: "veto", simulada: true });
    expect(p.motivo.startsWith(MARCA_REOBJETIVO)).toBe(true);
    expect(p.motivo).toContain("Se ejecuta en");
    expect(esPropuestaDelMundo(p)).toBe(true);
    expect(distanciaM(coord(p.destino), coord(puntoNuevo))).toBeLessThan(1);
    expect(p.evidencia).toEqual(expect.arrayContaining(nueva.senales));

    // El supervisor la manda a la bandeja de la central dueña: no se ejecuta sola (ventana de veto).
    const v = evaluarPropuesta(p, incidente(), INC, ACTORES.playbook);
    expect(v.resultado).toBe("ejecutar_con_veto");
    expect(v.central_aprueba).toBe("municipal-13114");
    expect(propuestaSegunVeredicto(p, v).estado).toBe("pendiente");

    // Sin decisión, la unidad sigue al punto viejo.
    expect(distanciaM(destinoDe(enMision), coord(puntoViejo))).toBeLessThan(5);
    const medio = posicionMovil(enMision, (t + enMision.mision!.ida.hasta_ms) / 2);
    expect(medio.fase).toBe("ida");
  });

  it("tras confirmar, va al punto nuevo", async () => {
    const p = (await proponerReobjetivo(entrada())).propuestas[0];
    const datos = misionAlDecidir(p, "confirmada");
    expect(datos).not.toBeNull();
    const nuevo = asignarMision(grafo, enMision, t + MIN, datos!);
    expect(distanciaM(destinoDe(nuevo), coord(puntoNuevo))).toBeLessThan(5);
    expect(nuevo.mision!.propuesta_id).toBe(p.id);
    expect(nuevo.mision!.en_escena).toBe(true);
    // Sale desde donde iba, no desde el inicio.
    expect(distanciaM(nuevo.mision!.ida.geometria[0], coord(posicionMovil(enMision, t + MIN)))).toBeLessThan(150);
  });

  it("tras cambiar (ventana de veto), ejecuta la versión cambiada", async () => {
    const p = (await proponerReobjetivo(entrada())).propuestas[0];
    const datos = misionAlDecidir(p, "cambiada");
    expect(datos).not.toBeNull();
    expect(datos!.destino.lat).toBeCloseTo(puntoNuevo.lat);
  });

  it("no se duplica y uno más nuevo reemplaza al pendiente", async () => {
    const r = await proponerReobjetivo(entrada());
    const pendiente = r.propuestas[0];
    const otraVez = await proponerReobjetivo(entrada({ propuestas: [mision, pendiente] }));
    expect(otraVez.propuestas).toEqual([]);

    // La ruta vuelve a cambiar (a la vieja) con otro punto: el pendiente queda reemplazado.
    const otroPunto = puntoALo(vieja.polilinea, largoM(vieja.polilinea) * 0.4);
    const r2 = await proponerReobjetivo(
      entrada({
        plan: plan(rutas, vieja.id, [punto(vieja, "lc-r1", otroPunto[1], otroPunto[0])]),
        propuestas: [mision, pendiente],
        ruta_vista: fin(nueva),
      }),
    );
    expect(r2.propuestas).toHaveLength(1);
    expect(r2.propuestas[0].id).not.toBe(pendiente.id);
    expect(r2.reemplazadas.map((p) => p.id)).toEqual([pendiente.id]);
  });
});

describe("re-objetivo: la verdad no entra (#43, D30)", () => {
  it("la propuesta sale del plan, no de la ruta sorteada", async () => {
    const r = await proponerReobjetivo(entrada());
    const texto = JSON.stringify(r);
    expect(texto).not.toContain("linea");
    expect(texto).not.toContain("ruta_final");
    expect(texto).not.toContain("huida");
    // El destino es el punto que dio el motor en el plan.
    expect(r.propuestas[0].destino).toMatchObject({ lat: puntoNuevo.lat, lon: puntoNuevo.lon });
    expect(r.propuestas[0].ruta).toEqual([]);
  });
});
