// Pruebas del ciclo de decisión (#25): aviso armado al confirmar (simulado, no enviado),
// alternativas con el margen recalculado por el motor y el reductor del aviso.

import { describe, expect, it } from "vitest";
import type { AvisoArmado, Decision, EventoCualquiera, Propuesta, Unidad, VistaIncidente } from "../src/contrato";
import { alternativasPropuesta, propuestaParaCambiar } from "../src/incidente/alternativas";
import { avisosAlDecidir, idAviso } from "../src/incidente/avisos";
import { reducir } from "../src/incidente/reducir";
import { type ClienteRutas, parametrosMotor } from "../src/tactico";
import generalJson from "./fixtures/vivo/04-incidente-general.json";
import lasCondesJson from "./fixtures/vivo/05-incidente-lascondes.json";

const general = generalJson as unknown as VistaIncidente;
const lasCondes = lasCondesJson as unknown as VistaIncidente;
const LC = "municipal-13114";
const PRO = "pro_c1phabnp2wpj";
const propuestaLC = lasCondes.propuestas.find((p) => p.id === PRO) as Propuesta;

const decision = (cambios: Partial<Decision> = {}): Decision => ({
  propuesta_id: PRO,
  incidente_id: general.incidente!.id,
  central: LC,
  operador: "operadora@muni.cl",
  resultado: "confirmada",
  cambio: null,
  hora: "2026-12-06T08:58:00.000Z",
  version_plan: 3,
  ...cambios,
});

describe("avisosAlDecidir", () => {
  it("al confirmar arma un aviso por cada otra central sumada, simulado y no enviado", () => {
    const avisos = avisosAlDecidir(general, decision(), propuestaLC);
    expect(avisos.map((a) => a.destino)).toEqual(["carabineros", "municipal-13132"]);
    for (const a of avisos) {
      expect(a).toMatchObject({ propuesta_id: PRO, origen: LC, entrega: "simulado_no_enviado", simulado: true, armado_en: "2026-12-06T08:58:00.000Z" });
      expect(a.id).toBe(idAviso(PRO, a.destino));
      expect(a.texto).toMatch(/^Seguridad municipal de Las Condes confirmó: lc-r1 va a seguir a distancia en Av\. Kennedy con Manquehue/);
      // Sin la cuenta del operador.
      expect(JSON.stringify(a)).not.toContain("operadora@muni.cl");
    }
  });

  it("un cambio en la ventana de veto se ejecuta y arma el aviso con el texto del cambio; un rechazo no arma nada", () => {
    // D32: dentro de la ventana de veto, cambiar ejecuta la versión cambiada.
    const enVeto = { ...propuestaLC, autonomia: "veto" as const };
    const cambio = avisosAlDecidir(general, decision({ resultado: "cambiada", cambio: "Va lc-r2 a Kennedy con Vespucio" }), enVeto);
    expect(cambio).toHaveLength(2);
    expect(cambio[0].texto).toContain("cambió la propuesta");
    expect(cambio[0].texto).toContain("Va lc-r2 a Kennedy con Vespucio");
    const conPunto = avisosAlDecidir(general, decision({ resultado: "cambiada", cambio: "Va lc-r2." }), enVeto);
    expect(conPunto[0].texto).toMatch(/Va lc-r2\.$/);
    const rechazo = decision({ resultado: "cambiada", rechazada: true, cambio: "Rechazada por el operador: ocupada" });
    expect(avisosAlDecidir(general, rechazo, propuestaLC)).toEqual([]);
    // Fuera de la ventana, un cambio solo de texto no ejecuta nada: no hay aviso.
    expect(avisosAlDecidir(general, decision({ resultado: "cambiada", cambio: "Va lc-r2" }), { ...propuestaLC, autonomia: "aprobacion" })).toEqual([]);
  });

  it("el texto de la web («Cambio: …») no repite «Cambio:» en el aviso", () => {
    const web = decision({ resultado: "cambiada", cambio: "Cambio: lc-r2 en vez de lc-r1. Llega en 1 min." });
    const [a] = avisosAlDecidir(general, web, { ...propuestaLC, autonomia: "veto" });
    expect(a.texto).toMatch(/cambió la propuesta \(.+\): lc-r2 en vez de lc-r1\. Llega en 1 min\.$/);
    expect(a.texto).not.toMatch(/Cambio:/);
  });

  it("confirmar una propuesta que ya es un aviso no arma otro aviso", () => {
    const aviso = { ...propuestaLC, accion: "aviso.enviar" as const, unidad: null, rol: "observar" as const };
    expect(avisosAlDecidir(general, decision(), aviso)).toEqual([]);
  });

  it("no avisa a la vista general ni a la central que decidió", () => {
    const soloLC = { incidente: { ...general.incidente!, centrales: [{ ...general.incidente!.centrales[0] }] } };
    expect(avisosAlDecidir(soloLC, decision(), propuestaLC)).toEqual([]);
    expect(avisosAlDecidir({ incidente: null }, decision(), propuestaLC)).toEqual([]);
  });

  it("el reductor guarda el aviso armado una sola vez por id", () => {
    const aviso: AvisoArmado = avisosAlDecidir(general, decision(), propuestaLC)[0];
    const evento = (seq: number): EventoCualquiera =>
      ({
        id: `evt_${seq}`,
        seq,
        t: aviso.armado_en,
        tipo: "aviso.armado",
        incidente_id: aviso.incidente_id,
        actor: { tipo: "humano", rol: "operador", central: LC, autonomia: "humano" },
        payload: aviso,
      }) as EventoCualquiera;
    const exp = reducir([evento(1), evento(2)]);
    expect(exp.avisos_armados).toEqual([aviso]);
    expect(exp.avisos).toEqual([]);
  });
});

describe("alternativas de una propuesta", () => {
  // Matriz falsa: 100 s por cada 0,01° de longitud (importa que el tiempo salga del cliente).
  const cliente = {
    proveedor: "fixtures",
    matriz: async (origenes: number[][], destinos: number[][]) => ({
      ok: true,
      proveedor: "fixtures",
      fuente: "prueba",
      claves: [],
      segundos: origenes.map((o) => destinos.map((d) => Math.abs(o[0] - d[0]) * 10_000)),
      metros: origenes.map(() => destinos.map(() => 0)),
    }),
    ruta: async () => ({ ok: false, codigo: "sin_fixture", mensaje: "no" }),
  } as unknown as ClienteRutas;

  const unidades: Unidad[] = general.unidades.map((u) => ({ ...u }));
  // Diez segundos después del plan: se descuentan de la llegada del auto.
  const AHORA = new Date(Date.parse(general.plan!.calculado_en) + 10_000).toISOString();

  it("valida: vista general, propuesta ajena o ya decidida", () => {
    expect(propuestaParaCambiar(general, "general", PRO)).toMatchObject({ ok: false, estado: 400 });
    expect(propuestaParaCambiar(lasCondes, LC, "pro_otra")).toMatchObject({ ok: false, estado: 404 });
    const decidida = { ...lasCondes, propuestas: lasCondes.propuestas.map((p) => ({ ...p, estado: "confirmada" as const })) };
    expect(propuestaParaCambiar(decidida, LC, PRO)).toMatchObject({ ok: false, estado: 409 });
    expect(propuestaParaCambiar(lasCondes, LC, PRO)).toMatchObject({ ok: true });
  });

  it("da unidad × punto con el margen = llegada del auto − llegada de la unidad", async () => {
    const r = await alternativasPropuesta(lasCondes, propuestaLC, unidades, cliente, parametrosMotor(), AHORA);
    expect(r).toMatchObject({ propuesta_id: PRO, central: LC, rol: "seguir", transcurrido_s: 10, simulado: true });
    // Solo unidades de Las Condes, la de la propuesta primero.
    expect(r.unidades.map((u) => u.id)).toEqual(["lc-r1", "lc-r2"]);
    expect(r.unidades[0].actual).toBe(true);
    // Los puntos del plan (6) y, si el destino no calza con ninguno, el destino primero.
    const actual = r.puntos.find((p) => p.actual)!;
    expect(actual.id).toBe(r.original.punto);
    expect(r.puntos.filter((p) => p.id !== "destino")).toHaveLength(general.puntos.length);
    expect(r.opciones).toHaveLength(r.unidades.length * r.puntos.length);
    for (const o of r.opciones) {
      const pt = r.puntos.find((p) => p.id === o.punto)!;
      expect(o.eta_auto_s).toBe(pt.eta_auto_s);
      if (o.eta_auto_s !== null) expect(o.margen_s).toBe(o.eta_auto_s - o.eta_unidad_s);
      else expect(o.margen_s).toBeNull();
      expect(o.eta_fuente).toBe("matriz");
    }
    // La llegada del auto es la del plan menos lo transcurrido.
    const p0 = general.puntos[0];
    expect(r.puntos.find((p) => p.id === p0.id)?.eta_auto_s).toBe(Math.round(p0.eta_auto - 10));
    expect(r.limites).toMatch(/no despacha nada/);
  });

  it("un plan de otro reloj (replay) no descuenta tiempo y lo avisa", async () => {
    const r = await alternativasPropuesta(lasCondes, propuestaLC, unidades, cliente, parametrosMotor(), "2027-01-01T00:00:00.000Z");
    expect(r.transcurrido_s).toBe(0);
    expect(r.avisos.join(" ")).toMatch(/otro reloj/);
  });

  it("sin matriz, el motor usa línea recta y lo avisa", async () => {
    const sinMatriz = {
      ...cliente,
      matriz: async () => ({ ok: false, codigo: "sin_fixture", mensaje: "sin fixture" }),
    } as unknown as ClienteRutas;
    const r = await alternativasPropuesta(lasCondes, propuestaLC, unidades, sinMatriz, parametrosMotor(), AHORA);
    expect(r.opciones.every((o) => o.eta_fuente === "linea_recta")).toBe(true);
    expect(r.avisos.join(" ")).toMatch(/línea recta/);
  });
});
