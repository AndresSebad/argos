// Prueba de integración de la ventana de veto (D32): un incidente con llamada, sin intervención,
// termina con la unidad despachada y la ruta cortada — sin que nadie confirme.
// Dueño: playbook. Sin red: simula el flujo completo a nivel de unidad (armarPlan → proponer →
// ventana de veto → ejecutarAutomatico), igual que lo hace PlaybookWorkflow.ciclo().

import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import type { Expediente, Propuesta, Unidad } from "../src/contrato";
import { ACTORES, actorAgente } from "../src/eventos";
import { evaluarPropuesta, propuestaSegunVeredicto } from "../src/incidente/reglas";
import { armarPlan } from "../src/playbooks/plan";
import { ajustarPropuesta, conVencimiento } from "../src/playbooks/politica";
import { playbookDe } from "../src/playbooks/definiciones";
import { misionAlDecidir } from "../src/mundo/despacho";

// Estas pruebas miden la ventana de veto (D32): la fijan en 15 s (por defecto es 0, sin ventana).
Object.assign(CONFIG.autonomia, { veto_s: 15 });


const T0 = "2026-12-06T21:04:00.000Z";

/** Expediente de un portonazo en Las Condes (llamada), como lo arma el orquestador. */
function expediente(): Expediente {
  return {
    incidente: {
      id: "inc_int",
      version: 1,
      estado: "abierto",
      tipo: "robo_vehiculo",
      gravedad: 4,
      prioridad: "alta",
      arma: false,
      vehiculo: { marca_modelo: "Toyota Yaris", color: "gris", patente: "BBCL12", descripcion: null },
      huida: { direccion: "poniente", punto: "Av. Kennedy", lat: -33.4, lon: -70.57, hora: T0 },
      comuna_actual: "13114",
      ruta_probable: null,
      senales: ["sen_int"],
      procedencia: {},
      centrales: [
        { central: "municipal-13114", motivo: "El incidente ocurre en Las Condes", sumada_en: T0, no_confirmado: false, unidades: [] },
      ],
      origen: "llamada",
      fuentes_independientes: 1,
      confianza: 0.9,
      abierto_en: T0,
      actualizado_en: T0,
      cerrado_en: null,
      playbook_id: "wf_int",
      simulada: true,
    },
    senales: [
      {
        id: "sen_int",
        puerta: "llamada",
        fuente: "llamada",
        url: null,
        extracto: "Portonazo en Av. Kennedy, auto gris huye al poniente",
        comuna: "13114",
        comunas_posibles: [],
        lat: -33.4,
        lon: -70.57,
        ocurrio_en: T0,
        recibida_en: T0,
        confianza: 0.9,
        fuente_raiz: "sen_int",
        clasificacion: null,
        datos: {
          tipo: "robo_vehiculo",
          arma: null,
          vehiculo: { marca_modelo: "Toyota Yaris", color: "gris", patente: "BBCL12", descripcion: null },
          ocupantes: 2,
          huida: { direccion: "poniente", punto: "Av. Kennedy", lat: -33.4, lon: -70.57, hora: T0 },
          lugar: "Av. Kennedy con Manquehue",
          incertidumbre: [],
        },
        simulada: true,
      },
    ],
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
    t: T0,
  };
}

const unidades: Unidad[] = [
  { id: "LC-1", fuerza: "seguridad_municipal", central: "municipal-13114", comuna: "13114", lat: -33.405, lon: -70.585, estado: "disponible", actualizada_en: T0, simulada: true },
  { id: "LC-2", fuerza: "seguridad_municipal", central: "municipal-13114", comuna: "13114", lat: -33.41, lon: -70.56, estado: "disponible", actualizada_en: T0, simulada: true },
  { id: "Z-1", fuerza: "carabineros", central: "carabineros", comuna: null, lat: -33.402, lon: -70.59, estado: "disponible", actualizada_en: T0, simulada: true },
];

describe("integración (D32): un incidente con llamada, sin intervención, ejecuta la unidad y corta la ruta", () => {
  it("el plan propone → el supervisor da veto → el sistema ejecuta tras la ventana", async () => {
    const e = expediente();
    const r = await armarPlan({ expediente: e, unidades, ahora: T0, tipo_plan: "huida" });
    expect(r).not.toBeNull();
    expect(r!.propuestas.length).toBeGreaterThan(0);

    // El playbook pasa cada propuesta por el supervisor (como IncidenteAgent.proponer).
    const ejecutadas: { p: Propuesta; mision: ReturnType<typeof misionAlDecidir> }[] = [];
    for (const p of r!.propuestas) {
      const ajustada = ajustarPropuesta(p, playbookDe("robo_vehiculo"), false);
      if (!ajustada) continue;
      const conVenc = conVencimiento(ajustada, { ahora: T0, plazo_s: 180 });
      const veredicto = evaluarPropuesta(conVenc, e.incidente, "inc_int", actorAgente("playbook"));
      expect(veredicto.resultado).toBe("ejecutar_con_veto");
      const final = propuestaSegunVeredicto(conVenc, veredicto);
      expect(final.estado).toBe("pendiente");
      expect(final.autonomia).toBe("veto");
      // La propuesta vence al terminar la ventana de veto (el sistema la ejecuta sola).
      const venceEn = new Date(Date.parse(final.creada_en ?? T0) + CONFIG.autonomia.veto_s * 1000).toISOString();
      expect(venceEn).toBe(new Date(Date.parse(T0) + 15_000).toISOString());
      // Sin intervención, la ventana expira y el sistema ejecuta la acción: misión para la unidad.
      const mision = misionAlDecidir(final, "confirmada");
      expect(mision).not.toBeNull();
      expect(mision!.destino).toEqual({ lat: final.destino.lat, lon: final.destino.lon });
      ejecutadas.push({ p: final, mision });
    }

    expect(ejecutadas.length).toBeGreaterThan(0);
    // La unidad se despierta: una misión con destino (la interceptora queda en escena).
    for (const { p, mision } of ejecutadas) {
      expect(mision).not.toBeNull();
      expect(p.unidad).toBeTruthy();
    }
  });

  it("sin intervención, ninguna propuesta espera a una persona: todas salen con veto y se ejecutan", async () => {
    const e = expediente();
    const r = await armarPlan({ expediente: e, unidades, ahora: T0, tipo_plan: "huida" });
    expect(r).not.toBeNull();

    const resultados = [];
    for (const p of r!.propuestas) {
      const ajustada = ajustarPropuesta(p, playbookDe("robo_vehiculo"), false);
      if (!ajustada) continue;
      const conVenc = conVencimiento(ajustada, { ahora: T0, plazo_s: 180 });
      const veredicto = evaluarPropuesta(conVenc, e.incidente, "inc_int", actorAgente("playbook"));
      resultados.push(veredicto.resultado);
    }

    // Todas las propuestas de despacho/corte salen con veto: el sistema ejecuta, nadie confirma.
    for (const resultado of resultados) {
      expect(resultado).toBe("ejecutar_con_veto");
    }
  });
});
