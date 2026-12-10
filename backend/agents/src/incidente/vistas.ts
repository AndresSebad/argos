// Vistas del expediente: lo que ve cada audiencia y la fila del índice del orquestador.
// Dueño: incidente. Puro: se prueba en Node.
//
// Incidente compartido: todas las centrales ven todo el expediente. Cada una recibe solo las
// propuestas sobre sus unidades y los mensajes escritos para ella. La vista general (mando
// metropolitano) ve todo y no confirma nada. El operador que decidió o cerró (en la web, su
// correo de Cloudflare Access) solo lo ve su propia central: las demás ven OPERADOR_OCULTO (#27).

import type { Audiencia, Decision, EventoCualquiera, Expediente, ResumenIncidente, RutaEnResumen, VistaIncidente } from "../contrato";
import { CENTRAL_GENERAL } from "../ids";

/** Lo que ven las otras centrales (y la vista general) en lugar del operador que decidió. */
export const OPERADOR_OCULTO = "operador de la central dueña";

/** La decisión como la ve una audiencia: el operador, solo su central. "sistema" (D32) no es una cuenta: se ve. */
function decisionPara(d: Decision, audiencia: Audiencia): Decision {
  return d.central === audiencia || d.decidido_por === "sistema" ? d : { ...d, operador: OPERADOR_OCULTO };
}

/** El expediente como lo ve una audiencia. */
export function vistaPara(exp: Expediente, audiencia: Audiencia): VistaIncidente {
  const decisiones = exp.decisiones.map((d) => decisionPara(d, audiencia));
  if (audiencia === CENTRAL_GENERAL) {
    return { ...exp, decisiones, audiencia, puede_confirmar: [] };
  }
  const propuestas = exp.propuestas.filter((p) => p.central === audiencia);
  return {
    ...exp,
    decisiones,
    propuestas,
    mensajes: exp.mensajes.filter((m) => m.audiencia === audiencia),
    audiencia,
    puede_confirmar: propuestas.filter((p) => p.estado === "pendiente").map((p) => p.id),
  };
}

/** ¿La audiencia recibe este evento por WebSocket? Mismo filtro que vistaPara. */
export function eventoVisible(e: EventoCualquiera, audiencia: Audiencia): boolean {
  if (audiencia === CENTRAL_GENERAL) return true;
  if (e.tipo === "propuesta.creada") return e.payload.central === audiencia;
  if (e.tipo === "mensaje.emitido") return e.payload.audiencia === audiencia;
  return true;
}

/**
 * El evento como lo ve una audiencia (después de eventoVisible): la decisión y el cierre llevan
 * el operador solo para su central. No cambia el evento original de la bitácora.
 */
export function eventoPara(e: EventoCualquiera, audiencia: Audiencia): EventoCualquiera {
  if (e.tipo === "decision.tomada" && e.payload.central !== audiencia) {
    return { ...e, payload: decisionPara(e.payload, audiencia) };
  }
  if (e.tipo === "incidente.cerrado" && e.actor.central !== audiencia) {
    return { ...e, payload: { ...e.payload, operador: OPERADOR_OCULTO } };
  }
  return e;
}

/**
 * Audiencia de una conexión, leída de la URL del WebSocket (`?central=...`).
 * Sin parámetro, la vista general.
 */
export function audienciaDeUri(uri: string | null | undefined): Audiencia {
  if (!uri) return CENTRAL_GENERAL;
  try {
    const central = new URL(uri, "http://local").searchParams.get("central");
    return central && central.trim() ? central.trim() : CENTRAL_GENERAL;
  } catch {
    return CENTRAL_GENERAL;
  }
}

/**
 * Rutas probables del último plan para la regla de unión (D18). El auto parte del último
 * avistamiento de la zona de búsqueda; sin zona, a la hora en que se calculó la predicción.
 */
export function rutasParaUnion(exp: Pick<Expediente, "prediccion" | "zona">): RutaEnResumen[] {
  const p = exp.prediccion;
  if (!p) return [];
  const desde = exp.zona?.ultimo_avistamiento.hora ?? p.calculada_en;
  return p.rutas
    .filter((r) => r.polilinea.length > 0)
    .map((r) => ({
      id: r.id,
      polilinea: r.polilinea,
      probabilidad: r.probabilidad,
      desde,
      duracion_s: r.duracion_s ?? null,
    }));
}

/** Fila del índice del orquestador. Null si el incidente aún no se abrió. */
export function resumenDe(exp: Expediente): ResumenIncidente | null {
  const inc = exp.incidente;
  if (!inc) return null;

  const propias = exp.senales.filter((s) => inc.senales.includes(s.id));
  const ultimaSenal = propias.reduce<string>(
    (max, s) => (Date.parse(s.recibida_en) > Date.parse(max) ? s.recibida_en : max),
    inc.abierto_en,
  );

  // Último punto conocido: la huida si trae coordenadas; si no, la última señal con coordenadas.
  let lat: number | null = inc.huida?.lat ?? null;
  let lon: number | null = inc.huida?.lon ?? null;
  if (lat === null || lon === null) {
    const conPunto = [...propias]
      .filter((s) => s.lat !== null && s.lon !== null)
      .sort((a, b) => Date.parse(a.recibida_en) - Date.parse(b.recibida_en))
      .pop();
    lat = conPunto?.lat ?? null;
    lon = conPunto?.lon ?? null;
  }

  const unidades = exp.propuestas
    .filter((p) => p.unidad && (p.estado === "pendiente" || p.estado === "confirmada"))
    .map((p) => p.unidad as string);

  return {
    id: inc.id,
    version: inc.version,
    estado: inc.estado,
    tipo: inc.tipo,
    gravedad: inc.gravedad,
    prioridad: inc.prioridad,
    arma: inc.arma,
    vehiculo: inc.vehiculo,
    comuna_actual: inc.comuna_actual,
    lat,
    lon,
    ruta_probable: inc.ruta_probable,
    rutas_probables: rutasParaUnion(exp),
    ultima_senal_en: ultimaSenal,
    abierto_en: inc.abierto_en,
    centrales: inc.centrales.map((c) => c.central),
    unidades_pedidas: [...new Set(unidades)],
    origen: inc.origen,
    fuentes_independientes: inc.fuentes_independientes,
    simulada: inc.simulada,
    ...(persecucionDe(exp) ? { persecucion: persecucionDe(exp)! } : {}),
  };
}

/** El final de la persecución anotado por el mundo vivo (atrapado o escapado), o null si sigue. */
export function persecucionDe(exp: Pick<Expediente, "hallazgos">): "atrapado" | "escapado" | null {
  for (const h of exp.hallazgos) {
    const datos = (h.datos ?? {}) as { resultado?: unknown; aviso?: unknown };
    if (h.especialista !== "mundo" || datos.aviso !== undefined) continue;
    if (datos.resultado === "atrapado" || datos.resultado === "escapado") return datos.resultado;
  }
  return null;
}
