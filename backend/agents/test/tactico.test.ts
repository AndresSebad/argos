// Pruebas del plan táctico (motor compartido en backend/shared/tactico, por el adaptador
// src/tactico). Caso: portonazo con arma en Av. Kennedy con Manquehue (Las Condes) y huida al
// poniente y luego al norte, hacia Vitacura. Todo simulado, sin red: usa la red troncal y las
// rutas de Mapbox grabadas como fixtures (D20).

import { describe, expect, it } from "vitest";
import { largoM } from "../../shared/tactico/geo";
import { ESCENARIO_PRINCIPAL, ESCENARIOS_EMPAQUETADOS } from "../data/escenarios/index";
import { CONFIG } from "../src/config";
import type { Coordenada, DireccionHuida, Escenario, Expediente, Incidente, PlanTurno, Senal, Unidad } from "../src/contrato";
import { armarPlan } from "../src/playbooks/plan";

// Estas pruebas están calibradas sobre el escenario del replay, escrito con el auto a la
// velocidad de Mapbox y con la regla del arma (solo Carabineros intercepta). Se fijan esos
// supuestos; los defaults del mundo vivo se prueban en test/velocidades.test.ts.
Object.assign(CONFIG.tactico, { factor_velocidad_huida: 1, arma_restringe_municipal: true });
import {
  cargarGrafo,
  clienteRutas,
  comunaDe,
  distanciaALinea,
  distanciaM,
  duracionMs,
  crearClienteRutas,
  fraccionSobre,
  FUENTE_RUTAS,
  grafoEmpaquetado,
  hashCorto,
  planTactico,
  puntoDeCruce,
  proyectar,
  rumbo,
  tramosPorComuna,
} from "../src/tactico";

// Estas pruebas miden la ventana de veto (D32): la fijan en 15 s (por defecto es 0, sin ventana).
Object.assign(CONFIG.autonomia, { veto_s: 15 });


// ─── Caso ────────────────────────────────────────────────────────────────────

const T0 = "2026-12-05T21:04:00-03:00";
const LAS_CONDES = "13114";
const VITACURA = "13132";

const KENNEDY_MANQUEHUE: Coordenada = [-70.57118, -33.39793];
const PARQUE_ARAUCO: Coordenada = [-70.57817, -33.40223];
const KENNEDY_ALONSO: Coordenada = [-70.58448, -33.40348];
const ALONSO_VITACURA: Coordenada = [-70.59404, -33.40195];

function senal(id: string, c: Coordenada, hora: string, direccion: DireccionHuida | null): Senal {
  return {
    id,
    puerta: id === "sen_llamada" ? "llamada" : "monitoreo",
    fuente: id === "sen_llamada" ? "llamada" : "x",
    url: null,
    extracto: "",
    comuna: null,
    comunas_posibles: [],
    lat: c[1],
    lon: c[0],
    ocurrio_en: hora,
    recibida_en: hora,
    confianza: 0.8,
    fuente_raiz: id,
    clasificacion: null,
    datos: direccion
      ? {
          tipo: "robo_vehiculo",
          arma: true,
          vehiculo: null,
          ocupantes: 2,
          huida: { direccion, punto: null, lat: c[1], lon: c[0], hora },
          lugar: null,
          incertidumbre: [],
        }
      : null,
    simulada: true,
  };
}

const S_LLAMADA = senal("sen_llamada", KENNEDY_MANQUEHUE, T0, "poniente");
const S_PARQUE = senal("sen_parque", PARQUE_ARAUCO, "2026-12-05T21:07:00-03:00", null);
// La cámara es un avistamiento firme: si no calza con ninguna ruta (a más de 3σ), re-ancla las
// rutas; si calza, solo las mueve, como los posts (x).
const S_CAMARA = { ...senal("sen_camara", KENNEDY_ALONSO, "2026-12-05T21:09:00-03:00", "norte"), fuente: "camara" };
const S_VITACURA = senal("sen_vitacura", ALONSO_VITACURA, "2026-12-05T21:10:00-03:00", null);

function incidente(senales: Senal[], extra: Partial<Incidente> = {}): Incidente {
  return {
    id: "inc_kennedy",
    version: senales.length,
    estado: "abierto",
    tipo: "robo_vehiculo",
    gravedad: 4,
    prioridad: "alta",
    arma: true,
    vehiculo: { marca_modelo: "sedán", color: "gris", patente: null, descripcion: "auto gris tipo sedán" },
    huida: { direccion: "poniente", punto: "Av. Kennedy al poniente", lat: null, lon: null, hora: T0 },
    comuna_actual: LAS_CONDES,
    ruta_probable: null,
    senales: senales.map((s) => s.id),
    procedencia: { huida: ["sen_llamada"] },
    centrales: [{ central: "municipal-13114", motivo: "origen", sumada_en: T0, no_confirmado: false, unidades: [] }],
    origen: "llamada",
    fuentes_independientes: senales.length,
    abierto_en: T0,
    actualizado_en: T0,
    cerrado_en: null,
    playbook_id: null,
    simulada: true,
    ...extra,
  };
}

function expediente(senales: Senal[], extra: Partial<Incidente> = {}): Expediente {
  return {
    incidente: incidente(senales, extra),
    senales,
    razones_union: {},
    prediccion: null,
    zona: null,
    plan: null,
    puntos: [],
    propuestas: [],
    decisiones: [],
    hallazgos: [],
    consultas: [],
    mensajes: [],
    avisos: [],
    sin_cobertura: [],
    especialistas: [],
    unidades: [],
    ultimo_seq: 0,
    t: null,
  };
}

function unidad(
  id: string,
  fuerza: Unidad["fuerza"],
  central: string,
  comuna: string | null,
  c: Coordenada,
  estado: Unidad["estado"] = "disponible",
): Unidad {
  return { id, fuerza, central, comuna, lat: c[1], lon: c[0], estado, actualizada_en: T0, simulada: true };
}

/** Las unidades del escenario del MCP (backend/mcp/src/escenario.ts), en el formato del contrato. */
const UNIDADES: Unidad[] = [
  unidad("LC-M12", "seguridad_municipal", "municipal-13114", LAS_CONDES, [-70.5685, -33.401]),
  unidad("LC-M07", "seguridad_municipal", "municipal-13114", LAS_CONDES, [-70.56728, -33.40872]),
  unidad("LC-B03", "seguridad_municipal", "municipal-13114", LAS_CONDES, [-70.575, -33.405], "ocupada"),
  unidad("VI-M04", "seguridad_municipal", "municipal-13132", VITACURA, [-70.58336, -33.39721]),
  unidad("VI-M02", "seguridad_municipal", "municipal-13132", VITACURA, [-70.5985, -33.4005]),
  unidad("CB-P1", "carabineros", "carabineros", null, [-70.575, -33.41]),
  unidad("CB-P2", "carabineros", "carabineros", null, [-70.59, -33.398]),
];

const DESPUES_LLAMADA = "2026-12-05T21:05:00-03:00";
const DESPUES_CAMARA = "2026-12-05T21:09:30-03:00";

/** Salida de la ruta que el auto toma de verdad en el escenario las-condes-vitacura. */
const SALIDA_VERDAD = "acceso-kennedy-costanera-sur";

/** Área aproximada de un anillo en grados² (fórmula del cordón). */
function area(anillo: Coordenada[]): number {
  let s = 0;
  for (let i = 1; i < anillo.length; i++) s += anillo[i - 1][0] * anillo[i][1] - anillo[i][0] * anillo[i - 1][1];
  return Math.abs(s / 2);
}

// ─── Geometría y comunas ─────────────────────────────────────────────────────

describe("geometría y comunas", async () => {
  it("reconoce la comuna de puntos conocidos (límites BCN)", async () => {
    expect(comunaDe(KENNEDY_MANQUEHUE)).toBe(LAS_CONDES);
    expect(comunaDe(ALONSO_VITACURA)).toBe(VITACURA);
    expect(comunaDe([-70.614, -33.4247])).toBe("13123"); // Av. Providencia con Pedro de Valdivia
    expect(comunaDe([-70.5185, -33.353])).toBe("13115"); // La Dehesa
    expect(comunaDe([-71.5, -33])).toBeNull();
  });

  it("encuentra el punto de cruce entre Las Condes y Vitacura", async () => {
    const cruce = puntoDeCruce(KENNEDY_ALONSO, ALONSO_VITACURA)!;
    expect(cruce).not.toBeNull();
    expect(distanciaM(cruce, KENNEDY_ALONSO)).toBeLessThan(distanciaM(KENNEDY_ALONSO, ALONSO_VITACURA));
    expect(puntoDeCruce(KENNEDY_MANQUEHUE, PARQUE_ARAUCO)).toBeNull();
  });

  it("corta una línea por comuna en orden de recorrido", async () => {
    const tramos = tramosPorComuna([KENNEDY_MANQUEHUE, [-70.58, -33.42], [-70.614, -33.4247]]);
    expect(tramos.map((t) => t.comuna)).toEqual([LAS_CONDES, "13123"]);
    expect(tramos[0].desde_m).toBe(0);
    expect(tramos[1].desde_m).toBeCloseTo(tramos[0].hasta_m, 5);
  });

  it("calcula distancias y rumbos", async () => {
    expect(distanciaM(KENNEDY_MANQUEHUE, KENNEDY_ALONSO)).toBeGreaterThan(1200);
    expect(distanciaM(KENNEDY_MANQUEHUE, KENNEDY_ALONSO)).toBeLessThan(1500);
    const r = rumbo(KENNEDY_MANQUEHUE, KENNEDY_ALONSO); // Kennedy al poniente: oeste-suroeste
    expect(r).toBeGreaterThan(230);
    expect(r).toBeLessThan(270);
  });
});

// ─── Red y tiempos (D20) ─────────────────────────────────────────────────────

describe("red y tiempos de viaje", async () => {
  it("usa las rutas de Mapbox grabadas y cita la fuente", async () => {
    const g = grafoEmpaquetado();
    expect(g.nodos.size).toBeGreaterThan(20);
    expect(g.fuente_tiempos).toContain(FUENTE_RUTAS);
    expect(g.proveedor).toBe("fixtures");
    expect(g.conteo.linea_recta).toBe(0);
    expect(g.conteo.con_ruta).toBe(g.conteo.total);
    for (const t of g.tramos) {
      expect(t.t_unidad_s).toBeGreaterThan(0);
      expect(t.distancia_m).toBeGreaterThan(0);
      expect(t.linea_recta).toBe(false);
    }
  });

  it("sin rutas grabadas no inventa: sin rutas ni propuestas, zona en círculo y lo dice", async () => {
    const r = await planTactico(expediente([S_LLAMADA]), UNIDADES, null, DESPUES_LLAMADA, { cliente: crearClienteRutas({ fixtures: {} }) });
    expect(r.prediccion.rutas).toEqual([]);
    expect(r.propuestas_base).toEqual([]);
    expect(r.zona!.isocronas.length).toBe(3);
    expect(r.supuestos.avisos.join(" ")).toContain("círculos");
    expect(r.notas.join(" ")).toContain("Sin rutas por calle");
  });

  it("en replay usa fixtures aunque pidan Mapbox, sin red", async () => {
    const cliente = clienteRutas({ MODO: "replay", RUTAS_PROVEEDOR: "mapbox", MAPBOX_TOKEN: "pk.prueba" });
    expect(cliente.proveedor).toBe("fixtures");
    const g = await cargarGrafo({ MODO: "replay" });
    expect(g.proveedor).toBe("fixtures");
    expect(g.conteo.linea_recta).toBe(0);
    expect(await cargarGrafo({ MODO: "replay" })).toBe(g);
  });

  it("mixto usa la fixture y, si falta, Mapbox con caché; sin token no sale a la red", async () => {
    expect(clienteRutas({ MODO: "vivo", RUTAS_PROVEEDOR: "mixto" }).proveedor).toBe("mixto");
    let llamadas = 0;
    const respuesta = { code: "Ok", routes: [{ geometry: { coordinates: [[-70.6, -33.4], [-70.61, -33.41]] }, distance: 1500, duration: 120 }] };
    const f = (async () => {
      llamadas += 1;
      return new Response(JSON.stringify(respuesta), { status: 200 });
    }) as unknown as typeof fetch;
    const mixto = crearClienteRutas({ proveedor: "mixto", token: "pk.prueba", fetch: f });
    const a = await mixto.ruta([-70.6001, -33.4001], [-70.6101, -33.4101]);
    const b = await mixto.ruta([-70.6001, -33.4001], [-70.6101, -33.4101]);
    expect(a.ok && b.ok).toBe(true);
    expect(llamadas).toBe(1);
    // Con fixture no llama a Mapbox.
    const conFixture = await mixto.ruta(KENNEDY_MANQUEHUE, PARQUE_ARAUCO);
    expect(llamadas).toBe(1);
    expect(conFixture.ok || (!conFixture.ok && conFixture.codigo !== "red")).toBe(true);
    const sinToken = await crearClienteRutas({ proveedor: "mixto" }).ruta([-70.6002, -33.4002], [-70.6102, -33.4102]);
    expect(sinToken.ok).toBe(false);
    if (!sinToken.ok) expect(sinToken.codigo).toBe("sin_fixture");
  });

  it("las ETAs de las unidades salen de la matriz grabada", async () => {
    // Las posiciones iniciales del escenario las-condes-vitacura están grabadas.
    const escenario = [
      unidad("lc-m12", "seguridad_municipal", "municipal-13114", LAS_CONDES, [-70.5685, -33.401]),
      unidad("cb-p1", "carabineros", "carabineros", null, [-70.575, -33.41]),
    ];
    const r = await planTactico(expediente([S_LLAMADA]), escenario, null, DESPUES_LLAMADA);
    expect(r.supuestos.etas_total).toBe(2);
    expect(r.supuestos.fuente_rutas).toContain(FUENTE_RUTAS);
  });

  it("cada salida trae los supuestos D19 y D26 y dice qué es real y qué simulado", async () => {
    const r = await planTactico(expediente([S_LLAMADA]), UNIDADES, null, DESPUES_LLAMADA);
    expect(r.supuestos.pesos).toEqual({ escape: 1, direccion: 1.5, historial: 0.5 });
    expect(r.supuestos.sigma_m).toBe(400);
    expect(r.supuestos.radio_candidatas_m).toBe(6000);
    expect(r.supuestos.sumar_central).toEqual({ prob_min: 0.3, minutos_al_limite: 3, carabineros_si_arma: true });
    expect(r.origen_datos).toEqual({ calles: "real", limites_comunales: "real", unidades: "simulado", avistamientos: "simulado" });
  });
});

// ─── Plan táctico: caso Las Condes → Vitacura ────────────────────────────────

describe("plan táctico, recién llamado (huida al poniente)", async () => {
  const r = await planTactico(expediente([S_LLAMADA]), UNIDADES, null, DESPUES_LLAMADA);

  it("da 2 o 3 rutas probables, ordenadas, que suman 1", async () => {
    const rutas = r.prediccion.rutas;
    expect(rutas.length).toBeGreaterThanOrEqual(2);
    expect(rutas.length).toBeLessThanOrEqual(3);
    const suma = rutas.reduce((s, x) => s + x.probabilidad, 0);
    expect(suma).toBeCloseTo(1, 2);
    for (let i = 1; i < rutas.length; i++) expect(rutas[i - 1].probabilidad).toBeGreaterThanOrEqual(rutas[i].probabilidad);
    expect(rutas[0].senales).toContain("sen_llamada");
  });

  it("la ruta más probable va al poniente", async () => {
    const linea = r.prediccion.rutas[0].polilinea;
    expect(linea[linea.length - 1][0]).toBeLessThan(KENNEDY_MANQUEHUE[0]);
  });

  it("arma la zona de búsqueda con isócronas que crecen", async () => {
    expect(r.zona).not.toBeNull();
    const iso = r.zona!.isocronas;
    expect(iso.map((i) => i.minutos)).toEqual([2, 5, 10]);
    expect(area(iso[1].poligono[0])).toBeGreaterThan(area(iso[0].poligono[0]));
    expect(area(iso[2].poligono[0])).toBeGreaterThan(area(iso[1].poligono[0]));
    expect(r.zona!.ultimo_avistamiento.senal_id).toBe("sen_llamada");
    expect(r.prediccion.area_alcanzable).not.toBeNull();
  });

  it("marca Vitacura en la ruta y propone sumar su central", async () => {
    const vitacura = r.comunas_en_ruta.find((c) => c.comuna === VITACURA)!;
    expect(vitacura).toBeDefined();
    expect(vitacura.sumar).toBe(true);
    expect(vitacura.central).toBe("municipal-13132");
    const origen = r.comunas_en_ruta.find((c) => c.comuna === LAS_CONDES)!;
    expect(origen.actual).toBe(true);
  });

  it("con arma, solo Carabineros intercepta y la seguridad municipal sigue u observa", async () => {
    expect(r.propuestas_base.length).toBeGreaterThan(0);
    for (const p of r.propuestas_base) {
      const u = UNIDADES.find((x) => x.id === p.unidad)!;
      if (p.rol === "interceptar") expect(u.fuerza).toBe("carabineros");
      if (u.fuerza === "seguridad_municipal") {
        expect(["seguir", "observar"]).toContain(p.rol);
        expect(p.motivo).toContain("sin interceptar");
      }
    }
    expect(r.propuestas_base.some((p) => p.rol === "interceptar")).toBe(true);
    expect(r.propuestas_base.some((p) => p.rol === "seguir" && p.central === "municipal-13114")).toBe(true);
  });

  it("cada propuesta espera a una persona de la central dueña de la unidad", async () => {
    for (const p of r.propuestas_base) {
      const u = UNIDADES.find((x) => x.id === p.unidad)!;
      expect(p.central).toBe(u.central);
      expect(p.autonomia).toBe("aprobacion");
      expect(p.estado).toBe("pendiente");
      expect(p.vence_en).not.toBeNull();
      expect(p.simulada).toBe(true);
      expect(p.evidencia).toContain("sen_llamada");
      expect(p.ruta.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("no asigna unidades ocupadas ni de la cobertura mínima", async () => {
    const asignadas = new Set(r.propuestas_base.map((p) => p.unidad));
    expect(asignadas.has("LC-B03")).toBe(false);
    for (const c of r.cobertura_minima) expect(asignadas.has(c.unidad)).toBe(false);
    expect(r.cobertura_minima.length).toBeGreaterThan(0);
    expect(new Set(r.propuestas_base.map((p) => p.unidad)).size).toBe(r.propuestas_base.length);
  });

  it("la seguridad municipal solo trabaja en su comuna", async () => {
    for (const p of r.propuestas_base) {
      const u = UNIDADES.find((x) => x.id === p.unidad)!;
      if (u.fuerza === "seguridad_municipal") expect(comunaDe([p.destino.lon, p.destino.lat])).toBe(u.comuna);
    }
  });

  it("los puntos de intercepción tienen margen positivo", async () => {
    const conUnidad = r.intercepciones.filter((p) => p.unidad);
    expect(conUnidad.length).toBeGreaterThan(0);
    for (const p of conUnidad) {
      expect(p.margen).toBe(p.eta_auto - p.eta_unidad!);
      expect(p.margen!).toBeGreaterThanOrEqual(30);
    }
  });

  it("es determinista: misma entrada, misma salida", async () => {
    const otra = await planTactico(expediente([S_LLAMADA]), UNIDADES, null, DESPUES_LLAMADA);
    expect(JSON.stringify(otra)).toBe(JSON.stringify(r));
  });

  it("el PlanTactico del contrato lista lo mismo", async () => {
    expect(r.plan.incidente_id).toBe("inc_kennedy");
    expect(r.plan.propuestas).toEqual(r.propuestas_base.map((p) => p.id));
    expect(r.plan.puntos).toEqual(r.intercepciones);
    expect(r.plan.sin_cobertura).toEqual(r.tramos_sin_cobertura);
    expect(r.plan.cobertura_minima).toEqual(r.cobertura_minima.map((c) => c.unidad));
  });
});

it("propone un corte para la llamada de demo dentro del plazo del auto y con margen para el veto", async () => {
  const llamada = { ...S_LLAMADA, fuente_raiz: "LLA-ensayo" };
  const e = expediente([llamada]);
  const ahora = new Date(Date.parse(T0) + 20_000).toISOString();
  const unidades = [
    { ...UNIDADES[0], mundo_vivo: true },
    { ...UNIDADES[6], mundo_vivo: true },
  ];
  const r = await armarPlan({
    expediente: e,
    unidades,
    ahora,
    ahora_demo: () => ahora,
    tipo_plan: "huida",
    cliente: clienteRutas({ MODO: "replay" }),
  });
  const corte = r?.propuestas.find((p) => p.accion === "ruta.cortar");
  expect(corte?.unidad).toBe("CB-P2");
  expect(r?.propuestas.every((p) => p.unidad !== "LC-M12")).toBe(true);
  const punto = r?.plan.puntos.find((p) => p.unidad === corte?.unidad);
  const r3 = r?.plan.prediccion.rutas.find((ruta) => ruta.id === "R3");
  const proyeccion = proyectar(r3!.polilinea, [punto!.lon, punto!.lat]);
  // El punto está en el tramo que R3 comparte con la ruta del punto: el plan espera al auto al
  // ritmo de esa ruta (su duración del motor) o, sin ella, a velocidad_auto_kmh.
  const rutaPunto = r?.plan.prediccion.rutas.find((ruta) => ruta.id === punto!.ruta)!;
  const enRuta = proyectar(rutaPunto.polilinea, [punto!.lon, punto!.lat]).metros;
  const llegada = rutaPunto.duracion_s
    ? (enRuta / largoM(rutaPunto.polilinea)) * rutaPunto.duracion_s
    : enRuta / (CONFIG.criminal.velocidad_auto_kmh / 3.6);
  expect(proyeccion.distancia).toBeLessThan(CONFIG.criminal.radio_atrapado_m);
  expect(llegada).toBeGreaterThanOrEqual(119); // ETA redondeada a segundos.
  expect(llegada).toBeLessThan(CONFIG.criminal.max_persecucion_s);
  expect(punto!.eta_auto + 20).toBeCloseTo(llegada, 0);
  expect(punto!.eta_auto - punto!.eta_unidad!).toBeGreaterThan(CONFIG.autonomia.veto_s);
  expect(r?.plan.propuestas).toContain(corte?.id);

  const vence = new Date(Date.parse(ahora) + CONFIG.autonomia.veto_s * 1000).toISOString();
  const vigente = { ...corte!, autonomia: "veto" as const, vence_en: vence };
  const despues = new Date(Date.parse(ahora) + 1000).toISOString();
  const replan = await armarPlan({
    expediente: { ...e, plan: r!.plan, propuestas: [vigente] },
    unidades,
    ahora: despues,
    ahora_demo: () => despues,
    tipo_plan: "huida",
    cliente: clienteRutas({ MODO: "replay" }),
  });
  expect(replan?.propuestas).toContainEqual(vigente);
});

describe("plan táctico, después de la cámara (dobla al norte en Alonso de Córdova)", async () => {
  const r = await planTactico(expediente([S_LLAMADA, S_PARQUE, S_CAMARA]), UNIDADES, null, DESPUES_CAMARA);

  it("estima la velocidad con los dos últimos avistamientos", async () => {
    expect(r.notas.join(" ")).toContain("estimada");
    expect(r.zona!.ultimo_avistamiento.senal_id).toBe("sen_camara");
  });

  it("el post y la cámara mueven las probabilidades: la cámara calza con una ruta y no re-ancla", async () => {
    expect(r.cambios.map((c) => c.senal_id)).toEqual(["sen_parque", "sen_camara"]);
    expect(r.cambios.map((c) => c.estado)).toEqual(["aplicada", "aplicada"]);
    expect(r.notas.join(" ")).not.toContain("re-ancladas");
    // Las rutas siguen partiendo del origen (la llamada).
    for (const ruta of r.prediccion.rutas) {
      expect(distanciaM(ruta.polilinea[0], KENNEDY_MANQUEHUE)).toBeLessThan(400);
      expect(ruta.duracion_s).toBeGreaterThan(0);
    }
    expect(r.prediccion.rutas.some((x) => tramosPorComuna(x.polilinea).some((t) => t.comuna === VITACURA))).toBe(true);
  });

  it("un avistamiento firme que no calza con ninguna ruta (a más de 3σ) re-ancla las rutas en su punto", async () => {
    // Cámara en Providencia a las 21:06: a esa hora ninguna ruta llega tan lejos.
    const lejos: Coordenada = [-70.6112, -33.4198];
    const s = { ...senal("sen_camara_lejos", lejos, "2026-12-05T21:06:00-03:00", null), fuente: "camara" };
    const x = await planTactico(expediente([S_LLAMADA, s]), UNIDADES, null, "2026-12-05T21:06:30-03:00");
    expect(x.cambios).toEqual([]);
    expect(x.notas.join(" ")).toContain("re-ancladas en la señal sen_camara_lejos");
    expect(x.prediccion.rutas.length).toBeGreaterThan(0);
    for (const ruta of x.prediccion.rutas) {
      expect(distanciaM(ruta.polilinea[0], lejos)).toBeLessThan(400);
      expect(ruta.senales).toContain("sen_camara_lejos");
    }
  });

  it("la zona se cierra sobre el último avistamiento y vuelve a crecer", async () => {
    const antes = await planTactico(expediente([S_LLAMADA, S_PARQUE, S_CAMARA]), UNIDADES, null, "2026-12-05T21:14:00-03:00");
    const ahora = await planTactico(expediente([S_LLAMADA, S_PARQUE, S_CAMARA]), UNIDADES, null, "2026-12-05T21:09:20-03:00");
    expect(area(ahora.prediccion.area_alcanzable![0])).toBeLessThan(area(antes.prediccion.area_alcanzable![0]));
  });

  it("con arma, la seguridad municipal no intercepta y Vitacura se suma (D19)", async () => {
    for (const p of r.propuestas_base) if (p.central !== "carabineros") expect(p.rol).not.toBe("interceptar");
    expect(r.centrales_a_sumar.map((c) => c.central)).toContain("municipal-13132");
  });
});

describe("cruce de límite comunal", async () => {
  it("emite limite.cruzado cuando el último avistamiento está en otra comuna", async () => {
    const r = await planTactico(expediente([S_LLAMADA, S_PARQUE, S_CAMARA, S_VITACURA]), UNIDADES, null, "2026-12-05T21:10:20-03:00");
    expect(r.limite_cruzado).not.toBeNull();
    expect(r.limite_cruzado).toMatchObject({ desde: LAS_CONDES, hacia: VITACURA, hora: S_VITACURA.ocurrio_en });
    expect(r.comunas_en_ruta[0]).toMatchObject({ comuna: VITACURA, actual: true });
  });

  it("no emite cruce si sigue en la misma comuna", async () => {
    const r = await planTactico(expediente([S_LLAMADA, S_PARQUE]), UNIDADES, null, "2026-12-05T21:07:30-03:00");
    expect(r.limite_cruzado).toBeNull();
  });
});

describe("reglas de asignación", async () => {
  it("sin arma, la seguridad municipal tampoco intercepta (sigue, observa y reporta)", async () => {
    const r = await planTactico(expediente([S_LLAMADA], { arma: false }), UNIDADES, null, DESPUES_LLAMADA);
    for (const p of r.propuestas_base) {
      if (p.rol === "interceptar") expect(p.central).toBe("carabineros");
      expect(p.motivo).not.toContain("Hay un arma");
    }
  });

  it("sin Carabineros disponibles quedan tramos sin cobertura para la central de cada comuna", async () => {
    const sinCarabineros = UNIDADES.map((u) => (u.fuerza === "carabineros" ? { ...u, estado: "ocupada" as const } : u));
    const r = await planTactico(expediente([S_LLAMADA]), sinCarabineros, null, DESPUES_LLAMADA);
    expect(r.propuestas_base.some((p) => p.rol === "interceptar")).toBe(false);
    expect(r.tramos_sin_cobertura.length).toBeGreaterThan(0);
    for (const t of r.tramos_sin_cobertura) {
      expect(t.central).toBe(`municipal-${t.comuna}`);
      expect(t.incidente_id).toBe("inc_kennedy");
      expect(t.tramo.length).toBeGreaterThanOrEqual(2);
    }
    expect(r.intercepciones.some((p) => p.unidad === null)).toBe(true);
  });

  it("la cobertura mínima respeta el plan de turno", async () => {
    const plan: PlanTurno = {
      id: "pt_1",
      comuna: LAS_CONDES,
      inicio: "2026-12-05T20:00:00-03:00",
      fin: "2026-12-06T04:00:00-03:00",
      sectores: [
        { sector: "El Golf", unidades: ["LC-M12"], dano_esperado: 8 },
        { sector: "San Carlos", unidades: ["LC-M07"], dano_esperado: 0 },
      ],
      fuente: "Carabineros, semana 48/2026",
      generado_en: T0,
      simulada: true,
    };
    const r = await planTactico(expediente([S_LLAMADA]), UNIDADES, plan, DESPUES_LLAMADA);
    const lc = r.cobertura_minima.filter((c) => c.comuna === LAS_CONDES);
    expect(lc.map((c) => c.unidad)).toEqual(["LC-M12"]);
    expect(lc[0].motivo).toContain("Carabineros, semana 48/2026");
    expect(r.propuestas_base.some((p) => p.unidad === "LC-M12")).toBe(false);
  });

  it("el respaldo de Jev sube la probabilidad de una ruta", async () => {
    const base = await planTactico(expediente([S_LLAMADA]), UNIDADES, null, DESPUES_LLAMADA);
    const segunda = base.prediccion.rutas[1];
    const con = await planTactico(expediente([S_LLAMADA]), UNIDADES, null, DESPUES_LLAMADA, {
      respaldo: { [segunda.id]: ["sen_jev_1"] },
    });
    const misma = con.prediccion.rutas.find((x) => x.id === segunda.id)!;
    expect(misma.probabilidad).toBeGreaterThan(segunda.probabilidad);
    expect(misma.senales).toContain("sen_jev_1");
  });
});

describe("casos límite", async () => {
  it("sin lugar no hay rutas ni zona, y lo dice", async () => {
    const sinLugar = { ...S_LLAMADA, lat: null, lon: null };
    const r = await planTactico(expediente([sinLugar]), UNIDADES, null, DESPUES_LLAMADA);
    expect(r.prediccion.rutas).toEqual([]);
    expect(r.zona).toBeNull();
    expect(r.propuestas_base).toEqual([]);
    expect(r.notas[0]).toContain("Sin último punto conocido");
  });

  it("acepta un Incidente solo, con la huida como último punto", async () => {
    const inc = incidente([S_LLAMADA], {
      huida: { direccion: "poniente", punto: "Kennedy con Manquehue", lat: KENNEDY_MANQUEHUE[1], lon: KENNEDY_MANQUEHUE[0], hora: T0 },
    });
    const r = await planTactico(inc, UNIDADES, null, DESPUES_LLAMADA);
    expect(r.prediccion.rutas.length).toBeGreaterThan(0);
    expect(r.zona!.ultimo_avistamiento.senal_id).toBe("sen_llamada");
  });

  it("dirección desconocida reparte la probabilidad", async () => {
    const r = await planTactico(
      expediente([{ ...S_LLAMADA, datos: null }], { huida: null }),
      UNIDADES,
      null,
      DESPUES_LLAMADA,
    );
    expect(r.notas.join(" ")).toContain("desconocida");
    expect(r.prediccion.rutas[0].probabilidad).toBeLessThan(0.8);
  });

  it("ayudas: duración del plazo y hash corto", async () => {
    expect(duracionMs("3 minutes")).toBe(180_000);
    expect(duracionMs("30 seconds")).toBe(30_000);
    expect(hashCorto("a")).toBe(hashCorto("a"));
    expect(hashCorto("a")).not.toBe(hashCorto("b"));
  });
});

// ─── Escenario de la demo (#19) ──────────────────────────────────────────────

describe("escenario las-condes-vitacura: los posts y el avistamiento en terreno (#19)", async () => {
  // El escenario principal es el del MCP (#50): backend/mcp/src/escenarios/las-condes-vitacura.json.
  const e = ESCENARIOS_EMPAQUETADOS[ESCENARIO_PRINCIPAL] as Escenario;
  const senales = e.pasos.flatMap((p) => (p.tipo === "senal" ? [p.senal] : []));
  const posts = senales.filter((s) => s.fuente === "x");
  const terreno = senales.find((s) => s.fuente === "terreno")!;
  /** Plan con la llamada de las 21:04 (en la demo, la señal que arma la voz) y las señales dadas. */
  const plan = (lista: Senal[], ahora: string) => planTactico(expediente([S_LLAMADA, ...lista]), e.unidades, null, ahora);
  type ConRutas = { rutas: { salida: { id: string }; probabilidad: number }[] };
  const primera = (r: ConRutas) => r.rutas[0].salida.id;
  const probDe = (r: ConRutas, salida: string) => r.rutas.find((x) => x.salida.id === salida)?.probabilidad ?? 0;

  /** Calce con `verdad` (F1 de las dos fracciones a ≤ 60 m). */
  const calce = (linea: Coordenada[]) => {
    const v = e.verdad!.polilinea as Coordenada[];
    const a = fraccionSobre(v, linea, 60);
    const b = fraccionSobre(linea, v, 60);
    return a + b > 0 ? (2 * a * b) / (a + b) : 0;
  };

  it("trae un avistamiento en terreno simulado, después de los posts y al final de la ruta de verdad", () => {
    expect(terreno).toMatchObject({ puerta: "monitoreo", fuente: "terreno", simulada: true, fuente_raiz: terreno.id });
    expect(terreno.confianza).toBeGreaterThanOrEqual(0.6);
    const ultimoPost = Math.max(...posts.map((s) => Date.parse(s.ocurrio_en!)));
    expect(Date.parse(terreno.ocurrio_en!)).toBeGreaterThan(ultimoPost);
    const v = e.verdad!;
    expect(distanciaM(v.polilinea[v.polilinea.length - 1] as Coordenada, [terreno.lon!, terreno.lat!])).toBeLessThan(30);
  });

  it(`la ruta de verdad es ${SALIDA_VERDAD}: la que mejor calza con el trazado`, async () => {
    const r = await plan([], DESPUES_LLAMADA);
    const mejor = [...r.rutas].sort((a, b) => calce(b.linea) - calce(a.linea))[0];
    expect(mejor.salida.id).toBe(SALIDA_VERDAD);
  });

  it("con la llamada y los primeros posts no es la primera; con el post de Alonso de Córdova con Vitacura, sí", async () => {
    // Lo que da el motor con las fixtures: el post de Parque Arauco (x1), su RT (x2, eco) y el de
    // Kennedy con Alonso de Córdova (x3) dejan primera la salida por El Salto. Recién el post de
    // Alonso de Córdova con Vitacura (x4, 21:09:20) pone primera la ruta de verdad, por poco.
    expect(primera(await plan([], DESPUES_LLAMADA))).not.toBe(SALIDA_VERDAD);
    for (let i = 0; i < posts.length - 1; i++) {
      expect(primera(await plan(posts.slice(0, i + 1), posts[i].recibida_en)), posts[i].id).not.toBe(SALIDA_VERDAD);
    }
    const trasPosts = await plan(posts, posts[posts.length - 1].recibida_en);
    expect(primera(trasPosts)).toBe(SALIDA_VERDAD);
    expect(trasPosts.cambios.map((c) => c.estado)).toEqual(["aplicada", "eco", "aplicada", "aplicada"]);
  });

  it("tras el avistamiento en terreno la ruta de verdad supera el 85 %, sin re-anclar", async () => {
    const r = await plan([...posts, terreno], terreno.recibida_en);
    expect(primera(r)).toBe(SALIDA_VERDAD);
    expect(probDe(r, SALIDA_VERDAD)).toBeGreaterThan(0.85);
    expect(r.notas.join(" ")).not.toContain("re-ancladas");
    const cambio = r.cambios[r.cambios.length - 1];
    expect(cambio).toMatchObject({ senal_id: terreno.id, estado: "aplicada" });
    expect(cambio.explicacion).toMatch(/^El avistamiento en terreno de las 21:10 queda a /);
    expect(r.supuestos.proveedor_rutas).toBe("fixtures");
    // Las isócronas desde ese punto no están grabadas: la zona sale en círculos y lo avisa.
    expect(r.zona).not.toBeNull();
    expect(r.supuestos.avisos.join(" ")).toContain("Zona en círculos");
  });
});
