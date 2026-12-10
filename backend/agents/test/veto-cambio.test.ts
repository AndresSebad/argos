// Pruebas de la unión de la ventana de veto (D32, #75) con el ciclo de decisión (#25, #69): un
// solo camino de decisión. En la ventana, «Cambiar» usa las alternativas con margen y ejecuta la
// versión cambiada; «Frenar» es el rechazo explícito con motivo; el aviso a las otras centrales se
// arma solo cuando la acción se ejecuta (sistema u operador). Dueño: incidente. Sin red.

import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import type { AlternativasPropuesta, CambioEjecutado, Decision, EventoCualquiera, Propuesta, VistaIncidente } from "../src/contrato";
import { aplicarDecision, motivoFreno, prepararDecision } from "../src/copiloto/central";
import { elegirAlternativa, textoCambioEjecutado } from "../src/incidente/alternativas";
import { avisosAlDecidir } from "../src/incidente/avisos";
import { vistaCaso } from "../src/incidente/caso";
import { reducir } from "../src/incidente/reducir";
import { depurarPlan } from "../src/playbooks/replan";
import { decisionEjecuta, ejecucionAlDecidir, misionAlDecidir } from "../src/mundo/despacho";
import { eventoPara, vistaPara } from "../src/incidente/vistas";
import generalJson from "./fixtures/vivo/04-incidente-general.json";
import lasCondesJson from "./fixtures/vivo/05-incidente-lascondes.json";

// Estas pruebas miden la ventana de veto (D32): la fijan en 15 s (por defecto es 0, sin ventana).
Object.assign(CONFIG.autonomia, { veto_s: 15 });


const general = generalJson as unknown as VistaIncidente;
const lasCondes = lasCondesJson as unknown as VistaIncidente;
const LC = "municipal-13114";
const PRO = "pro_c1phabnp2wpj";
const AHORA = "2026-12-06T08:59:20.000Z";
const propuestaLC = lasCondes.propuestas.find((p) => p.id === PRO) as Propuesta;
/** La propuesta de Las Condes dentro de la ventana de veto. */
const enVeto: Propuesta = { ...propuestaLC, autonomia: "veto", vence_en: "2026-12-06T08:59:35.000Z" };
const enAprobacion: Propuesta = { ...propuestaLC, autonomia: "aprobacion" };

const cambioA: CambioEjecutado = {
  unidad: "lc-r2",
  punto: "pi_b",
  destino: { lat: -33.4, lon: -70.58, nombre: "Cerca de Av. Kennedy con Américo Vespucio" },
  eta_unidad_s: 60,
  eta_auto_s: 120,
  margen_s: 60,
  eta_fuente: "matriz",
  calculado_en: AHORA,
};

const estadoCentral = (p: Propuesta) => ({
  bandeja: [p],
  unidades: [
    { id: "lc-r1", fuerza: "seguridad_municipal" as const, central: LC, comuna: "13114", lat: -33.41, lon: -70.58, estado: "disponible" as const, actualizada_en: AHORA, simulada: true },
    { id: "lc-r2", fuerza: "seguridad_municipal" as const, central: LC, comuna: "13114", lat: -33.42, lon: -70.57, estado: "disponible" as const, actualizada_en: AHORA, simulada: true },
  ],
  decisiones: [] as Decision[],
});

function decidir(p: Propuesta, entrada: Record<string, unknown>, cambio: CambioEjecutado | null = null): Decision {
  const r = prepararDecision(LC, estadoCentral(p), p.id, { operador: "operadora@muni.cl", ...entrada }, AHORA, cambio);
  if (!r.ok) throw new Error(r.error);
  return r.decision;
}

describe("frenar = rechazar: un solo rechazo explícito", () => {
  it("en la ventana de veto, frenar con motivo queda frenada y rechazada, sin misión ni aviso", () => {
    const d = decidir(enVeto, { resultado: "frenada", cambio: "la unidad está en otro procedimiento" });
    expect(d).toMatchObject({ resultado: "frenada", rechazada: true, cambio: "Frenada por el operador: la unidad está en otro procedimiento", decidido_por: "operador" });
    expect(decisionEjecuta(enVeto, d)).toBe(false);
    expect(ejecucionAlDecidir(enVeto, d)).toBeNull();
    expect(avisosAlDecidir(general, d, enVeto)).toEqual([]);
  });

  it("en la ventana de veto, «rechazada» (la web de #25) es lo mismo que frenar", () => {
    const d = decidir(enVeto, { resultado: "rechazada", cambio: "ocupada" });
    expect(d).toMatchObject({ resultado: "frenada", rechazada: true, cambio: "Frenada por el operador: ocupada" });
  });

  it("argos-mcp frena sin motivo: queda el freno igual, con el prefijo", () => {
    const d = decidir(enVeto, { resultado: "frenada", cambio: null });
    expect(d).toMatchObject({ resultado: "frenada", rechazada: true, cambio: "Frenada por el operador." });
    expect(motivoFreno("Rechazada por el operador: x")).toBe("Frenada por el operador: x");
  });

  it("si la propuesta espera aprobación, rechazar o frenar queda como el rechazo de #25", () => {
    for (const resultado of ["rechazada", "frenada"]) {
      const d = decidir(enAprobacion, { resultado, cambio: "ocupada" });
      expect(d).toMatchObject({ resultado: "cambiada", rechazada: true, cambio: "Rechazada por el operador: ocupada" });
      expect(decisionEjecuta(enAprobacion, d)).toBe(false);
    }
  });

  it("rechazar sigue exigiendo el motivo", () => {
    const r = prepararDecision(LC, estadoCentral(enAprobacion), PRO, { resultado: "rechazada", operador: "x" }, AHORA);
    expect(r.ok).toBe(false);
  });
});

describe("cambiar con las alternativas: se ejecuta la versión cambiada", () => {
  it("con alternativa guarda cambio_a y el texto del cambio con el margen recalculado", () => {
    const d = decidir(enVeto, { resultado: "cambiada", alternativa: { unidad: "lc-r2", punto: "pi_b" } }, cambioA);
    expect(d.resultado).toBe("cambiada");
    expect(d.rechazada).toBeUndefined();
    expect(d.cambio_a).toEqual(cambioA);
    expect(d.cambio).toBe(textoCambioEjecutado(enVeto, cambioA));
    expect(d.cambio).toMatch(/^Cambio: lc-r2 en vez de lc-r1; punto «Cerca de Av\. Kennedy con Américo Vespucio»/);
    expect(d.cambio).toMatch(/margen 1 min/);
  });

  it("sin recalcular la alternativa no se decide nada", () => {
    const r = prepararDecision(LC, estadoCentral(enVeto), PRO, { resultado: "cambiada", operador: "x", alternativa: { unidad: "lc-r2", punto: "pi_b" } }, AHORA, null);
    expect(r).toMatchObject({ ok: false });
  });

  it("la alternativa solo va con un cambio", () => {
    const r = prepararDecision(LC, estadoCentral(enVeto), PRO, { resultado: "confirmada", operador: "x", alternativa: { unidad: "lc-r2", punto: "pi_b" } }, AHORA, cambioA);
    expect(r).toMatchObject({ ok: false });
  });

  it("la misión va con la unidad y al punto de la versión cambiada (en veto o en aprobación)", () => {
    const d = decidir(enVeto, { resultado: "cambiada", alternativa: { unidad: "lc-r2", punto: "pi_b" } }, cambioA);
    const sale = ejecucionAlDecidir(enVeto, d);
    expect(sale?.unidad).toBe("lc-r2");
    expect(sale?.mision.destino).toEqual({ lat: -33.4, lon: -70.58 });
    expect(ejecucionAlDecidir(enAprobacion, { ...d })?.unidad).toBe("lc-r2");
    // Sin versión cambiada, las reglas de #75 siguen: en veto se ejecuta la original.
    expect(misionAlDecidir(enVeto, "cambiada")?.destino).toEqual({ lat: enVeto.destino.lat, lon: enVeto.destino.lon });
    expect(misionAlDecidir(enAprobacion, "cambiada")).toBeNull();
  });

  it("aplicarDecision deja asignada la unidad que sale, no la propuesta", () => {
    const d = decidir(enVeto, { resultado: "cambiada", alternativa: { unidad: "lc-r2", punto: "pi_b" } }, cambioA);
    const r = aplicarDecision(estadoCentral(enVeto), d);
    expect(r.unidad?.id).toBe("lc-r2");
    expect(r.unidades.find((u) => u.id === "lc-r2")?.estado).toBe("asignada");
    expect(r.unidades.find((u) => u.id === "lc-r1")?.estado).toBe("disponible");
    expect(r.bandeja[0].estado).toBe("cambiada");
  });

  it("el aviso dice la versión cambiada que se ejecuta, sin la cuenta del operador", () => {
    const d = decidir(enVeto, { resultado: "cambiada", alternativa: { unidad: "lc-r2", punto: "pi_b" } }, cambioA);
    const avisos = avisosAlDecidir(general, d, enVeto);
    expect(avisos.map((a) => a.destino)).toEqual(["carabineros", "municipal-13132"]);
    expect(avisos[0].texto).toBe(
      "Seguridad municipal de Las Condes cambió la propuesta: lc-r2 va a seguir a distancia en Cerca de Av. Kennedy con Américo Vespucio, llega en 1 min 0 s (margen 1 min 0 s).",
    );
    expect(JSON.stringify(avisos)).not.toContain("operadora@muni.cl");
  });

  it("el reductor asigna al incidente la unidad de la versión cambiada", () => {
    const d = decidir(enVeto, { resultado: "cambiada", alternativa: { unidad: "lc-r2", punto: "pi_b" } }, cambioA);
    const base = reducir([]);
    const inc = { ...general.incidente!, centrales: general.incidente!.centrales.map((c) => ({ ...c, unidades: [] as string[] })) };
    const ev = (seq: number, tipo: string, payload: unknown): EventoCualquiera =>
      ({ id: `evt_${seq}`, seq, t: AHORA, tipo, incidente_id: inc.id, actor: { tipo: "humano", rol: "operador", central: LC, autonomia: "humano" }, payload }) as EventoCualquiera;
    const exp = reducir([ev(1, "incidente.abierto", inc), ev(2, "propuesta.creada", enVeto), ev(3, "decision.tomada", d)]);
    expect(base.incidente).toBeNull();
    const lc = exp.incidente?.centrales.find((c) => c.central === LC);
    expect(lc?.unidades).toContain("lc-r2");
    expect(lc?.unidades).not.toContain("lc-r1");
  });
});

describe("elegirAlternativa", () => {
  const alt = {
    propuesta_id: PRO,
    central: LC,
    calculado_en: AHORA,
    original: { unidad: "lc-r1", punto: "pi_a" },
    puntos: [
      { id: "pi_a", nombre: "Av. Kennedy con Manquehue", ruta: "R1", lat: -33.39, lon: -70.57, eta_auto_s: 120, actual: true },
      { id: "pi_b", nombre: "Cerca de Av. Kennedy con Américo Vespucio", ruta: "R1", lat: -33.4, lon: -70.58, eta_auto_s: 120, actual: false },
    ],
    opciones: [
      { unidad: "lc-r1", punto: "pi_a", eta_unidad_s: 150, eta_auto_s: 120, margen_s: -30, eta_fuente: "matriz" },
      { unidad: "lc-r2", punto: "pi_b", eta_unidad_s: 60, eta_auto_s: 120, margen_s: 60, eta_fuente: "matriz" },
    ],
  } as unknown as AlternativasPropuesta;

  it("devuelve la opción que calculó el motor como versión cambiada", () => {
    expect(elegirAlternativa(alt, { unidad: "lc-r2", punto: "pi_b" })).toEqual({ ok: true, cambio: cambioA });
  });

  it("igual a la propuesta o no calculada: error", () => {
    expect(elegirAlternativa(alt, { unidad: "lc-r1", punto: "pi_a" })).toMatchObject({ ok: false, estado: 400 });
    expect(elegirAlternativa(alt, { unidad: "lc-r9", punto: "pi_b" })).toMatchObject({ ok: false, estado: 409 });
  });
});

describe("el sistema ejecuta al vencer la ventana", () => {
  const sistema: Decision = {
    propuesta_id: PRO,
    incidente_id: general.incidente!.id,
    central: LC,
    operador: "sistema",
    resultado: "confirmada",
    cambio: null,
    hora: "2026-12-06T08:59:35.000Z",
    version_plan: enVeto.version_plan,
    decidido_por: "sistema",
  };

  it("arma el aviso diciendo que lo ejecutó Argos sin veto", () => {
    const avisos = avisosAlDecidir(general, sistema, enVeto);
    expect(avisos).toHaveLength(2);
    expect(avisos[0].texto).toMatch(/^Sin veto de Seguridad municipal de Las Condes en 15 s, Argos ejecutó: lc-r1 va a seguir a distancia en Av\. Kennedy con Manquehue/);
    expect(avisos[0].armado_en).toBe(sistema.hora);
  });

  it("la vista del caso dice decidido_por sistema a todas las centrales; la cuenta de una persona solo a la suya", () => {
    const operadora: Decision = { ...sistema, propuesta_id: "pro_otra", operador: "operadora@muni.cl", decidido_por: "operador", resultado: "frenada", rechazada: true, cambio: "Frenada por el operador: x" };
    const conDecisiones = (v: VistaIncidente): VistaIncidente => vistaPara({ ...v, decisiones: [sistema, operadora] }, v.audiencia);
    const propia = vistaCaso(conDecisiones(lasCondes), null, null, AHORA);
    expect(propia.decisiones.map((d) => [d.decidido_por, d.operador, d.resultado])).toEqual([
      ["sistema", "sistema", "confirmada"],
      ["operador", "operadora@muni.cl", "rechazada"],
    ]);
    const otra = vistaCaso(conDecisiones({ ...general, audiencia: "carabineros" }), null, null, AHORA);
    expect(otra.decisiones.map((d) => [d.decidido_por, d.operador])).toEqual([
      ["sistema", "sistema"],
      ["operador", null],
    ]);
    expect(JSON.stringify(otra)).not.toContain("operadora@muni.cl");
    // Por WebSocket, igual: el evento de la decisión sin la cuenta para otra central.
    const evento = { id: "e", seq: 1, t: AHORA, tipo: "decision.tomada", incidente_id: "i", actor: { tipo: "humano", rol: "operador", central: LC, autonomia: "humano" }, payload: operadora } as EventoCualquiera;
    expect(JSON.stringify(eventoPara(evento, "carabineros"))).not.toContain("operadora@muni.cl");
  });
});

describe("el plan nuevo respeta lo que frenó el operador y la ventana en curso", () => {
  const ahoraMs = Date.parse(AHORA);
  const delPlan = (extra: Partial<Propuesta> = {}): Propuesta => ({
    ...propuestaLC,
    id: "pro_plan_1",
    motivo: "Plan táctico: lc-r1 sigue a distancia.",
    autonomia: "veto",
    estado: "pendiente",
    creada_en: AHORA,
    vence_en: "2026-12-06T08:59:35.000Z",
    ...extra,
  });
  const nueva = delPlan({ id: "pro_plan_2", creada_en: "2026-12-06T08:59:30.000Z", vence_en: "2026-12-06T08:59:45.000Z" });

  it("una unidad frenada no vuelve como otra propuesta que se ejecuta sola, ni en otro rol", () => {
    const r = depurarPlan([nueva], [delPlan({ estado: "frenada" })], [], ahoraMs);
    expect(r.propuestas).toEqual([]);
    expect(depurarPlan([{ ...nueva, rol: "observar" }], [delPlan({ estado: "frenada" })], [], ahoraMs).propuestas).toEqual([]);
  });

  it("un rechazo explícito (#25, rechazada) tampoco vuelve, en ningún rol; otra unidad sí", () => {
    const previa = delPlan({ estado: "cambiada", autonomia: "aprobacion" });
    const rechazo = { propuesta_id: previa.id, rechazada: true } as Decision;
    expect(depurarPlan([nueva], [previa], [rechazo], ahoraMs).propuestas).toEqual([]);
    expect(depurarPlan([{ ...nueva, rol: "interceptar" }], [previa], [rechazo], ahoraMs).propuestas).toEqual([]);
    expect(depurarPlan([{ ...nueva, unidad: "lc-r2" }], [previa], [rechazo], ahoraMs).propuestas).toHaveLength(1);
  });

  it("la misma acción que sigue en su ventana se mantiene: mismo ID y la cuenta no se reinicia", () => {
    const previa = delPlan();
    const r = depurarPlan([nueva], [previa], [], ahoraMs);
    expect(r.heredadas).toEqual([previa.id]);
    expect(r.propuestas[0]).toMatchObject({ id: previa.id, creada_en: previa.creada_en, vence_en: previa.vence_en });
  });

  it("otro destino (más de 25 m) o una de replay (otro reloj) es una propuesta nueva", () => {
    const lejos = { ...nueva, destino: { ...nueva.destino, lat: nueva.destino.lat + 0.001 } };
    expect(depurarPlan([lejos], [delPlan()], [], ahoraMs)).toMatchObject({ heredadas: [], propuestas: [{ id: "pro_plan_2" }] });
    const replay = Date.parse("2026-12-07T12:00:00.000Z");
    expect(depurarPlan([nueva], [delPlan()], [], replay).heredadas).toEqual([]);
  });

  it("no se duplica lo que ya pidió el mundo vivo ni lo confirmado", () => {
    expect(depurarPlan([nueva], [{ ...propuestaLC, estado: "pendiente" }], [], ahoraMs).propuestas).toEqual([]);
    expect(depurarPlan([nueva], [delPlan({ estado: "confirmada" })], [], ahoraMs).propuestas).toEqual([]);
  });
});
