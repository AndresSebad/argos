// Pruebas del crimen por llamada (#38) y del criminal del mundo vivo (#39). Sin red: rutas de
// fixtures y un cliente de rutas falso para la matriz.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  velocidadDe,
  ajustarDesvio,
  posicionCriminal,
  revisarCriminal,
  semillaDe,
  sortear,
  trazarHuida,
  type HuidaCriminal,
} from "../src/criminal/criminal";
import { estadoPublico, hallazgoFinal, senalTerreno } from "../src/criminal/vistas";
import { CONFIG } from "../src/config";
import { largoM } from "../../shared/tactico/geo";
import type { ResumenIncidente, Unidad } from "../src/contrato";
import { MARCA_CERCANA, proponerMasCercana } from "../src/mundo/cercana";
import { decidirSenal } from "../src/orquestador/recepcion";
import { etasADestinos, NODOS_TRONCAL, parametrosMotor, rutasProbables, type ClienteRutas, type RutaHuida } from "../src/tactico";
import { crimenLlamadaSchema, senalDeCrimen, turnoCrimen, type CrimenLlamada } from "../src/voz/crimen";
import { validarCrimen } from "../src/voz/http";

const fetchReal = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = vi.fn(() => {
    throw new Error("La prueba intentó usar la red.");
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = fetchReal;
});

const KM = NODOS_TRONCAL.find((n) => n.id === "kennedy-manquehue")!.coord;
const INICIO = "2026-12-06T21:04:00-03:00";
const T0 = Date.parse(INICIO);

let rutas: RutaHuida[] = [];
beforeAll(async () => {
  const r = await rutasProbables({ id: "LLA-prueba", origen: { lat: KM[1], lon: KM[0] }, hora: INICIO, direccion: "poniente", simulada: true });
  rutas = r.rutas;
});

const crimen = (cambios: Partial<CrimenLlamada> = {}): CrimenLlamada => ({
  id: "LLA-conv_prueba",
  conversation_id: "conv_prueba",
  recibido_en: "2026-12-06T21:04:00.000Z",
  actualizado_en: "2026-12-06T21:04:00.000Z",
  version: 1,
  tipo: "portonazo",
  categoria: null,
  gravedad: null,
  lugar: { texto: "Kennedy con Manquehue", nombre: null, comuna: "Las Condes", lat: KM[1], lon: KM[0], precision: "esquina" },
  huida: "por Kennedy hacia el poniente",
  vehiculo: "sedán gris",
  personas: 2,
  arma: "no_se_sabe",
  descripcion: null,
  fuente: "Llamada a la central (agente de voz ElevenLabs)",
  simulado: true,
  ...cambios,
});

const unidad = (id: string, lon: number, lat: number, extra: Partial<Unidad> = {}): Unidad => ({
  id,
  fuerza: "seguridad_municipal",
  central: "municipal-13114",
  comuna: "13114",
  lat,
  lon,
  estado: "disponible",
  actualizada_en: INICIO,
  simulada: true,
  ...extra,
});

describe("sorteo del criminal (D30)", () => {
  it("el motor entrega varias rutas desde Kennedy con Manquehue", () => {
    expect(rutas.length).toBeGreaterThanOrEqual(2);
  });

  it("ajustarDesvio deja la más probable en ≤ 1 − desvío y reparte el exceso por peso", () => {
    const p = ajustarDesvio([0.9, 0.08, 0.02], 0.2);
    expect(p[0]).toBeCloseTo(0.8, 10);
    expect(p[1] / p[2]).toBeCloseTo(4, 6);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(ajustarDesvio([0.5, 0.3, 0.2], 0.2)).toEqual([0.5, 0.3, 0.2]);
  });

  it("misma semilla, misma huida", () => {
    const s = semillaDe("LLA-conv_prueba", null);
    const a = trazarHuida(rutas, s)!;
    const b = trazarHuida(rutas, s)!;
    expect(a).toEqual(b);
    expect(semillaDe("LLA-x", 42)).toBe(42);
  });

  it("semilla de la demo: el auto toma la ruta larga (hay tiempo para cortarla), sin cambio en cruces", () => {
    expect(CONFIG.criminal.semilla).not.toBeNull();
    const larga = [...rutas].sort((a, b) => largoM(b.polilinea) - largoM(a.polilinea))[0];
    const h = trazarHuida(rutas, semillaDe("LLA-cualquiera"))!;
    expect(h.ruta_inicial).toBe(larga.id);
    expect(h.ruta_final).toBe(larga.id);
    expect(h.cambio_en_m).toBeNull();
  });

  it("1000 sorteos: la más probable sale cerca de su probabilidad ajustada y nunca > 1 − desvío", () => {
    const probs = [0.9, 0.07, 0.03];
    const ajustadas = ajustarDesvio(probs, 0.2);
    expect(Math.max(...ajustadas)).toBeLessThanOrEqual(0.8 + 1e-12);
    let primera = 0;
    for (let i = 0; i < 1000; i++) if (sortear(probs, 1000 + i, 0.2) === 0) primera++;
    expect(primera / 1000).toBeGreaterThan(ajustadas[0] - 0.05);
    expect(primera / 1000).toBeLessThan(ajustadas[0] + 0.05);
  });

  it("con velocidad_desde_ruta, el auto va al ritmo que el motor le estima a su ruta (largo / segundos)", () => {
    const conRitmo = { ...CONFIG.criminal, velocidad_desde_ruta: true } as unknown as typeof CONFIG.criminal;
    const h = trazarHuida(rutas, 7, conRitmo)!;
    expect(trazarHuida(rutas, 7)!.velocidad_kmh).toBeUndefined();
    const r = rutas.find((x) => x.id === h.ruta_inicial)!;
    const esperado = (largoM(r.polilinea) / r.segundos) * 3.6;
    expect(h.velocidad_kmh).toBeCloseTo(Math.min(60, Math.max(25, esperado)), 0);
    const sin = trazarHuida(rutas.map((x) => ({ id: x.id, probabilidad: x.probabilidad, polilinea: x.polilinea })), 7, conRitmo)!;
    expect(sin.velocidad_kmh).toBeUndefined();
    expect(velocidadDe(sin)).toBe(CONFIG.criminal.velocidad_auto_kmh);
  });

  it("la posición es función del tiempo y termina al final de la ruta", () => {
    const h = trazarHuida(rutas, 7)!;
    const a = posicionCriminal(h.linea, T0, 40, T0 + 60_000);
    expect(posicionCriminal(h.linea, T0, 40, T0 + 60_000)).toEqual(a);
    expect(a.recorrido_m).toBeCloseTo((40 / 3.6) * 60, 0);
    expect(posicionCriminal(h.linea, T0, 40, T0 + 3_600_000).terminada).toBe(true);
  });
});

describe("revisión del criminal", () => {
  const h = (): HuidaCriminal => trazarHuida(rutas, 11)!;

  it("un móvil a < 150 m lo ve una vez", () => {
    const huida = h();
    const t = T0 + 30_000;
    const p = posicionCriminal(huida.linea, T0, 40, t).punto;
    const vecino = unidad("lc-r1", p[0] + 0.0005, p[1]);
    const r1 = revisarCriminal({ huida, inicio_ms: T0, t_ms: t, unidades: [vecino], cerca_antes: [], con_mision: new Set() });
    expect(r1.nuevos_avistamientos.map((x) => x.unidad.id)).toEqual(["lc-r1"]);
    expect(r1.final).toBeNull();
    const r2 = revisarCriminal({ huida, inicio_ms: T0, t_ms: t, unidades: [vecino], cerca_antes: r1.cerca, con_mision: new Set() });
    expect(r2.nuevos_avistamientos).toEqual([]);
  });

  // El punto de corte: donde pasa el auto 2 min después de T0 + 30 s.
  const corte = (huida: HuidaCriminal) => posicionCriminal(huida.linea, T0, velocidadDe(huida), T0 + 150_000).punto;
  const enPunto = (huida: HuidaCriminal, llega_ms: number, fase: "ida" | "atencion" = "atencion") => {
    const c = corte(huida);
    return unidad("cb-r1", c[0], c[1], {
      estado: "en_ruta",
      mundo_vivo: true,
      mision: { incidente_id: "inc", fase, destino: { lat: c[1], lon: c[0] }, ruta: [], llega_en: new Date(llega_ms).toISOString() },
    });
  };
  const revisar = (huida: HuidaCriminal, t_ms: number, u: Unidad) =>
    revisarCriminal({ huida, inicio_ms: T0, t_ms, unidades: [u], cerca_antes: [], con_mision: new Set([u.id]) });

  it("una patrulla sobre la ruta que todavía va a su punto no atrapa en el acto", () => {
    const huida = h();
    expect(revisar(huida, T0 + 30_000, enPunto(huida, T0 + 60_000, "ida")).final).toBeNull();
  });

  it("la patrulla en su punto atrapa solo cuando el auto llega a ese punto", () => {
    const huida = h();
    const u = enPunto(huida, T0 + 40_000);
    // Ya llegó, pero el auto todavía no pasa por su punto: la persecución sigue.
    expect(revisar(huida, T0 + 60_000, u).final).toBeNull();
    const r = revisar(huida, T0 + 150_000, u);
    expect(r.final).toMatchObject({ resultado: "atrapado", unidad: "cb-r1", central: "municipal-13114" });
    expect(r.final?.texto).not.toMatch(/simulad/i);
  });

  it("la captura no se pierde si el auto pasa el punto entre dos revisiones", () => {
    const huida = h();
    expect(revisar(huida, T0 + 180_000, enPunto(huida, T0 + 40_000)).final?.resultado).toBe("atrapado");
  });

  it("una patrulla que llega después de que el auto pasó no lo atrapa", () => {
    const huida = h();
    expect(revisar(huida, T0 + 200_000, enPunto(huida, T0 + 170_000)).final).toBeNull();
  });

  it("sin captura en max_persecucion_s desde la llamada, se pierde el rastro y escapa", () => {
    const huida = h();
    const p = { ...CONFIG.criminal, radio_escape_m: 1e9 } as unknown as typeof CONFIG.criminal;
    const antes = revisarCriminal({ huida, inicio_ms: T0, t_ms: T0 + (p.max_persecucion_s - 1) * 1000, unidades: [], cerca_antes: [], con_mision: new Set() }, p);
    const largo = posicionCriminal(huida.linea, T0, velocidadDe(huida), T0 + (p.max_persecucion_s - 1) * 1000);
    if (!largo.terminada) expect(antes.final).toBeNull();
    const r = revisarCriminal({ huida, inicio_ms: T0, t_ms: T0 + p.max_persecucion_s * 1000, unidades: [], cerca_antes: [], con_mision: new Set() }, p);
    expect(r.final?.resultado).toBe("escapado");
  });

  it("el tope de tiempo espera a la patrulla que ya va a un punto de la ruta y llega antes", () => {
    const huida = h();
    const v = velocidadDe(huida);
    const largo = posicionCriminal(huida.linea, T0, v, T0 + 3_600_000).recorrido_m;
    const p = { ...CONFIG.criminal, radio_escape_m: 1e9, max_persecucion_s: 30 } as unknown as typeof CONFIG.criminal;
    // Punto de corte al 90 % de la ruta; la patrulla llega 5 s antes que el auto.
    const metros = largo * 0.9;
    const autoLlega = T0 + (metros / (v / 3.6)) * 1000;
    const c = posicionCriminal(huida.linea, T0, v, autoLlega).punto;
    const u = unidad("cb-r1", -70.6, -33.45, {
      estado: "en_ruta",
      mundo_vivo: true,
      mision: { incidente_id: "inc", fase: "ida", destino: { lat: c[1], lon: c[0] }, ruta: [], llega_en: new Date(autoLlega - 5_000).toISOString() },
    });
    const r = revisarCriminal({ huida, inicio_ms: T0, t_ms: T0 + 60_000, unidades: [u], cerca_antes: [], con_mision: new Set(["cb-r1"]) }, p);
    expect(r.final).toBeNull();
    const sola = revisarCriminal({ huida, inicio_ms: T0, t_ms: T0 + 60_000, unidades: [], cerca_antes: [], con_mision: new Set() }, p);
    expect(sola.final?.resultado).toBe("escapado");
  });

  it("escapa si termina la ruta sin que lo alcancen", () => {
    const r = revisarCriminal({ huida: h(), inicio_ms: T0, t_ms: T0 + 3_600_000, unidades: [], cerca_antes: [], con_mision: new Set() });
    expect(r.final?.resultado).toBe("escapado");
  });
});

describe("la verdad no sale", () => {
  it("estado público, señal de terreno y hallazgo final no traen la ruta sorteada", async () => {
    const huida = trazarHuida(rutas, 3)!;
    const indice: ResumenIncidente[] = [
      {
        id: "inc_1",
        version: 2,
        estado: "abierto",
        tipo: "robo_vehiculo",
        gravedad: 4,
        prioridad: null,
        arma: null,
        vehiculo: null,
        comuna_actual: "13114",
        lat: KM[1],
        lon: KM[0],
        ruta_probable: null,
        ultima_senal_en: INICIO,
        centrales: ["municipal-13114"],
        unidades_pedidas: [],
        origen: "llamada",
        fuentes_independientes: 1,
        simulada: true,
      },
    ];
    const t = T0 + 45_000;
    const p = posicionCriminal(huida.linea, T0, 40, t).punto;
    const salidas = [
      JSON.stringify(estadoPublico([unidad("lc-r1", KM[0], KM[1])], indice, INICIO)),
      JSON.stringify(await hallazgoFinal({ crimen_id: "LLA-x", incidente_id: "inc_1", final: { resultado: "escapado", texto: "Simulado: escapó." }, evidencia: [], t: INICIO })),
      JSON.stringify(await senalTerreno({ crimen_id: "LLA-x", unidad: unidad("lc-r1", p[0], p[1]), distancia_m: 90, punto: p, t: INICIO, datos: null })),
    ];
    // Vértices interiores de la ruta (el origen es público: es el lugar del crimen).
    const interiores = huida.linea.slice(2, -1).map((c) => `${c[0]},${c[1]}`);
    for (const s of salidas) {
      expect(s).not.toContain("linea");
      expect(s).not.toContain("ruta_final");
      expect(s).not.toContain(huida.ruta_final === huida.ruta_inicial ? "probabilidades" : huida.ruta_final);
      for (const v of interiores) expect(s).not.toContain(v);
    }
  });
});

describe("crimen por llamada (#38)", () => {
  it("entrada inválida: 400 con errores legibles", () => {
    const r = validarCrimen({ ...crimen(), version: 0, lugar: { texto: "" } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.estado).toBe(400);
    expect(r.cuerpo.detalle.some((d) => d.startsWith("version"))).toBe(true);
    expect(r.cuerpo.detalle.some((d) => d.startsWith("lugar"))).toBe(true);
    expect(validarCrimen("hola").ok).toBe(false);
    expect(validarCrimen(crimen()).ok).toBe(true);
  });

  it("versiones: la primera abre, una mayor corrige, una vieja o repetida se ignora", () => {
    expect(turnoCrimen(null, 1)).toBe("nuevo");
    expect(turnoCrimen(1, 2)).toBe("correccion");
    expect(turnoCrimen(2, 2)).toBe("ignorado");
    expect(turnoCrimen(3, 2)).toBe("ignorado");
  });

  it("la Señal es una llamada simulada con fuente_raiz = id del crimen; sin lat/lon la ubica", async () => {
    const s = await senalDeCrimen(crimen());
    expect(s).toMatchObject({ puerta: "llamada", fuente: "llamada", fuente_raiz: "LLA-conv_prueba", simulada: true, comuna: "13114" });
    expect(s.confianza).toBeGreaterThanOrEqual(0.8);
    const sin = await senalDeCrimen(crimen({ lugar: { ...crimen().lugar, lat: null, lon: null } }));
    expect(sin.lat).not.toBeNull();
  });

  it("la descripción libre conserva nombre, teléfono y patente para identificar el delito", async () => {
    const s = await senalDeCrimen(crimen({ descripcion: "La víctima es Juana Pérez Soto, su fono 9 8765 4321, patente BBCL12" }));
    expect(s.extracto).toContain("Juana Pérez Soto");
    expect(s.extracto).toContain("9 8765 4321");
    expect(s.extracto).toContain("BBCL12");
  });

  it("con precisión comuna no usa el centro de la comuna como punto del crimen", async () => {
    const lugar = { ...crimen().lugar, texto: "algún lugar de Las Condes", nombre: null, lat: -33.41, lon: -70.55, precision: "comuna" as const };
    expect(crimenLlamadaSchema.safeParse(crimen({ lugar })).success).toBe(true);
    const s = await senalDeCrimen(crimen({ lugar }));
    expect(s.comuna).toBe("13114");
    expect([s.lat, s.lon]).not.toEqual([-33.41, -70.55]);
  });

  it("una corrección se une al mismo incidente", async () => {
    const s1 = await senalDeCrimen(crimen());
    const s2 = await senalDeCrimen(crimen({ version: 2, arma: "si", actualizado_en: "2026-12-06T21:05:00.000Z" }));
    expect(s2.id).not.toBe(s1.id);
    const plan = await decidirSenal(
      s2,
      {
        indice: [
          {
            id: "inc_1",
            version: 1,
            estado: "abierto",
            tipo: "robo_vehiculo",
            gravedad: null,
            prioridad: null,
            arma: null,
            vehiculo: null,
            comuna_actual: "13114",
            lat: s1.lat,
            lon: s1.lon,
            ruta_probable: null,
            ultima_senal_en: INICIO,
            centrales: [],
            unidades_pedidas: [],
            origen: "llamada",
            fuentes_independientes: 1,
            simulada: true,
          },
        ],
        registros: [{ senal: s1, t_ms: T0, estado: "abierto", incidente_id: "inc_1" }],
      },
      { mismoHecho: async () => 0 },
    );
    expect(plan.accion).toBe("unida");
    if (plan.accion === "unida") expect(plan.incidente_id).toBe("inc_1");
  });
});

describe("patrulla más cercana (D29, D16)", () => {
  const cliente = (segundos: number[]): ClienteRutas =>
    ({
      proveedor: "fixtures",
      matriz: async () => ({ ok: true, proveedor: "fixtures", fuente: "prueba", claves: [], segundos: segundos.map((s) => [s]), metros: segundos.map(() => [0]) }),
    }) as unknown as ClienteRutas;
  const entrada = (seg: number[], propuestas = []) => ({
    incidente: { id: "inc_1", version: 1, arma: null, simulada: true },
    destino: { lat: KM[1], lon: KM[0], nombre: "Kennedy con Manquehue" },
    unidades: [
      unidad("lc-r1", KM[0] + 0.01, KM[1]),
      unidad("lc-r2", KM[0] + 0.02, KM[1]),
      unidad("cb-r1", KM[0] + 0.03, KM[1], { fuerza: "carabineros", central: "carabineros", comuna: null }),
    ],
    propuestas,
    evidencia: ["sen_1"],
    ahora: "2026-12-06T21:04:00.000Z",
    cliente: cliente(seg),
  });

  it("elige la de menor ETA según la matriz y deja una propuesta pendiente para su central", async () => {
    const r = await proponerMasCercana(entrada([300, 500, 120]));
    expect(r.accion).toBe("proponer");
    if (r.accion !== "proponer") return;
    expect(r.propuesta.unidad).toBe("cb-r1");
    expect(r.propuesta.central).toBe("carabineros");
    expect(r.propuesta.estado).toBe("pendiente");
    expect(r.propuesta.autonomia).toBe("veto");
    expect(r.propuesta.motivo.startsWith(MARCA_CERCANA)).toBe(true);
    expect(["unidad.despachar", "ruta.cortar"]).toContain(r.propuesta.accion);
  });

  it("la ETA es la misma cuenta que «Cambiar» (matriz × factor de emergencia del motor)", async () => {
    const r = await proponerMasCercana(entrada([300, 500, 97]));
    if (r.accion !== "proponer") throw new Error(r.accion);
    const motor = await etasADestinos(
      { matriz: async () => ({ ok: true, proveedor: "fixtures", fuente: "prueba", claves: [], segundos: [[97, 97]], metros: [[0, 0]] }) } as unknown as ClienteRutas,
      [entrada([]).unidades[2]],
      [KM, KM],
      parametrosMotor(),
    );
    expect(r.propuesta.eta).toBe(Math.round(motor.porUnidad.get("cb-r1")![0].segundos));
    expect(r.propuesta.motivo).toContain(`~${Math.max(1, Math.round(r.propuesta.eta! / 60))} min`);
  });

  it("no duplica si el playbook ya propone ese móvil", async () => {
    const primera = await proponerMasCercana(entrada([100, 500, 900]));
    if (primera.accion !== "proponer") throw new Error("esperaba propuesta");
    const delPlaybook = { ...primera.propuesta, id: "pro_playbook", motivo: "Plan táctico" };
    const r = await proponerMasCercana(entrada([100, 500, 900], [delPlaybook] as never));
    expect(r).toMatchObject({ accion: "ya_propuesta", propuesta_id: "pro_playbook" });
  });

  it("si el operador la frenó en la ventana de veto, no se vuelve a proponer (D32)", async () => {
    const primera = await proponerMasCercana(entrada([100, 500, 900]));
    if (primera.accion !== "proponer") throw new Error("esperaba propuesta");
    const frenada = { ...primera.propuesta, estado: "frenada" as const };
    const r = await proponerMasCercana(entrada([100, 500, 900], [frenada] as never));
    expect(r).toMatchObject({ accion: "ya_propuesta", propuesta_id: primera.propuesta.id });
  });
});
