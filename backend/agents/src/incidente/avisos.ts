// Avisos que se arman cuando se ejecuta una propuesta (#25 con D32). Dueño: incidente. Puro.
//
// Cerrar el ciclo: el sistema propone y, cuando la acción se ejecuta, se arma el aviso a las
// otras centrales sumadas al incidente (Carabineros, la central vecina que sumó D19). Se ejecuta
// cuando el sistema la hace sola al vencer la ventana de veto (decidido_por "sistema"), cuando
// el operador la cambia (se ejecuta la versión cambiada) o cuando la confirma. El aviso queda en
// la bitácora (aviso.armado) y en la vista del caso con la marca "simulado, no enviado": no se
// entrega a ninguna central ni a nadie real. Informar, no ordenar.
//
// Frenar o rechazar no arma aviso: no se ejecuta nada. Tampoco una propuesta que ya es un aviso
// (accion "aviso.enviar"): confirmarla no despacha nada.

import { CONFIG } from "../config";
import type { AvisoArmado, Decision, Expediente, Propuesta, RolUnidad } from "../contrato";
import { CENTRAL_GENERAL } from "../ids";
import { decisionEjecuta } from "../mundo/despacho";
import { nombreAudiencia } from "../playbooks/mensajes";
import { formatoTiempo } from "../tactico";

const ROL_AVISO: Record<RolUnidad, string> = {
  seguir: "seguir a distancia",
  observar: "observar",
  interceptar: "interceptar",
  cubrir: "cubrir",
};

/** ID estable: decidir dos veces la misma propuesta no arma dos avisos. */
export function idAviso(propuestaId: string, destino: string): string {
  return `avi_${propuestaId}_${destino}`;
}

/** Texto del aviso. Sin la cuenta del operador ni datos personales. */
export function textoAvisoDecision(d: Decision, p: Propuesta): string {
  const quien = nombreAudiencia(d.central);
  const unidad = p.unidad ?? "sin unidad";
  const lugar = p.destino.nombre ?? `${p.destino.lat.toFixed(4)}, ${p.destino.lon.toFixed(4)}`;
  if (d.resultado === "cambiada" && d.cambio_a) {
    // La versión cambiada que se ejecuta, con el margen que recalculó el motor.
    const c = d.cambio_a;
    const otroLugar = c.destino.nombre ?? `${c.destino.lat.toFixed(4)}, ${c.destino.lon.toFixed(4)}`;
    const margen = c.margen_s !== null ? ` (margen ${formatoTiempo(c.margen_s)})` : "";
    return `${quien} cambió la propuesta: ${c.unidad} va a ${ROL_AVISO[p.rol]} en ${otroLugar}, llega en ${formatoTiempo(c.eta_unidad_s)}${margen}.`;
  }
  if (d.resultado === "cambiada") {
    // El texto que arma la web empieza con "Cambio:"; aquí sobra.
    const cambio = (d.cambio ?? "sin detalle").trim().replace(/^cambio:\s*/i, "").replace(/\.+$/, "");
    return `${quien} cambió la propuesta (${unidad}, ${ROL_AVISO[p.rol]} en ${lugar}): ${cambio}.`;
  }
  const eta = p.eta !== null ? `, llega en ${formatoTiempo(p.eta)}` : "";
  const margen = p.margen !== null ? ` (margen ${formatoTiempo(p.margen)})` : "";
  if (d.decidido_por === "sistema") {
    const sinVeto = CONFIG.autonomia.veto_s > 0 ? `Sin veto de ${quien} en ${CONFIG.autonomia.veto_s} s, ` : "";
    return `${sinVeto}Argos ejecutó: ${unidad} va a ${ROL_AVISO[p.rol]} en ${lugar}${eta}${margen}.`;
  }
  return `${quien} confirmó: ${unidad} va a ${ROL_AVISO[p.rol]} en ${lugar}${eta}${margen}.`;
}

/**
 * Avisos a armar por una decisión: uno por central sumada al incidente que no es la dueña de la
 * propuesta (ni la vista general, que ya ve todo). Vacío si la decisión no ejecuta nada (frenar,
 * rechazar, un cambio solo de texto fuera de la ventana de veto), si la propuesta ya era un
 * aviso o si no hay incidente.
 */
export function avisosAlDecidir(exp: Pick<Expediente, "incidente">, d: Decision, p: Propuesta): AvisoArmado[] {
  if (!decisionEjecuta(p, d) || p.accion === "aviso.enviar") return [];
  const inc = exp.incidente;
  if (!inc) return [];
  const destinos = [...new Set(inc.centrales.map((c) => c.central))].filter((c) => c !== d.central && c !== CENTRAL_GENERAL);
  const texto = textoAvisoDecision(d, p);
  return destinos.map((destino) => ({
    id: idAviso(d.propuesta_id, destino),
    incidente_id: inc.id,
    propuesta_id: d.propuesta_id,
    origen: d.central,
    destino,
    texto,
    armado_en: d.hora,
    entrega: "simulado_no_enviado",
    simulado: true,
  }));
}
