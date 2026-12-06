// Pruebas del supervisor de permisos (tabla de autonomía). Dueño: incidente.

import { describe, expect, it } from "vitest";
import type { Accion, Actor, CentralSumada, ContextoSupervisor, Puerta } from "../src/contrato";
import { actorAgente, actorHumano } from "../src/eventos";
import { evaluarAccion } from "../src/supervisor";

const INC = "inc_a";
const OTRO = "inc_b";
const agente: Actor = actorAgente("playbook");
const humano: Actor = actorHumano("municipal-13114");

function sumada(central: string): CentralSumada {
  return { central, motivo: "x", sumada_en: "2026-12-06T21:00:00-03:00", no_confirmado: false, unidades: [] };
}

function contexto(
  opciones: {
    origen?: Puerta;
    fuentes?: number;
    estado?: "abierto" | "cerrado";
    centrales?: string[];
    delAgente?: string | null;
    id?: string;
    confianza?: number | null;
  } = {},
): ContextoSupervisor {
  return {
    incidente_del_agente: opciones.delAgente === undefined ? INC : opciones.delAgente,
    incidente: {
      id: opciones.id ?? INC,
      estado: opciones.estado ?? "abierto",
      origen: opciones.origen ?? "monitoreo",
      fuentes_independientes: opciones.fuentes ?? 1,
      centrales: (opciones.centrales ?? ["carabineros", "municipal-13114"]).map(sumada),
      // Por defecto Jev alto (D16): las pruebas de respaldo no dependen del umbral.
      ...(opciones.confianza === null ? {} : { confianza: opciones.confianza ?? 0.9 }),
    },
  };
}

const base = { incidente_id: INC, actor: agente, motivo: "prueba" };
const acciones: Record<string, Accion> = {
  investigacion: { ...base, tipo: "investigacion.busqueda_dirigida", datos: {} },
  actualizar: { ...base, tipo: "incidente.actualizar", cambios: {} },
  aviso: { ...base, tipo: "aviso.enviar", destino: "carabineros", texto: "hola" },
  sumar: { ...base, tipo: "central.sumar", central: "municipal-13132" },
  despachar: { ...base, tipo: "unidad.despachar", unidad: "u1", central: "municipal-13132", propuesta_id: "pro_1" },
  cortar: { ...base, tipo: "ruta.cortar", ruta: "Kennedy", central: "carabineros", propuesta_id: "pro_2" },
  cerrar: { ...base, tipo: "incidente.cerrar", corroborado: true },
};

describe("supervisor: tabla de autonomía", () => {
  it("investigacion.* e incidente.actualizar se ejecutan solos", () => {
    for (const tipo of ["investigacion.x", "investigacion.patente", "investigacion."] as const) {
      const v = evaluarAccion({ ...base, tipo, datos: {} }, contexto());
      expect(v).toMatchObject({ resultado: "ejecutar", central_aprueba: null });
    }
    expect(evaluarAccion(acciones.actualizar, contexto()).resultado).toBe("ejecutar");
  });

  it("aviso.enviar y central.sumar: no confirmado si viene de una llamada", () => {
    for (const a of [acciones.aviso, acciones.sumar]) {
      const v = evaluarAccion(a, contexto({ origen: "llamada", fuentes: 1 }));
      expect(v).toMatchObject({ resultado: "ejecutar_no_confirmado", central_aprueba: null });
    }
  });

  it("aviso.enviar y central.sumar: no confirmado con 2 fuentes independientes", () => {
    for (const a of [acciones.aviso, acciones.sumar]) {
      expect(evaluarAccion(a, contexto({ fuentes: 2 })).resultado).toBe("ejecutar_no_confirmado");
      expect(evaluarAccion(a, contexto({ fuentes: 5 })).resultado).toBe("ejecutar_no_confirmado");
    }
  });

  it("aviso.enviar y central.sumar: sin llamada y con 1 fuente, decide la central de origen", () => {
    for (const a of [acciones.aviso, acciones.sumar]) {
      const v = evaluarAccion(a, contexto({ fuentes: 1 }));
      expect(v).toMatchObject({ resultado: "aprobacion", central_aprueba: "municipal-13114" });
    }
  });

  it("D16: con respaldo y Jev >= 0,8, avisa y suma solo, no confirmado", () => {
    for (const a of [acciones.aviso, acciones.sumar]) {
      for (const p of [0.8, 0.95, 1]) {
        const v = evaluarAccion(a, contexto({ origen: "llamada", confianza: p }));
        expect(v).toMatchObject({ resultado: "ejecutar_no_confirmado", central_aprueba: null, nivel_jev: "automatico" });
      }
    }
  });

  it("D16: entre 0,5 y 0,8 queda como señal y no avisa solo, aunque venga de una llamada", () => {
    for (const a of [acciones.aviso, acciones.sumar]) {
      for (const p of [0.5, 0.65, 0.79]) {
        const v = evaluarAccion(a, contexto({ origen: "llamada", fuentes: 3, confianza: p }));
        expect(v).toMatchObject({ resultado: "aprobacion", central_aprueba: "municipal-13114", nivel_jev: "senal" });
        expect(v.motivo).toContain("no avisa solo");
      }
    }
  });

  it("D16: bajo 0,5 o sin dato de Jev, revisión humana", () => {
    for (const a of [acciones.aviso, acciones.sumar]) {
      for (const p of [0, 0.3, 0.49, null]) {
        const v = evaluarAccion(a, contexto({ origen: "llamada", confianza: p }));
        expect(v).toMatchObject({ resultado: "aprobacion", central_aprueba: "municipal-13114", nivel_jev: "revision_humana" });
        expect(v.motivo).toContain("revisión humana");
      }
    }
  });

  it("D16: Jev alto sin llamada ni 2 fuentes tampoco avisa solo", () => {
    const v = evaluarAccion(acciones.aviso, contexto({ fuentes: 1, confianza: 0.95 }));
    expect(v).toMatchObject({ resultado: "aprobacion", nivel_jev: "automatico" });
    expect(v.motivo).toContain("Sin llamada");
  });

  it("D32: mover y cortar se ejecutan tras la ventana de veto aunque Jev sea 1; cerrar espera al operador", () => {
    const ctx = contexto({ origen: "llamada", fuentes: 3, confianza: 1 });
    expect(evaluarAccion(acciones.despachar, ctx).resultado).toBe("ejecutar_con_veto");
    expect(evaluarAccion(acciones.cortar, ctx).resultado).toBe("ejecutar_con_veto");
    expect(evaluarAccion(acciones.cerrar, ctx).resultado).toBe("aprobacion");
  });

  it("sin centrales sumadas, aprueba el destino del aviso o la central que se suma", () => {
    expect(evaluarAccion(acciones.aviso, contexto({ fuentes: 0, centrales: [] })).central_aprueba).toBe("carabineros");
    expect(evaluarAccion(acciones.sumar, contexto({ fuentes: 0, centrales: [] })).central_aprueba).toBe("municipal-13132");
  });

  it("unidad.despachar y ruta.cortar: ventana de veto de la central dueña, aunque venga de una llamada", () => {
    for (const origen of ["llamada", "monitoreo"] as const) {
      const ctx = contexto({ origen, fuentes: 9 });
      expect(evaluarAccion(acciones.despachar, ctx)).toMatchObject({ resultado: "ejecutar_con_veto", central_aprueba: "municipal-13132" });
      expect(evaluarAccion(acciones.cortar, ctx)).toMatchObject({ resultado: "ejecutar_con_veto", central_aprueba: "carabineros" });
    }
  });

  it("incidente.cerrar: aprobación de una persona", () => {
    const porPersona = evaluarAccion({ ...acciones.cerrar, actor: actorHumano("municipal-13132") }, contexto({ delAgente: INC }));
    expect(porPersona).toMatchObject({ resultado: "aprobacion", central_aprueba: "municipal-13132" });
    const porAgente = evaluarAccion(acciones.cerrar, contexto({ origen: "llamada", fuentes: 3 }));
    expect(porAgente).toMatchObject({ resultado: "aprobacion", central_aprueba: "municipal-13114" });
  });
});

describe("supervisor: bloqueos", () => {
  it("bloquea cualquier acción sobre otro incidente", () => {
    for (const a of Object.values(acciones)) {
      const v = evaluarAccion({ ...a, incidente_id: OTRO } as Accion, contexto({ origen: "llamada", fuentes: 3 }));
      expect(v.resultado).toBe("bloquear");
      expect(v.central_aprueba).toBeNull();
      expect(v.motivo).toContain(OTRO);
    }
  });

  it("bloquea a un agente sin incidente propio", () => {
    for (const a of Object.values(acciones)) {
      expect(evaluarAccion(a, contexto({ delAgente: null })).resultado).toBe("bloquear");
    }
  });

  it("una persona sin incidente propio no se bloquea por eso", () => {
    const v = evaluarAccion({ ...acciones.despachar, actor: humano }, contexto({ delAgente: null }));
    expect(v.resultado).toBe("ejecutar_con_veto");
  });

  it("bloquea si el incidente no existe o no calza", () => {
    expect(evaluarAccion(acciones.investigacion, { incidente_del_agente: INC, incidente: null }).resultado).toBe("bloquear");
    expect(evaluarAccion(acciones.investigacion, contexto({ id: OTRO })).resultado).toBe("bloquear");
  });

  it("bloquea todo en un incidente cerrado", () => {
    for (const a of Object.values(acciones)) {
      expect(evaluarAccion(a, contexto({ estado: "cerrado", origen: "llamada" })).resultado).toBe("bloquear");
    }
  });

  it("bloquea una acción desconocida y nunca lanza", () => {
    const rara = { ...base, tipo: "unidad.teletransportar" } as unknown as Accion;
    expect(evaluarAccion(rara, contexto()).resultado).toBe("bloquear");
    const sinActor = { incidente_id: INC, motivo: "x", tipo: "unidad.despachar", unidad: "u", central: "c", propuesta_id: "p" } as unknown as Accion;
    expect(() => evaluarAccion(sinActor, contexto())).not.toThrow();
  });

  it("recorre toda la tabla: cada combinación da un resultado válido", () => {
    const validos = new Set(["ejecutar", "ejecutar_no_confirmado", "ejecutar_con_veto", "aprobacion", "bloquear"]);
    for (const a of Object.values(acciones)) {
      for (const origen of ["llamada", "monitoreo"] as const) {
        for (const fuentes of [0, 1, 2, 3]) {
          for (const estado of ["abierto", "cerrado"] as const) {
            for (const delAgente of [INC, OTRO, null]) {
              const v = evaluarAccion(a, contexto({ origen, fuentes, estado, delAgente }));
              expect(validos.has(v.resultado)).toBe(true);
              if (v.resultado === "aprobacion" || v.resultado === "ejecutar_con_veto") expect(v.central_aprueba).not.toBeNull();
              if (v.resultado !== "aprobacion" && v.resultado !== "ejecutar_con_veto") expect(v.central_aprueba).toBeNull();
              if (estado === "cerrado" || delAgente !== INC) expect(v.resultado).toBe("bloquear");
            }
          }
        }
      }
    }
  });
});
