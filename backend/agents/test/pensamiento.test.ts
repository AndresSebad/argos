// Pruebas de lo que piensa Argos en el caso (VistaCaso.pensamiento, src/incidente/pensamiento.ts).
// 06-eventos-lascondes.json: la bitácora real vista por Las Condes tras un portonazo con arma en
// Kennedy con Manquehue (argos-agents en local), sin las geometrías.

import { describe, expect, it } from "vitest";
import type { Decision, EventoCualquiera, Propuesta } from "../src/contrato";
import { MAX_PENSAMIENTO, pensamientoDelCaso, textoLegible } from "../src/incidente/pensamiento";
import eventosJson from "./fixtures/vivo/06-eventos-lascondes.json";

const eventos = eventosJson as unknown as EventoCualquiera[];
const ID_INTERNO = /\b(?:con|hal|sen|inc|ing|pro|evt|avi)_[a-z0-9]+/i;

describe("pensamientoDelCaso", () => {
  const lineas = pensamientoDelCaso(eventos, null, 100);

  it("cuenta la historia con la hora real de cada evento, la más nueva primero", () => {
    expect(lineas.length).toBeGreaterThan(8);
    for (let i = 1; i < lineas.length; i++) expect(Date.parse(lineas[i - 1].hora)).toBeGreaterThanOrEqual(Date.parse(lineas[i].hora));
    const ids = new Set(eventos.map((e) => e.id));
    for (const l of lineas) expect(ids.has(l.id)).toBe(true);
    const actores = new Set(lineas.map((l) => l.actor));
    for (const a of ["senal", "argos", "central", "especialista", "rutas", "plan", "supervisor", "sistema"]) expect(actores).toContain(a);
  });

  it("sin ids internos, coordenadas, horas ISO ni la cuenta del operador", () => {
    for (const l of lineas) {
      expect(l.texto).not.toMatch(ID_INTERNO);
      expect(l.texto).not.toMatch(/-33\.\d{3}/);
      expect(l.texto).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
      expect(l.texto).not.toMatch(/simulad/i);
      expect(l.texto.length).toBeLessThanOrEqual(230);
      expect(l.fuente).toBeTruthy();
    }
  });

  it("una línea por especialista, sin el de patente ni sus preguntas", () => {
    const esp = lineas.filter((l) => l.actor === "especialista");
    expect(new Set(esp.map((l) => l.rol)).size).toBe(esp.length);
    expect(esp.some((l) => l.rol === "patente")).toBe(false);
  });

  it("la propuesta dice cómo sale (ventana de veto) sin repetir «Se ejecuta en»", () => {
    const sup = lineas.find((l) => l.actor === "supervisor");
    expect(sup?.texto).toMatch(/sale sola en 15 s si .* no la frena/);
    expect(sup?.texto).not.toMatch(/Se ejecuta en/);
    expect(sup?.texto).toContain("Av. Kennedy");
  });

  it("el despacho del sistema usa el texto del aviso y nombra a quién avisa", () => {
    const sis = lineas.filter((l) => l.actor === "sistema");
    expect(sis.length).toBeGreaterThan(0);
    expect(sis[0].texto).toMatch(/^Sin veto de .* en 15 s, Argos ejecutó:/);
    expect(sis[0].texto).toMatch(/Avisa a /);
  });

  it("acota: las últimas `max` líneas y nada después de `hasta`", () => {
    expect(pensamientoDelCaso(eventos).length).toBeLessThanOrEqual(MAX_PENSAMIENTO);
    const primero = [...eventos].sort((a, b) => Date.parse(a.t) - Date.parse(b.t))[0];
    const alInicio = pensamientoDelCaso(eventos, primero.t);
    expect(alInicio.every((l) => Date.parse(l.hora) <= Date.parse(primero.t))).toBe(true);
  });

  it("marca el cambio de la ruta más probable con la anterior", () => {
    const pred = eventos.find((e) => e.tipo === "prediccion.actualizada") as EventoCualquiera & { tipo: "prediccion.actualizada" };
    const rutas = [...pred.payload.rutas].sort((a, b) => b.probabilidad - a.probabilidad);
    const invertida = {
      ...pred,
      id: "evt_cambio",
      seq: pred.seq + 1,
      t: new Date(Date.parse(pred.t) + 30_000).toISOString(),
      payload: { ...pred.payload, rutas: rutas.map((r, i) => ({ ...r, probabilidad: i === rutas.length - 1 ? 0.5 : r.probabilidad / 2 })) },
    } as EventoCualquiera;
    const l = pensamientoDelCaso([pred, invertida]);
    expect(l[0].texto).toMatch(new RegExp(`^Cambia la ruta más probable: ahora ${rutas[rutas.length - 1].id} \\(50 %\\), antes ${rutas[0].id}`));
    expect(l[1].texto).toMatch(/rutas probables/);
  });

  it("la decisión del operador no lleva su cuenta", () => {
    const prop = eventos.find((e) => e.tipo === "propuesta.creada") as EventoCualquiera & { tipo: "propuesta.creada" };
    const p: Propuesta = prop.payload;
    const decision: Decision = {
      propuesta_id: p.id,
      incidente_id: p.incidente_id,
      central: p.central,
      operador: "operador.lascondes@ejemplo.cl",
      resultado: "frenada",
      rechazada: true,
      cambio: "Rechazada: la unidad está en otro procedimiento",
      hora: new Date(Date.parse(prop.t) + 5000).toISOString(),
      version_plan: p.version_plan,
      decidido_por: "operador",
    };
    const ev = { ...prop, id: "evt_dec", seq: prop.seq + 1, t: decision.hora, tipo: "decision.tomada", actor: { tipo: "humano", rol: "operador", central: p.central, autonomia: "humano" }, payload: decision } as EventoCualquiera;
    const [l] = pensamientoDelCaso([prop, ev]);
    expect(l.actor).toBe("operador");
    expect(l.texto).toMatch(/^El operador frena .*la unidad está en otro procedimiento/);
    expect(l.texto).not.toContain("@");
  });

  it("con una unidad ya despachada a cortar, el plan no dice «Ninguna unidad llega»", () => {
    const prop = eventos.find((e) => e.tipo === "propuesta.creada") as EventoCualquiera & { tipo: "propuesta.creada" };
    const plan = eventos.find((e) => e.tipo === "plan_tactico.propuesto") as EventoCualquiera & { tipo: "plan_tactico.propuesto" };
    const p: Propuesta = { ...prop.payload, rol: "interceptar", unidad: "cb-r2" };
    const decision: Decision = {
      propuesta_id: p.id,
      incidente_id: p.incidente_id,
      central: p.central,
      operador: "sistema",
      resultado: "confirmada",
      rechazada: false,
      cambio: null,
      hora: new Date(Date.parse(prop.t) + 15_000).toISOString(),
      version_plan: p.version_plan,
      decidido_por: "sistema",
    };
    const ev = { ...prop, id: "evt_dec", seq: prop.seq + 1, t: decision.hora, tipo: "decision.tomada", payload: decision } as EventoCualquiera;
    const sinNadie = {
      ...plan,
      id: "evt_plan",
      seq: prop.seq + 2,
      t: new Date(Date.parse(prop.t) + 60_000).toISOString(),
      payload: { ...plan.payload, puntos: plan.payload.puntos.map((x) => ({ ...x, unidad: null, margen: null })) },
    } as EventoCualquiera;
    const antes = pensamientoDelCaso([sinNadie]);
    expect(antes[0].texto).toMatch(/^Ninguna unidad llega antes que el auto/);
    const [l] = pensamientoDelCaso([{ ...prop, payload: p } as EventoCualquiera, ev, sinNadie]);
    expect(l.actor).toBe("plan");
    expect(l.texto).toMatch(/^Ninguna otra unidad llega antes que el auto; cb-r2 mantiene su corte\./);
  });
});

describe("textoLegible", () => {
  it("quita ids, coordenadas y horas ISO; nombra la comuna", () => {
    expect(textoLegible("Jev estima p=0.5 (consulta con_3mzjbdru13ww) en comuna 13114. Punto (-33.3980, -70.5710).")).toBe(
      "Jev estima p=0.5 en comuna Las Condes.",
    );
    expect(textoLegible("último punto conocido a 2026-12-06T13:20:42.242Z")).toBe("último punto conocido");
    // Una fecha con zona no es una patente ("UTC 2026" calzaba con el patrón de placa).
    expect(textoLegible("sedán gris, 13:52 UTC 2026-12-06.")).toBe("sedán gris, 13:52.");
    expect(textoLegible("Señal (llamada,): en Kennedy con Manquehue.")).toBe("Señal (llamada): en Kennedy con Manquehue.");
    expect(textoLegible("patente BBCL-23 vista")).toContain("[placa omitida]");
    expect(textoLegible("Unida por la regla: actualización de la misma fuente (señal sen_910jwuyvbw2m).")).toBe("Unida por la regla: actualización de la misma fuente.");
  });

  it("sin el id de la llamada ni claves internas", () => {
    expect(textoLegible("Incidente robo_vehiculo, arma sí. Señal raíz LLA-r3p-1796563617167. Fin")).toBe("Incidente robo de vehículo, arma sí. Fin");
  });

  it("oculta la patente", () => {
    expect(textoLegible("auto gris patente BBCL-23 al poniente")).not.toMatch(/BBCL/);
  });
});
