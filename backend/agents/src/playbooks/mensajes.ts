// Mensajes por audiencia (mensaje.emitido). El LLM redacta para la vista general, cada
// central y Carabineros a partir del plan. Todas las audiencias ven el mismo "por qué": se
// arma en código y se agrega igual a cada mensaje.
// Controles: el auditor marca las frases sin respaldo y la limpieza quita datos personales.
// Sin LLM (replay sin caché), el mensaje sale de una plantilla con los mismos datos.
// Dueño: playbook.

import { z } from "zod";
import type { EnvLLM } from "../clientes/llm";
import { pedirJson, Presupuesto } from "../clientes/llm";
import { COMUNAS_SANTIAGO, CONFIG } from "../config";
import type { Audiencia, Expediente, Mensaje, OrigenRespuesta, PlanTactico, Propuesta } from "../contrato";
import { auditarAfirmaciones } from "../especialistas/auditor";
import { limpiarTexto } from "../especialistas/privacidad";
import { CENTRAL_CARABINEROS, CENTRAL_GENERAL, CENTRAL_PDI, comunaDeCentral } from "../ids";
import type { DefinicionPlaybook } from "./definiciones";
import { centralOrigen, hayArma, propuestasDeAudiencia } from "./politica";

export function nombreComuna(codigo: string | null | undefined): string {
  if (!codigo) return "comuna sin definir";
  return COMUNAS_SANTIAGO.find((c) => c.codigo === codigo)?.nombre ?? codigo;
}

export function nombreAudiencia(a: Audiencia): string {
  if (a === CENTRAL_GENERAL) return "Vista general";
  if (a === CENTRAL_CARABINEROS) return "Carabineros";
  if (a === CENTRAL_PDI) return "PDI";
  const comuna = comunaDeCentral(a);
  return comuna ? `Seguridad municipal de ${nombreComuna(comuna)}` : a;
}

const ROLES_TEXTO: Record<Propuesta["rol"], string> = {
  seguir: "sigue a distancia",
  observar: "observa",
  interceptar: "intercepta",
  cubrir: "cubre",
};

function minutos(segundos: number | null): string {
  if (segundos === null) return "?";
  return `${Math.max(0, Math.round(segundos / 60))} min`;
}

/** Una propuesta en una línea. */
export function lineaPropuesta(p: Propuesta): string {
  if (p.accion === "aviso.enviar") return `Aviso a ${nombreAudiencia(p.central)}: ${p.motivo}`;
  const destino = p.destino.nombre ?? `${p.destino.lat.toFixed(4)}, ${p.destino.lon.toFixed(4)}`;
  const margen = p.margen === null ? "" : p.margen >= 0 ? `, ${minutos(p.margen)} antes que el auto` : `, llega ${minutos(-p.margen)} tarde`;
  return `${p.unidad ?? "Unidad por definir"} ${ROLES_TEXTO[p.rol]} en ${destino} (llega en ${minutos(p.eta)}${margen})`;
}

/**
 * El "por qué" común: qué señales, qué tiempos y qué reglas respaldan las propuestas.
 * Es el mismo texto para todas las audiencias.
 */
export function porQue(def: DefinicionPlaybook, expediente: Expediente, plan: PlanTactico | null): string {
  const inc = expediente.incidente;
  const fuentes = [...new Set(expediente.senales.map((s) => s.fuente))];
  const ids = expediente.senales.slice(-5).map((s) => s.id);
  const partes = [
    `${expediente.senales.length} señal(es) de ${fuentes.join(", ") || "sin fuente"}, ${inc?.fuentes_independientes ?? 0} independiente(s) (${ids.join(", ")})`,
  ];
  if (hayArma(expediente)) {
    partes.push(CONFIG.tactico.arma_restringe_municipal ? "hay un arma: solo Carabineros intercepta y la seguridad municipal no interviene" : "hay un arma");
  }
  if (def.municipal_se_aleja) partes.push("disparos: la seguridad municipal se aleja");
  if (plan) {
    const mejor = [...plan.prediccion.rutas].sort((a, b) => b.probabilidad - a.probabilidad)[0];
    if (mejor) partes.push(`ruta más probable ${Math.round(mejor.probabilidad * 100)}%`);
    partes.push(`tiempos: ${plan.fuente_tiempos}`);
    if (plan.sin_cobertura.length) partes.push(`${plan.sin_cobertura.length} tramo(s) sin cobertura`);
  }
  partes.push("cada unidad la decide su propia central");
  return `Por qué: ${partes.join("; ")}.`;
}

/** Plantilla sin LLM. Usa solo datos del plan y del expediente. */
export function plantilla(audiencia: Audiencia, def: DefinicionPlaybook, expediente: Expediente, propuestas: Propuesta[]): string {
  const inc = expediente.incidente;
  const tipo = def.nombre;
  const comuna = nombreComuna(inc?.comuna_actual);
  const propias = propuestasDeAudiencia(audiencia, propuestas);
  const lineas = propias.map(lineaPropuesta);
  const vehiculo =
    !def.reservado && inc?.vehiculo
      ? ` Vehículo: ${[inc.vehiculo.marca_modelo, inc.vehiculo.color, inc.vehiculo.patente].filter(Boolean).join(", ")}.`
      : "";
  if (audiencia === CENTRAL_GENERAL) {
    return `${tipo} en ${comuna}.${vehiculo} ${propuestas.length} propuesta(s): ${lineas.join("; ") || "ninguna"}.`;
  }
  if (audiencia === CENTRAL_CARABINEROS) {
    return `${tipo} en ${comuna}.${vehiculo} Para Carabineros: ${lineas.join("; ") || "sin propuestas por ahora; ve el expediente completo"}.`;
  }
  if (audiencia === centralOrigen(inc)) {
    return `${tipo} en tu comuna.${vehiculo} Tus unidades: ${lineas.join("; ") || "sin propuestas por ahora"}.`;
  }
  return (
    `${tipo} en ${comuna}: puede entrar a tu comuna.${vehiculo} ` +
    (lineas.length ? `Tus unidades: ${lineas.join("; ")}.` : "Ubica tus unidades según el expediente.")
  );
}

const redaccionSchema = z.object({ texto: z.string().min(1).max(700) });

function instruccionAudiencia(audiencia: Audiencia, origen: string | null): string {
  if (audiencia === CENTRAL_GENERAL) return "Es el mando metropolitano: ve todo y no confirma nada. Resume rutas, unidades y puntos sin cubrir.";
  if (audiencia === CENTRAL_CARABINEROS) return "Es Carabineros: intercepta y cierra rutas, sin límite comunal. Resume los puntos de intercepción.";
  if (audiencia === origen) return "Es la central de la comuna de origen: dile quién sigue y quién se queda cubriendo.";
  return "Es la central de una comuna vecina: dile cuánto falta para que el hecho entre a su comuna y dónde ubicar sus unidades.";
}

export interface ResultadoMensaje {
  mensaje: Mensaje;
  origen: OrigenRespuesta;
  sin_respaldo: number;
}

/** Redacta el mensaje de una audiencia. Nunca lanza. */
export async function redactarMensaje(
  env: EnvLLM,
  audiencia: Audiencia,
  def: DefinicionPlaybook,
  expediente: Expediente,
  plan: PlanTactico | null,
  propuestas: Propuesta[],
  ahora: string,
): Promise<ResultadoMensaje> {
  const inc = expediente.incidente;
  const propias = propuestasDeAudiencia(audiencia, propuestas);
  const base = plantilla(audiencia, def, expediente, propuestas);
  const porque = porQue(def, expediente, plan);
  const presupuesto = new Presupuesto(3, 12000);

  const r = await pedirJson(env, {
    esquema: redaccionSchema,
    sistema: [
      `Redactas el mensaje para ${nombreAudiencia(audiencia)} sobre un incidente en curso en Santiago.`,
      instruccionAudiencia(audiencia, centralOrigen(inc)),
      "Reglas: 2 a 4 frases cortas, en español. Usa solo los datos dados. No inventes horas, unidades ni lugares.",
      "Propones, no ordenas: cada central decide sobre sus unidades.",
      "Nunca escribas nombres de personas privadas, RUT ni teléfonos.",
      def.reservado ? "La información es reservada: no repitas detalles del vehículo ni de las personas." : "",
    ]
      .filter(Boolean)
      .join("\n"),
    usuario: JSON.stringify({
      tipo: def.nombre,
      comuna: nombreComuna(inc?.comuna_actual),
      arma: hayArma(expediente),
      vehiculo: def.reservado ? null : inc?.vehiculo ?? null,
      propuestas: propias.map(lineaPropuesta),
      total_propuestas: propuestas.length,
      sin_cobertura: plan?.sin_cobertura.map((t) => nombreComuna(t.comuna)) ?? [],
      borrador: base,
    }),
    fallback: () => ({ texto: base }),
    presupuesto,
  });

  let cuerpo = r.valor.texto;
  let sinRespaldo = 0;
  if (r.origen !== "fallback") {
    const auditoria = await auditarAfirmaciones(env, cuerpo, expediente, presupuesto);
    cuerpo = auditoria.texto_marcado;
    sinRespaldo = auditoria.sin_respaldo;
  }
  return {
    mensaje: {
      incidente_id: inc?.id ?? "",
      audiencia,
      texto: limpiarTexto(`${cuerpo}\n${porque}`),
      propuestas: propias.map((p) => p.id),
      emitido_en: ahora,
    },
    origen: r.origen,
    sin_respaldo: sinRespaldo,
  };
}
