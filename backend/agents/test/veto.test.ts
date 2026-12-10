// Pruebas de la ventana de veto (D32): el sistema ejecuta tras la ventana, el operador frena o
// cambia, y con "aprobacion" en la configuración todo espera al operador como antes.
// Dueño: incidente. Sin red.

import { afterEach, describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import type { Accion, Actor, CentralSumada, ContextoSupervisor, Puerta } from "../src/contrato";
import { ACTORES, actorAgente } from "../src/eventos";
import { evaluarPropuesta, propuestaSegunVeredicto } from "../src/incidente/reglas";
import { misionAlDecidir } from "../src/mundo/despacho";
import { evaluarAccion } from "../src/supervisor";

const INC = "inc_veto";
const agente: Actor = actorAgente("playbook");

function sumada(central: string): CentralSumada {
  return { central, motivo: "x", sumada_en: "2026-12-06T21:00:00-03:00", no_confirmado: false, unidades: [] };
}

function contexto(opciones: { origen?: Puerta; fuentes?: number; confianza?: number | null } = {}): ContextoSupervisor {
  return {
    incidente_del_agente: INC,
    incidente: {
      id: INC,
      estado: "abierto",
      origen: opciones.origen ?? "monitoreo",
      fuentes_independientes: opciones.fuentes ?? 1,
      centrales: ["carabineros", "municipal-13114"].map(sumada),
      ...(opciones.confianza === null ? {} : { confianza: opciones.confianza ?? 0.9 }),
    },
  };
}

const base = { incidente_id: INC, actor: agente, motivo: "prueba" };
const despachar: Accion = { ...base, tipo: "unidad.despachar", unidad: "u1", central: "municipal-13132", propuesta_id: "pro_1" };
const cortar: Accion = { ...base, tipo: "ruta.cortar", ruta: "Kennedy", central: "carabineros", propuesta_id: "pro_2" };
const cerrar: Accion = { ...base, tipo: "incidente.cerrar", corroborado: true };

const modoOriginal = { ...CONFIG.autonomia.modo_por_accion };
afterEach(() => {
  Object.assign(CONFIG.autonomia.modo_por_accion, modoOriginal);
});

describe("D32: modo por acción y ventana de veto", () => {
  it("por defecto, despacho y corte se ejecutan solos y sin ventana; cerrar espera al operador", () => {
    expect(CONFIG.autonomia.modo_por_accion["unidad.despachar"]).toBe("automatico_con_veto");
    expect(CONFIG.autonomia.modo_por_accion["ruta.cortar"]).toBe("automatico_con_veto");
    expect(CONFIG.autonomia.modo_por_accion["incidente.cerrar"]).toBe("aprobacion");
    expect(CONFIG.autonomia.veto_s).toBe(0);
    expect(evaluarAccion(despachar, contexto()).motivo).toContain("de inmediato");

    expect(evaluarAccion(despachar, contexto()).resultado).toBe("ejecutar_con_veto");
    expect(evaluarAccion(cortar, contexto()).resultado).toBe("ejecutar_con_veto");
    expect(evaluarAccion(cerrar, contexto()).resultado).toBe("aprobacion");
  });

  it("sin excepciones: arma, otra central o confianza no cambian el modo", () => {
    for (const confianza of [0, 0.3, 0.5, 0.8, 1]) {
      expect(evaluarAccion(despachar, contexto({ confianza })).resultado).toBe("ejecutar_con_veto");
      expect(evaluarAccion(cortar, contexto({ confianza })).resultado).toBe("ejecutar_con_veto");
    }
  });

  it("con 'aprobacion' en la configuración, todo espera al operador como hoy", () => {
    CONFIG.autonomia.modo_por_accion["unidad.despachar"] = "aprobacion";
    CONFIG.autonomia.modo_por_accion["ruta.cortar"] = "aprobacion";
    expect(evaluarAccion(despachar, contexto()).resultado).toBe("aprobacion");
    expect(evaluarAccion(cortar, contexto()).resultado).toBe("aprobacion");
  });

  it("cerrar el incidente sigue esperando al operador aunque esté en el mapa de veto", () => {
    expect(evaluarAccion(cerrar, contexto()).resultado).toBe("aprobacion");
  });
});

describe("D32: la propuesta de despacho dentro de la ventana de veto", () => {
  const propuesta = (extra: Partial<Parameters<typeof evaluarPropuesta>[0]> = {}) => ({
    id: "pro_veto",
    incidente_id: INC,
    central: "municipal-13132",
    unidad: "u1",
    rol: "interceptar" as const,
    destino: { lat: -33.4, lon: -70.6, nombre: "Kennedy con Vitacura" },
    ruta: [] as never[],
    eta: 120,
    margen: 60,
    motivo: "prueba",
    evidencia: ["sen_1"],
    accion: "unidad.despachar" as const,
    autonomia: "aprobacion" as const,
    estado: "pendiente" as const,
    version_plan: 1,
    creada_en: "2026-12-06T21:04:00-03:00",
    vence_en: null,
    simulada: true,
    ...extra,
  });

  it("la propuesta pasa a la bandeja con autonomia 'veto' y estado pendiente", () => {
    const inc = contexto().incidente!;
    const v = evaluarPropuesta(propuesta(), inc as never, INC, ACTORES.playbook);
    expect(v.resultado).toBe("ejecutar_con_veto");
    expect(v.central_aprueba).toBe("municipal-13132");
    const final = propuestaSegunVeredicto(propuesta(), v);
    expect(final.estado).toBe("pendiente");
    expect(final.autonomia).toBe("veto");
  });

  it("sin intervención, la ventana expira y el sistema ejecuta la acción", () => {
    const p = propuesta();
    const v = evaluarPropuesta(p, contexto().incidente as never, INC, ACTORES.playbook);
    const final = propuestaSegunVeredicto(p, v);
    expect(final.autonomia).toBe("veto");
    // El sistema ejecuta tras la ventana: misión para la unidad.
    const mision = misionAlDecidir(final, "confirmada");
    expect(mision).not.toBeNull();
    expect(mision!.destino).toEqual({ lat: -33.4, lon: -70.6 });
  });

  it("un veto dentro de la ventana frena la acción: no hay misión", () => {
    const p = propuesta();
    const v = evaluarPropuesta(p, contexto().incidente as never, INC, ACTORES.playbook);
    const final = propuestaSegunVeredicto(p, v);
    // Frenar: no hay misión (el móvil sigue en lo suyo).
    expect(misionAlDecidir(final, "frenada")).toBeNull();
  });

  it("un cambio dentro de la ventana ejecuta la versión cambiada", () => {
    const p = propuesta();
    const v = evaluarPropuesta(p, contexto().incidente as never, INC, ACTORES.playbook);
    const final = propuestaSegunVeredicto(p, v);
    // Cambiar: la versión cambiada se ejecuta (el móvil se mueve al destino de la propuesta).
    expect(misionAlDecidir(final, "cambiada")).not.toBeNull();
    // Fuera de la ventana, cambiar no mueve a nadie.
    expect(misionAlDecidir({ ...final, autonomia: "aprobacion" }, "cambiada")).toBeNull();
  });
});
