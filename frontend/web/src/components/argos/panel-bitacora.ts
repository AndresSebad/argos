import { nombreCentral, ROL_TEXTO } from "../../argos/adaptadores.ts";
import { lineasBitacora } from "../../argos/pensamiento.ts";
import type { LineaPensamiento, VistaCaso } from "../../argos/tipos.ts";
import { siglaUnidad } from "../../argos/unidades.ts";

const DECISION = {
  confirmada: "Confirmó",
  cambiada: "Cambió",
  frenada: "Frenó",
  rechazada: "Rechazó",
};

/** Las versiones anteriores del orquestador publican las señales y decisiones por separado. */
function eventosDelCaso(caso: VistaCaso): LineaPensamiento[] {
  const propuestas = new Map(caso.propuestas.map((p) => [p.id, p]));
  return [
    ...caso.senales.map((s): LineaPensamiento => ({
      id: s.id,
      hora: s.hora,
      actor: "senal",
      central: null,
      texto: s.texto,
      fuente: s.puerta === "llamada" ? "Llamada a la central" : s.fuente,
    })),
    ...caso.decisiones.map((d): LineaPensamiento => {
      const propuesta = propuestas.get(d.propuesta_id);
      const unidad = d.cambio_a?.unidad ?? propuesta?.unidad;
      const accion = propuesta ? ROL_TEXTO[propuesta.rol].toLowerCase() : "propuesta";
      const destino = d.cambio_a?.destino.nombre ?? propuesta?.destino.nombre;
      const detalle = [accion, unidad && siglaUnidad(unidad), destino].filter(Boolean).join(" · ");
      const sistema = d.decidido_por === "sistema";
      const verbo = sistema && d.resultado === "confirmada" ? "Ejecutó" : DECISION[d.resultado];
      return {
        id: d.propuesta_id,
        hora: d.hora,
        actor: sistema ? "sistema" : "operador",
        central: d.central,
        texto: `${verbo}: ${detalle}.`,
        fuente: sistema ? "Orquestador de Argos" : `Operador de ${nombreCentral(d.central)}`,
      };
    }),
  ].sort((a, b) => Date.parse(b.hora) - Date.parse(a.hora));
}

export function seccionesPensamiento(caso: VistaCaso) {
  const hayCorte = caso.propuestas.some((p) => p.rol === "interceptar" && (p.estado === "confirmada" || p.estado === "cambiada"));
  const eventos = caso.pensamiento?.length ? caso.pensamiento : eventosDelCaso(caso);
  const hallazgos: LineaPensamiento[] = [];
  const bitacora: LineaPensamiento[] = [];
  const vistos = new Set<string>();

  for (const l of lineasBitacora(eventos, hayCorte)) {
    if (l.actor === "argos" && (/^Pone a pensar a:/i.test(l.texto) || l.fuente === "Mensaje del playbook")) continue;
    const texto = l.actor === "supervisor" ? l.texto.replace(/\s*·\s*sale sola en .+$/i, ".") : l.texto;
    const clave = `${l.actor}|${l.rol ?? ""}|${l.central ?? ""}|${texto.toLocaleLowerCase("es-CL").replace(/[.!?]+$/, "")}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    const destino = l.actor === "especialista" && l.rol !== "mundo" ? hallazgos : bitacora;
    destino.push({ ...l, texto });
  }
  return { hallazgos, bitacora };
}
