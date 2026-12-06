// Reductor del expediente: aplica cada Evento de la bitácora sobre el Expediente.
// Dueño: incidente. Puro: sin bindings, se prueba en Node (test/incidente*.test.ts).
//
// El expediente es la suma de la bitácora. Así:
// - el estado actual = reducir(todos los eventos);
// - rebobinar = reducir(eventos hasta la hora t);
// - una central que se reconecta pide los eventos desde su último seq.
//
// Cada evento que cambia el Incidente sube su `version` en 1. "incidente.abierto" e
// "incidente.actualizado" traen el Incidente completo y lo reemplazan tal cual.

import type {
  CentralSumada,
  EventoCualquiera,
  Expediente,
  Incidente,
  Prediccion,
  Propuesta,
  Senal,
  TramoSinCobertura,
} from "../contrato";
import { confianzaIncidente } from "../autonomia";
import { eventosHasta } from "../eventos";
import { giroDe } from "./giro";
import { aporteDeHallazgo, contarFuentes, fusionarAporte, fusionarSenal } from "./fusion";

/** Expediente vacío: el estado antes del primer evento. */
export const EXPEDIENTE_VACIO: Expediente = {
  incidente: null,
  senales: [],
  razones_union: {},
  prediccion: null,
  giro_ruta: null,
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

/** Reduce una lista de eventos (en orden de seq) desde `base`. */
export function reducir(eventos: readonly EventoCualquiera[], base: Expediente = EXPEDIENTE_VACIO): Expediente {
  const ordenados = [...eventos].sort((a, b) => a.seq - b.seq);
  return ordenados.reduce(aplicarEvento, base);
}

/** Rebobinar: el expediente tal como estaba a la hora `t`. */
export function reducirHasta(eventos: readonly EventoCualquiera[], t: string): Expediente {
  return reducir(eventosHasta(eventos, t));
}

/** Aplica un evento. No muta `exp`: devuelve un expediente nuevo. */
export function aplicarEvento(exp: Expediente, e: EventoCualquiera): Expediente {
  const siguiente = aplicarCuerpo(exp, e);
  return { ...siguiente, ultimo_seq: Math.max(exp.ultimo_seq, e.seq), t: e.t };
}

function aplicarCuerpo(exp: Expediente, e: EventoCualquiera): Expediente {
  switch (e.tipo) {
    case "incidente.abierto":
    case "incidente.actualizado":
      return { ...exp, incidente: e.payload };

    case "senal.recibida":
      return { ...exp, senales: agregarSenal(exp.senales, e.payload) };

    case "senal.unida": {
      const { senal, razon } = e.payload;
      const senales = agregarSenal(exp.senales, senal);
      const razones_union = { ...exp.razones_union, [senal.id]: razon };
      const incidente = cambiarIncidente(exp.incidente, e.t, (inc) => {
        const fundido = fusionarSenal(inc, senal);
        return {
          ...fundido,
          fuentes_independientes: contarFuentes(fundido.senales, senales),
          confianza: confianzaIncidente(fundido.senales, senales),
        };
      });
      return { ...exp, senales, razones_union, incidente };
    }

    case "hallazgo.agregado": {
      const h = e.payload;
      if (exp.hallazgos.some((x) => x.id === h.id)) return exp;
      const incidente = cambiarIncidente(exp.incidente, e.t, (inc) => fusionarAporte(inc, aporteDeHallazgo(h), h.id));
      return { ...exp, hallazgos: [...exp.hallazgos, h], incidente };
    }

    case "investigacion.consulta":
      return { ...exp, consultas: reemplazarPorId(exp.consultas, e.payload) };

    case "central.sumada":
      return { ...exp, incidente: cambiarIncidente(exp.incidente, e.t, (inc) => sumarCentral(inc, e.payload)) };

    case "prediccion.actualizada":
      return aplicarPrediccion({ ...exp, prediccion: e.payload, giro_ruta: girar(exp, e.payload, e.t) }, e.payload, e.t);

    case "zona.actualizada":
      return { ...exp, zona: e.payload };

    case "plan_tactico.propuesto": {
      const plan = e.payload;
      // Un plan nuevo reemplaza los puntos y los tramos sin cobertura del anterior. Los tramos
      // se vuelven a anotar con eventos tramo.sin_cobertura.
      const conPlan: Expediente = {
        ...exp,
        plan,
        puntos: plan.puntos,
        zona: plan.zona ?? exp.zona,
        prediccion: plan.prediccion,
        giro_ruta: girar(exp, plan.prediccion, e.t),
        sin_cobertura: [],
      };
      return aplicarPrediccion(conPlan, plan.prediccion, e.t);
    }

    case "tramo.sin_cobertura":
      return { ...exp, sin_cobertura: agregarTramo(exp.sin_cobertura, e.payload) };

    case "propuesta.creada":
      return { ...exp, propuestas: reemplazarPorId(exp.propuestas, e.payload) };

    case "decision.tomada": {
      const d = e.payload;
      const propuesta = exp.propuestas.find((p) => p.id === d.propuesta_id);
      const propuestas = exp.propuestas.map((p) =>
        p.id === d.propuesta_id ? { ...p, estado: d.resultado } : p,
      ) as Propuesta[];
      const decisiones = [...exp.decisiones.filter((x) => x.propuesta_id !== d.propuesta_id), d];
      let incidente = exp.incidente;
      // La unidad que sale: la de la propuesta si se confirmó; la de la versión cambiada si el
      // operador eligió otra (#25 en la ventana de veto, D32). Frenar o rechazar no asigna nada.
      const unidad =
        d.resultado === "confirmada" ? (propuesta?.unidad ?? null) : d.resultado === "cambiada" && !d.rechazada ? (d.cambio_a?.unidad ?? null) : null;
      if (unidad) {
        incidente = cambiarIncidente(exp.incidente, e.t, (inc) => asignarUnidad(inc, d.central, unidad));
      }
      return { ...exp, propuestas, decisiones, incidente };
    }

    case "aprobacion.vencida": {
      const id = e.payload.propuesta_id;
      const propuestas = exp.propuestas.map((p) =>
        p.id === id && p.estado === "pendiente" ? { ...p, estado: "vencida" as const } : p,
      );
      return { ...exp, propuestas };
    }

    case "aviso.enviado":
      return { ...exp, avisos: [...exp.avisos, e.payload] };

    case "aviso.armado": {
      const previos = (exp.avisos_armados ?? []).filter((a) => a.id !== e.payload.id);
      return { ...exp, avisos_armados: [...previos, e.payload] };
    }

    case "mensaje.emitido":
      return { ...exp, mensajes: [...exp.mensajes, e.payload] };

    case "limite.cruzado": {
      const { hacia } = e.payload;
      const incidente = cambiarIncidente(exp.incidente, e.t, (inc) => ({ ...inc, comuna_actual: hacia }));
      return { ...exp, incidente };
    }

    case "especialista.lanzado": {
      const p = e.payload;
      const especialistas = [
        ...exp.especialistas.filter((x) => x.id !== p.especialista_id),
        { id: p.especialista_id, rol: p.rol, pregunta: p.pregunta, plazo: p.plazo, estado: "trabajando" as const, lanzado_en: e.t },
      ];
      return { ...exp, especialistas };
    }

    case "incidente.cerrado": {
      const incidente = cambiarIncidente(exp.incidente, e.t, (inc) =>
        inc.estado === "cerrado" ? inc : { ...inc, estado: "cerrado", cerrado_en: e.t },
      );
      const propuestas = exp.propuestas.map((p) =>
        p.estado === "pendiente" ? { ...p, estado: "vencida" as const } : p,
      );
      return { ...exp, incidente, propuestas };
    }

    // Quedan en la bitácora, pero no cambian el expediente.
    case "serie.detectada":
    case "conflicto.recurso":
    case "vigia.alerta":
    case "vigia.estado":
      return exp;

    case "unidad.actualizada": {
      const u = e.payload;
      const unidades = [...(exp.unidades ?? []).filter((x) => x.id !== u.id), u];
      return { ...exp, unidades };
    }

    default: {
      const nunca: never = e;
      void nunca;
      return exp;
    }
  }
}

// ─── Auxiliares ──────────────────────────────────────────────────────────────

/**
 * Aplica `cambio` al incidente. Si algo cambió, sube la versión y la hora. Sin incidente,
 * no hace nada (un evento que llega antes de abrir no inventa un incidente).
 */
function cambiarIncidente(inc: Incidente | null, t: string, cambio: (i: Incidente) => Incidente): Incidente | null {
  if (!inc) return null;
  const nuevo = cambio(inc);
  if (igual(nuevo, inc)) return inc;
  return { ...nuevo, version: inc.version + 1, actualizado_en: t };
}

/** La ruta más probable pasa a ser la ruta_probable del incidente. */
/** El último giro de la favorita: el nuevo si la predicción lo trae, si no el que había (A3). */
function girar(exp: Expediente, p: Prediccion, t: string): Expediente["giro_ruta"] {
  return giroDe(exp.prediccion, p, exp.senales, t) ?? exp.giro_ruta ?? null;
}

function aplicarPrediccion(exp: Expediente, p: Prediccion, t: string): Expediente {
  const mejor = [...p.rutas].sort((a, b) => b.probabilidad - a.probabilidad)[0];
  if (!mejor) return exp;
  const incidente = cambiarIncidente(exp.incidente, t, (inc) => ({
    ...inc,
    ruta_probable: mejor.polilinea,
    procedencia: { ...inc.procedencia, ruta_probable: [...mejor.senales] },
  }));
  return { ...exp, incidente };
}

function sumarCentral(inc: Incidente, s: CentralSumada): Incidente {
  const previa = inc.centrales.find((c) => c.central === s.central);
  if (!previa) return { ...inc, centrales: [...inc.centrales, { ...s, unidades: [...s.unidades] }] };
  const unidades = [...new Set([...previa.unidades, ...s.unidades])];
  if (unidades.length === previa.unidades.length) return inc;
  return { ...inc, centrales: inc.centrales.map((c) => (c.central === s.central ? { ...previa, unidades } : c)) };
}

function asignarUnidad(inc: Incidente, central: string, unidad: string): Incidente {
  return {
    ...inc,
    centrales: inc.centrales.map((c) =>
      c.central === central && !c.unidades.includes(unidad) ? { ...c, unidades: [...c.unidades, unidad] } : c,
    ),
  };
}

function agregarSenal(senales: readonly Senal[], s: Senal): Senal[] {
  return senales.some((x) => x.id === s.id) ? [...senales] : [...senales, s];
}

function agregarTramo(tramos: readonly TramoSinCobertura[], t: TramoSinCobertura): TramoSinCobertura[] {
  const mismo = (x: TramoSinCobertura) => x.ruta === t.ruta && x.comuna === t.comuna;
  return tramos.some(mismo) ? tramos.map((x) => (mismo(x) ? t : x)) : [...tramos, t];
}

function reemplazarPorId<T extends { id: string }>(lista: readonly T[], item: T): T[] {
  return lista.some((x) => x.id === item.id) ? lista.map((x) => (x.id === item.id ? item : x)) : [...lista, item];
}

function igual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
