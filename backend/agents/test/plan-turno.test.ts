// Pruebas de las posiciones iniciales desde el plan de despliegue (#30). Caso de la demo:
// portonazo con arma en Av. Kennedy con Manquehue a las 21:04, huida al poniente. Sin red: usa
// la red y las rutas empaquetadas y el plan grabado de plan_despliegue (data/planes/).

import { describe, expect, it } from "vitest";
import { ESCENARIO_PRINCIPAL, ESCENARIOS_EMPAQUETADOS } from "../data/escenarios/index";
import type { CodigoComuna, Expediente, Incidente, Senal, Unidad } from "../src/contrato";
import { COMUNAS_FLOTA, MOVILES_MUNICIPALES, RADIOPATRULLAS, SECTORES_SIN_PLAN } from "../src/mundo/dotacion";
import { armarMoviles, flotaDelPlan, FLOTA, PLAN_TURNO, unidadDeMovil } from "../src/mundo/flota";
import { posicionesIniciales, rondaDeSector, type PlanDespliegue } from "../src/mundo/plan";
import { posicionMovil } from "../src/mundo/rondas";
import { grafoEmpaquetado, planTactico } from "../src/tactico";
import { distanciaALinea } from "../../shared/tactico/geo";

const grafo = grafoEmpaquetado();
const T0 = "2026-12-05T21:04:00-03:00";
const T = Date.parse(T0);
const KENNEDY_MANQUEHUE: [number, number] = [-70.57118, -33.39793];
const CENTRALES = [...new Set(FLOTA.map((s) => s.central))];

const LLAMADA: Senal = {
  id: "sen_llamada",
  puerta: "llamada",
  fuente: "llamada",
  url: null,
  extracto: "",
  comuna: null,
  comunas_posibles: [],
  lat: KENNEDY_MANQUEHUE[1],
  lon: KENNEDY_MANQUEHUE[0],
  ocurrio_en: T0,
  recibida_en: T0,
  confianza: 0.8,
  fuente_raiz: "sen_llamada",
  clasificacion: null,
  datos: {
    tipo: "robo_vehiculo",
    arma: true,
    vehiculo: null,
    ocupantes: 2,
    huida: { direccion: "poniente", punto: null, lat: KENNEDY_MANQUEHUE[1], lon: KENNEDY_MANQUEHUE[0], hora: T0 },
    lugar: null,
    incertidumbre: [],
  },
  simulada: true,
};

const INCIDENTE: Incidente = {
  id: "inc_plan",
  version: 1,
  estado: "abierto",
  tipo: "robo_vehiculo",
  gravedad: 4,
  prioridad: "alta",
  arma: true,
  vehiculo: null,
  huida: { direccion: "poniente", punto: "Av. Kennedy al poniente", lat: null, lon: null, hora: T0 },
  comuna_actual: "13114",
  ruta_probable: null,
  senales: ["sen_llamada"],
  procedencia: { huida: ["sen_llamada"] },
  centrales: [{ central: "municipal-13114", motivo: "origen", sumada_en: T0, no_confirmado: false, unidades: [] }],
  origen: "llamada",
  fuentes_independientes: 1,
  abierto_en: T0,
  actualizado_en: T0,
  cerrado_en: null,
  playbook_id: null,
  simulada: true,
};

const EXPEDIENTE: Expediente = {
  incidente: INCIDENTE,
  senales: [LLAMADA],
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

/** Las unidades de todo el mundo vivo a las 21:04 con el plan dado. */
function unidadesCon(plan: PlanDespliegue | null): Unidad[] {
  return CENTRALES.flatMap((c) => armarMoviles(grafo, c, plan)).map((m) => unidadDeMovil(m, T)!);
}

/** Unidades escritas en el escenario principal (las del replay). Solo `unidades`: la verdad no se lee. */
const UNIDADES_ESCENARIO = (ESCENARIOS_EMPAQUETADOS[ESCENARIO_PRINCIPAL] as { unidades: Unidad[] }).unidades;

/**
 * La unidad que intercepta: la primera propuesta del motor con rol interceptar. Con
 * `conEscenario`, el motor ve también las unidades del escenario, como en el replay.
 */
async function interceptora(plan: PlanDespliegue | null, conEscenario = false): Promise<string> {
  const unidades = [...(conEscenario ? UNIDADES_ESCENARIO : []), ...unidadesCon(plan)];
  const r = await planTactico(EXPEDIENTE, unidades, null, T0);
  const p = r.propuestas_base.find((x) => x.rol === "interceptar");
  expect(p?.unidad, "el motor propone una unidad que intercepta").toBeTruthy();
  return p!.unidad!;
}

/** Zonas con personas en un plan, de mayor a menor daño (como las lee posicionesIniciales). */
function cuposDe(plan: PlanDespliegue, comuna: CodigoComuna): string[] {
  const p = plan.comunas.find((c) => c.comuna === comuna)!.plan;
  return p.zonas
    .filter((z) => z.nuestro_plan > 0)
    .sort((a, b) => b.daño - a.daño)
    .flatMap((z) => Array.from({ length: z.nuestro_plan }, () => z.id));
}

/** Plan B: Carabineros deja sus móviles en Vitacura en vez de Las Condes. */
function carabinerosEnVitacura(): PlanDespliegue {
  const b = structuredClone(PLAN_TURNO);
  b.carabineros.zonas = b.carabineros.zonas.map((z) => ({ ...z, nuestro_plan: z.id === "13132" ? 2 : 0 }));
  return b;
}

describe("plan del turno grabado", () => {
  it("es la salida de plan_despliegue para Las Condes y Vitacura, con período fijo de Carabineros", () => {
    expect(PLAN_TURNO.comunas.map((c) => c.comuna)).toEqual(["13114", "13132"]);
    expect(PLAN_TURNO.carabineros.nivel).toBe("comuna");
    for (const { plan } of PLAN_TURNO.comunas) expect(plan.nivel).toBe("unidad_vecinal");
    const { semana_id_desde, semana_id_hasta, texto } = PLAN_TURNO.periodo;
    expect(semana_id_hasta).toBeGreaterThanOrEqual(semana_id_desde);
    expect(texto).toMatch(/^semanas? (\d+(\/\d{4})? a )?\d+\/\d{4}$/);
    expect(PLAN_TURNO.simulada).toBe(true);
  });

  it("el período citado es el mismo de Carabineros en cada salida del plan", () => {
    const semanas = PLAN_TURNO.periodo.semana_id_hasta - PLAN_TURNO.periodo.semana_id_desde + 1;
    expect(PLAN_TURNO.fuente).toBe(`Carabineros de Chile (Ley STOP), ${PLAN_TURNO.periodo.texto}`);
    expect((PLAN_TURNO.carabineros.fuente as { nombre: string }).nombre).toBe("Carabineros de Chile");
    for (const { plan } of PLAN_TURNO.comunas) {
      const casos = (plan.fuente as { casos: { nombre: string; semanas: number } }).casos;
      expect(casos.nombre).toBe("Carabineros de Chile");
      expect(casos.semanas).toBe(semanas);
    }
    // Cada sector del mundo vivo cita esa misma fuente y período.
    const conPlan = flotaDelPlan(grafo).filter((s) => s.sector_plan);
    expect(conPlan.length).toBeGreaterThan(0);
    for (const s of conPlan) expect(s.sector_plan!.fuente).toBe(PLAN_TURNO.fuente);
  });
});

describe("posicionesIniciales", () => {
  it("cada móvil de Las Condes y Vitacura parte en la unidad vecinal que le asignó el plan", () => {
    const flota = flotaDelPlan(grafo);
    for (const comuna of ["13114", "13132"] as const) {
      const cupos = cuposDe(PLAN_TURNO, comuna);
      const municipales = flota.filter((s) => s.fuerza === "seguridad_municipal" && s.comuna === comuna);
      expect(municipales.length).toBeGreaterThan(0);
      municipales.forEach((s, i) => {
        expect(s.sector_plan?.id, s.unidad_id).toBe(cupos[i % cupos.length]);
        expect(s.puntos).toEqual(rondaDeSector(grafo, s.sector_plan!.centro, comuna));
      });
    }
  });

  it("Carabineros patrulla la comuna de su cuadrante: una radiopatrulla por cuadrante, sin moverla el plan", () => {
    for (const plan of [PLAN_TURNO, carabinerosEnVitacura()]) {
      // Las del resto de Santiago (FLOTA_CIUDAD) no están en D23: tienen su ronda grabada.
      const cb = flotaDelPlan(grafo, plan).filter((x) => x.fuerza === "carabineros" && !x.geometria);
      for (const comuna of COMUNAS_FLOTA) {
        expect(cb.filter((s) => s.sector?.comuna === comuna).length, comuna).toBe(RADIOPATRULLAS[comuna]);
      }
      for (const s of cb) expect(s.sector?.comuna, s.unidad_id).toBe(s.comuna_base);
    }
  });

  it("a las 21:04 cada móvil con plan está sobre la ronda de su sector", () => {
    for (const c of CENTRALES) {
      for (const m of armarMoviles(grafo, c)) {
        const p = posicionMovil(m, T);
        expect(p.fase).toBe("ronda");
        expect(distanciaALinea(m.ronda.geometria, [p.lon, p.lat]), m.unidad_id).toBeLessThan(30);
      }
    }
  });

  it("sin plan, el móvil conserva su sector fijo; Lo Barnechea y Providencia reparten parejo en sus sectores", () => {
    expect(posicionesIniciales(FLOTA, null, grafo)).toEqual([...FLOTA]);
    const flota = flotaDelPlan(grafo);
    for (const comuna of ["13115", "13123"] as const) {
      const ids = SECTORES_SIN_PLAN[comuna].map((x) => x.id);
      const municipales = flota.filter((s) => s.fuerza === "seguridad_municipal" && s.comuna === comuna);
      expect(municipales.length).toBe(MOVILES_MUNICIPALES[comuna]);
      for (const s of municipales) {
        expect(s.sector_plan, s.unidad_id).toBeUndefined();
        expect(ids).toContain(s.sector?.id);
      }
      const porSector = ids.map((id) => municipales.filter((s) => s.sector?.id === id).length);
      expect(Math.max(...porSector) - Math.min(...porSector)).toBeLessThanOrEqual(1);
    }
  });

  it("cada sector tiene su ronda grabada por calles y el móvil la recorre", () => {
    for (const c of CENTRALES) {
      for (const m of armarMoviles(grafo, c)) {
        const s = flotaDelPlan(grafo).find((x) => x.unidad_id === m.unidad_id)!;
        // Las del resto de Santiago (FLOTA_CIUDAD) traen su circuito grabado, sin sector.
        if (s.geometria) continue;
        expect(s.sector, m.unidad_id).toBeDefined();
        expect(m.ronda.largo_m, m.unidad_id).toBeGreaterThan(500);
      }
    }
  });

  it("el mismo plan da las mismas posiciones", () => {
    expect(unidadesCon(structuredClone(PLAN_TURNO))).toEqual(unidadesCon(PLAN_TURNO));
  });
});

describe("la unidad que intercepta sale del plan", () => {
  it("en el escenario, la unidad que intercepta parte en el sector que le asignó el plan", async () => {
    // Con las unidades del replay y la flota del mundo vivo, la primera que intercepta es la del plan.
    expect(UNIDADES_ESCENARIO.length).toBeGreaterThan(0);
    const id = await interceptora(PLAN_TURNO, true);
    expect(await interceptora(PLAN_TURNO)).toBe(id);
    const s = flotaDelPlan(grafo).find((x) => x.unidad_id === id)!;
    // Sin la regla del arma, puede ser de Carabineros o de Seguridad Ciudadana.
    expect(["carabineros", "seguridad_municipal"]).toContain(s.fuerza);
    expect(s.sector_plan, "la interceptora tiene sector del plan").toBeDefined();
    // Su sector es el cupo que el plan le dio en su comuna, en el orden de la flota (de su fuerza).
    const comuna = s.sector_plan!.comuna;
    const orden = flotaDelPlan(grafo).filter((x) => x.fuerza === s.fuerza && x.sector_plan?.comuna === comuna);
    const cupos = cuposDe(PLAN_TURNO, comuna);
    expect(s.sector_plan!.id).toBe(cupos[orden.findIndex((x) => x.unidad_id === id) % cupos.length]);
    // Y a las 21:04 está sobre la ronda de ese sector.
    const m = armarMoviles(grafo, s.central).find((x) => x.unidad_id === id)!;
    expect(s.sector?.id).toBe(s.sector_plan!.id);
    const p = posicionMovil(m, T);
    expect(distanciaALinea(m.ronda.geometria, [p.lon, p.lat])).toBeLessThan(30);
  });

  it("cambiar el plan de la comuna cambia dónde parten sus móviles", () => {
    // Plan B: Las Condes reparte sus móviles al revés entre sus unidades vecinales.
    const planB = structuredClone(PLAN_TURNO);
    const zonas = planB.comunas.find((c) => c.comuna === "13114")!.plan.zonas;
    const personas = zonas.map((z) => z.nuestro_plan).reverse();
    zonas.forEach((z, i) => (z.nuestro_plan = personas[i]));
    const a = unidadesCon(PLAN_TURNO);
    const b = unidadesCon(planB);
    const cambian = a.filter((u) => u.comuna === "13114" && u.fuerza === "seguridad_municipal").filter((u) => {
      const v = b.find((x) => x.id === u.id)!;
      return u.lat !== v.lat || u.lon !== v.lon;
    });
    expect(cambian.length).toBeGreaterThan(0);
  });
});
