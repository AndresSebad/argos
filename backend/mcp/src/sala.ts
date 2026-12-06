// Lógica pura de las tools que hablan con hack-agents: resolver centrales e incidentes,
// limpiar textos y dar forma a las salidas para el modelo. Sin red ni D1: se prueba con bun test.

import { DatoNoEncontrado, normalizar } from "./datos";
import { FaltaConfirmacion } from "./durante";
import type {
  AlternativasPropuesta,
  CentralId,
  DatosDecision,
  EstadoCiudad,
  EstadoReplay,
  Evento,
  Propuesta,
  ResumenIncidente,
  Vehiculo,
  VistaIncidente,
} from "./agentes_cliente";

// ─── Fuente, límites y escenario ─────────────────────────────────────────────

export const FUENTE_AGENTES = {
  nombre: "Orquestador de Argos (hack-agents): incidentes compartidos entre centrales",
  nota:
    "Señales de X, llamadas y monitoreo, clasificadas con Jev. Fiscalía RSS y Transporte " +
    "Informa todavía no están conectadas (hack-api no las expone): ninguna señal viene de ellas. " +
    "Las propuestas " +
    "son del sistema: solo una persona de la central dueña las confirma.",
} as const;

export const LIMITES_AGENTES =
  "Solo incidentes en curso (antes y durante), no la investigación posterior. Un incidente es " +
  "uno solo y compartido: todas las centrales sumadas ven el mismo expediente, no hay traspaso. " +
  "La patente, los RUT y los teléfonos no se muestran en el chat. No sumes estos incidentes con " +
  "las cifras de Carabineros: son otra fuente y otra ventana.";

/**
 * Escenario de demo que arranca iniciar_replay. D22: el formato y los nombres de los escenarios
 * los fija el replay de hack-agents; aquí solo se elige el id por defecto.
 */
export const ESCENARIO_DEMO = "las-condes-vitacura";

// ─── Comunas y centrales ─────────────────────────────────────────────────────

/** Código de comuna → nombre legible. Puede venir vacío si D1 no responde. */
export type NombresComunas = Record<string, string>;

const MENORES = new Set(["de", "del", "la", "las", "los", "y", "el"]);

/** "SAN JOSE DE MAIPO" → "San Jose de Maipo". */
export function titulo(texto: string): string {
  return texto
    .toLowerCase()
    .split(/\s+/)
    .map((p, i) => (i > 0 && MENORES.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(" ");
}

export function nombreComuna(codigo: string | null | undefined, nombres: NombresComunas): string | null {
  if (!codigo) return null;
  return nombres[codigo] ?? codigo;
}

export function nombreCentral(id: CentralId, nombres: NombresComunas): string {
  if (id === "general") return "Vista general (mando metropolitano)";
  if (id === "carabineros") return "Carabineros";
  if (id === "pdi") return "PDI";
  if (id === "samu") return "SAMU (solo recibe avisos)";
  const comuna = id.startsWith("municipal-") ? id.slice("municipal-".length) : null;
  if (comuna) return `Seguridad municipal de ${nombreComuna(comuna, nombres)}`;
  return id;
}

export interface CentralResuelta {
  id: CentralId;
  nombre: string;
}

/** Resuelve una comuna por nombre o código. Es Datos.resolverComuna (D1). */
export type ResolverComuna = (texto: string) => Promise<{ id: number; nombre: string }>;

const PREFIJOS_MUNICIPALES = [
  "central de monitoreo de",
  "central de monitoreo",
  "central municipal de",
  "central de",
  "central",
  "seguridad ciudadana de",
  "seguridad ciudadana",
  "seguridad municipal de",
  "seguridad municipal",
  "seguridad publica de",
  "direccion de seguridad de",
  "municipalidad de",
  "municipio de",
  "municipal de",
  "municipal",
  "sc de",
  "sc",
];

/**
 * Central por texto tolerante: "carabineros", "PDI", "general", "municipal-13114", "13114",
 * "sc-vitacura", "seguridad ciudadana de las condes" o solo "las condes".
 */
export async function resolverCentral(texto: string, resolverComuna: ResolverComuna): Promise<CentralResuelta> {
  const limpio = normalizar(texto).toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!limpio) throw new DatoNoEncontrado("Indica la central (por ejemplo, \"carabineros\" o \"Las Condes\").");
  if (/^(vista )?general$|^mando( metropolitano)?$/.test(limpio)) {
    return { id: "general", nombre: nombreCentral("general", {}) };
  }
  if (/\bcarabineros\b/.test(limpio)) return { id: "carabineros", nombre: "Carabineros" };
  if (/^pdi$|\bpdi\b|investigaciones/.test(limpio)) return { id: "pdi", nombre: "PDI" };

  let resto = limpio;
  for (const prefijo of PREFIJOS_MUNICIPALES) {
    if (resto === prefijo) {
      resto = "";
      break;
    }
    if (resto.startsWith(`${prefijo} `)) {
      resto = resto.slice(prefijo.length + 1);
      break;
    }
  }
  if (!resto) {
    throw new DatoNoEncontrado(
      `"${texto}" no indica de qué comuna es la central. Usa "carabineros", "pdi", "general" o el nombre de la comuna.`,
    );
  }
  const comuna = await resolverComuna(resto);
  const nombre = titulo(comuna.nombre);
  return { id: `municipal-${comuna.id}`, nombre: `Seguridad municipal de ${nombre}` };
}

// ─── Privacidad ──────────────────────────────────────────────────────────────

const RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g;
const TELEFONO = /(?:\+?56[\s-]?)?\b9[\s-]?\d{4}[\s-]?\d{4}\b/g;
// Patentes chilenas: BBBB12 (nueva) y BB1234 (antigua), juntas o con guion o punto. Sin
// espacios como separador: "la de 12" no es una patente.
const PATENTE = /\b[A-Za-z]{2}[·.-]?[A-Za-z]{2}[·.-]?\d{2}\b|\b[A-Za-z]{2}[·.-]?\d{2}[·.-]?\d{2}\b/g;

// Nombre que alguien dice al presentarse: "me llamo X", "mi nombre es X", "soy X" o "habla X"
// (estos dos, solo con mayúscula). Respaldo por si un texto llega sin limpiar desde hack-agents.
const PRESENTACION =
  /\b([Mm]e llamo|[Mm]i nombre es)\s+[\p{L}'-]+(?:\s+(?!y\b|e\b|de\b|del\b|en\b|que\b|vivo\b|estoy\b|desde\b)[\p{L}'-]+){0,2}|\b([Ss]oy|[Ll]e habla|[Hh]abla)\s+\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*){0,2}/gu;

/** Quita RUT, teléfonos, patentes y nombres de quien se presenta, y lo corta a `max` caracteres. */
export function limpiarTexto(texto: string | null | undefined, max = 280): string | null {
  if (texto == null) return null;
  const limpio = texto
    .replace(PRESENTACION, (todo: string, frase1?: string, frase2?: string) => `${frase1 ?? frase2} [nombre oculto]`)
    .replace(RUT, "[RUT oculto]")
    .replace(TELEFONO, "[teléfono oculto]")
    .replace(PATENTE, "[patente oculta]")
    .replace(/\s+/g, " ")
    .trim();
  return limpio.length > max ? `${limpio.slice(0, max - 1)}…` : limpio;
}

/** El vehículo sin patente. La patente queda en el expediente de la central. */
export function sinPatente(v: Vehiculo | null): (Omit<Vehiculo, "patente"> & { patente_registrada: boolean }) | null {
  if (!v) return null;
  return {
    marca_modelo: v.marca_modelo,
    color: v.color,
    descripcion: limpiarTexto(v.descripcion),
    patente_registrada: Boolean(v.patente),
  };
}

// ─── Simulado ────────────────────────────────────────────────────────────────

export interface DeclaracionDemo {
  demo: boolean;
  demos: number;
  total: number;
  texto: string;
}

/** Cuenta lo simulado de una lista y lo dice en una frase. */
export function declararDemo(items: readonly { demo: boolean }[]): DeclaracionDemo {
  const demos = items.filter((i) => i.demo).length;
  const total = items.length;
  const texto =
    total === 0
      ? "No hay datos que declarar."
      : demos === total
        ? "Todo viene de la demo."
        : demos === 0
          ? "Nada viene de la demo."
          : `${demos} de ${total} elementos vienen de la demo.`;
  return { demo: demos > 0, demos, total, texto };
}

// ─── Hora ────────────────────────────────────────────────────────────────────

/**
 * Hora para rebobinar. Acepta ISO 8601 o "HH:MM". Con "HH:MM" usa el día y la zona de la hora
 * de referencia (la apertura del incidente).
 */
export function horaAIso(entrada: string, referencia: string | null): string {
  const texto = entrada.trim();
  const hhmm = texto.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!hhmm) {
    if (Number.isNaN(Date.parse(texto))) {
      throw new DatoNoEncontrado(`Hora no válida: "${entrada}". Usa "HH:MM", "HH:MM:SS" o ISO 8601.`);
    }
    return texto;
  }
  const h = Number(hhmm[1]);
  const m = Number(hhmm[2]);
  const seg = hhmm[3] ?? "00";
  if (h > 23 || m > 59 || Number(seg) > 59) throw new DatoNoEncontrado(`Hora no válida: "${entrada}".`);
  const ref = referencia?.match(/^(\d{4}-\d{2}-\d{2})T[\d:.]+(Z|[+-]\d{2}:\d{2})?$/);
  if (!ref) {
    throw new DatoNoEncontrado(`No sé el día de "${entrada}". Pasa la hora completa en ISO 8601.`);
  }
  return `${ref[1]}T${String(h).padStart(2, "0")}:${hhmm[2]}:${seg}${ref[2] ?? ""}`;
}

function antesDe(t: string, limite: string): boolean {
  return Date.parse(t) <= Date.parse(limite);
}

// ─── Sala de situación ───────────────────────────────────────────────────────

function resumenIncidente(i: ResumenIncidente, nombres: NombresComunas) {
  return {
    id: i.id,
    estado: i.estado,
    tipo: i.tipo,
    gravedad: i.gravedad,
    prioridad: i.prioridad,
    arma: i.arma,
    vehiculo: sinPatente(i.vehiculo),
    comuna: nombreComuna(i.comuna_actual, nombres),
    comuna_codigo: i.comuna_actual,
    lat: i.lat,
    lon: i.lon,
    ultima_senal_en: i.ultima_senal_en,
    centrales: i.centrales.map((c) => ({ id: c, nombre: nombreCentral(c, nombres) })),
    unidades_pedidas: i.unidades_pedidas,
    origen: i.origen,
    fuentes_independientes: i.fuentes_independientes,
    demo: i.demo,
  };
}

const ORDEN_PRIORIDAD: Record<string, number> = { maxima: 0, critica: 1, alta: 2, serie: 3, media: 4, baja: 5 };

/** Sala de situación para el modelo. `comunas` vacío = toda la ciudad. */
export function resumirCiudad(estado: EstadoCiudad, nombres: NombresComunas, comunas: string[] = []) {
  const filtro = new Set(comunas);
  const enAmbito = (c: string | null) => filtro.size === 0 || (c != null && filtro.has(c));

  const incidentes = estado.incidentes_activos
    .filter((i) => enAmbito(i.comuna_actual))
    .sort((a, b) => (ORDEN_PRIORIDAD[a.prioridad ?? ""] ?? 9) - (ORDEN_PRIORIDAD[b.prioridad ?? ""] ?? 9));
  const vigias = estado.vigias.filter((v) => enAmbito(v.comuna));
  const alertas = vigias.flatMap((v) => v.alertas_activas);
  const series = estado.series.filter((s) => filtro.size === 0 || s.comunas.some((c) => filtro.has(c)));
  const unidades = estado.unidades.filter((u) => filtro.size === 0 || enAmbito(u.comuna));

  const porPrioridad: Record<string, number> = {};
  for (const i of incidentes) porPrioridad[i.prioridad ?? "sin_prioridad"] = (porPrioridad[i.prioridad ?? "sin_prioridad"] ?? 0) + 1;

  const porCentral: Record<string, { central: string; total: number; por_estado: Record<string, number> }> = {};
  for (const u of unidades) {
    const fila = (porCentral[u.central] ??= { central: nombreCentral(u.central, nombres), total: 0, por_estado: {} });
    fila.total++;
    fila.por_estado[u.estado] = (fila.por_estado[u.estado] ?? 0) + 1;
  }

  return {
    actualizado_en: estado.actualizado_en,
    periodo: { texto: `estado en curso al ${estado.actualizado_en}`, actualizado_en: estado.actualizado_en },
    ambito:
      filtro.size === 0
        ? { comunas: "todas las comunas con datos" }
        : { comunas: [...filtro].map((c) => nombreComuna(c, nombres)) },
    conteo: {
      incidentes_activos: incidentes.length,
      por_prioridad: porPrioridad,
      alertas_vigia: alertas.length,
      series: series.length,
      unidades: unidades.length,
    },
    incidentes_activos: incidentes.map((i) => resumenIncidente(i, nombres)),
    vigias: vigias
      .map((v) => ({
        comuna: nombreComuna(v.comuna, nombres),
        comuna_codigo: v.comuna,
        senales_ultima_hora: v.senales_ultima_hora,
        alertas: v.alertas_activas.map((a) => ({
          id: a.id,
          regla: a.regla,
          tipo: a.tipo,
          sector: a.sector,
          texto: limpiarTexto(a.texto),
          emitida_en: a.emitida_en,
          demo: a.demo,
        })),
        actualizado_en: v.actualizado_en,
      }))
      .sort((a, b) => b.alertas.length - a.alertas.length || b.senales_ultima_hora - a.senales_ultima_hora),
    series: series.map((s) => ({
      id: s.id,
      incidentes: s.incidentes,
      comunas: s.comunas.map((c) => nombreComuna(c, nombres)),
      modus_operandi: limpiarTexto(s.criterio.modus_operandi),
      vehiculo: limpiarTexto(s.criterio.vehiculo),
      probabilidad: s.probabilidad,
      demo: s.demo,
    })),
    unidades_por_central: Object.values(porCentral),
    demo: declararDemo([...incidentes, ...alertas, ...series, ...unidades]),
  };
}

// ─── Elegir un incidente por texto ───────────────────────────────────────────

/**
 * Elige un incidente del índice. Sin texto: el único abierto. Con un id ("inc_..."): ese id,
 * aunque ya no esté en el índice. Con otro texto: busca por tipo o comuna.
 */
export function elegirIncidente(
  entrada: string | undefined,
  indice: readonly ResumenIncidente[],
  nombres: NombresComunas,
): string {
  const texto = entrada?.trim();
  const opciones = () =>
    indice.map((i) => `${i.id} (${i.tipo ?? "sin tipo"}, ${nombreComuna(i.comuna_actual, nombres) ?? "sin comuna"})`).join("; ");

  if (!texto) {
    if (indice.length === 1) return indice[0].id;
    if (indice.length === 0) {
      throw new DatoNoEncontrado("No hay incidentes abiertos. Usa estado_ciudad o inicia el replay con iniciar_replay.");
    }
    throw new DatoNoEncontrado(`Hay ${indice.length} incidentes abiertos: ${opciones()}. Indica cuál.`);
  }
  if (indice.some((i) => i.id === texto) || /^inc_[a-z0-9]+$/i.test(texto)) return texto;

  const clave = normalizar(texto.replace(/[_-]+/g, " "));
  const coincide = indice.filter((i) => {
    const campos = [i.id, i.tipo ?? "", nombreComuna(i.comuna_actual, nombres) ?? ""].map((c) =>
      normalizar(c.replace(/[_-]+/g, " ")),
    );
    return campos.some((c) => c.includes(clave)) || clave.split(" ").every((p) => campos.some((c) => c.includes(p)));
  });
  if (coincide.length === 1) return coincide[0].id;
  if (coincide.length > 1) {
    throw new DatoNoEncontrado(
      `"${texto}" coincide con varios incidentes: ${coincide.map((i) => i.id).join(", ")}. Indica cuál.`,
    );
  }
  throw new DatoNoEncontrado(
    indice.length
      ? `No encontré el incidente "${texto}". Abiertos: ${opciones()}.`
      : `No encontré el incidente "${texto}" y no hay incidentes abiertos.`,
  );
}

// ─── Bitácora ────────────────────────────────────────────────────────────────

type P = Record<string, any>;

/** Una frase por evento de la bitácora. */
export function textoEvento(e: Evento, nombres: NombresComunas): string {
  const p = (e.payload ?? {}) as P;
  const comuna = (c: unknown) => nombreComuna(typeof c === "string" ? c : null, nombres) ?? "?";
  const central = (c: unknown) => (typeof c === "string" ? nombreCentral(c, nombres) : "?");
  switch (e.tipo) {
    case "senal.recibida":
      return `Señal de ${p.fuente ?? "?"} (${p.puerta ?? "?"}): ${limpiarTexto(p.extracto, 140) ?? ""}`;
    case "incidente.abierto":
      return `Se abrió el incidente: ${p.tipo ?? "sin tipo"} en ${comuna(p.comuna_actual)}, prioridad ${p.prioridad ?? "?"}.`;
    case "incidente.actualizado":
      return `Incidente actualizado (versión ${p.version ?? "?"}): ${p.tipo ?? "sin tipo"} en ${comuna(p.comuna_actual)}.`;
    case "senal.unida":
      return `Señal unida al incidente: ${limpiarTexto(p.razon?.texto, 160) ?? "sin razón"}`;
    case "investigacion.consulta":
      return `Consulta de ${p.especialista ?? "?"} con ${p.herramienta ?? "?"}: ${limpiarTexto(p.consulta, 120) ?? ""}`;
    case "propuesta.creada":
      return `Propuesta para ${central(p.central)}: ${p.rol ?? "?"} con ${p.unidad ?? "sin unidad"}${p.destino?.nombre ? ` en ${p.destino.nombre}` : ""}. Espera aprobación.`;
    case "decision.tomada":
      return `${central(p.central)} ${p.resultado === "cambiada" ? `cambió la propuesta: ${limpiarTexto(p.cambio, 140)}` : "confirmó la propuesta"}.`;
    case "aviso.enviado":
      return `Aviso a ${central(p.destino)}${p.no_confirmado ? " (no confirmado)" : ""}: ${limpiarTexto(p.texto, 140) ?? ""}`;
    case "limite.cruzado":
      return `Cruzó de ${comuna(p.desde)} a ${comuna(p.hacia)}.`;
    case "central.sumada":
      return `Se sumó ${central(p.central)}${p.no_confirmado ? " (no confirmado)" : ""}: ${limpiarTexto(p.motivo, 140) ?? ""}`;
    case "tramo.sin_cobertura":
      return `Tramo sin cobertura en ${comuna(p.comuna)} (${p.ruta ?? "?"}).`;
    case "prediccion.actualizada":
      return `Predicción actualizada: ${Array.isArray(p.rutas) ? p.rutas.length : 0} rutas probables.`;
    case "zona.actualizada":
      return "Zona de búsqueda actualizada.";
    case "plan_tactico.propuesto":
      return `Plan táctico versión ${p.version ?? "?"}: ${Array.isArray(p.puntos) ? p.puntos.length : 0} puntos de intercepción.`;
    case "mensaje.emitido":
      return `Mensaje para ${p.audiencia === "general" ? "todas las centrales" : central(p.audiencia)}: ${limpiarTexto(p.texto, 160) ?? ""}`;
    case "serie.detectada":
      return `Posible serie con ${Array.isArray(p.incidentes) ? p.incidentes.length : 0} incidentes.`;
    case "conflicto.recurso":
      return `Conflicto por la unidad ${p.unidad ?? "?"}: ${limpiarTexto(p.texto, 140) ?? ""}`;
    case "especialista.lanzado":
      return `Especialista ${p.rol ?? "?"} lanzado: ${limpiarTexto(p.pregunta, 140) ?? ""}`;
    case "hallazgo.agregado":
      return `Hallazgo de ${p.especialista ?? "?"}: ${limpiarTexto(p.texto, 160) ?? ""}`;
    case "aprobacion.vencida":
      return `Venció la aprobación en ${central(p.central)}.`;
    case "vigia.alerta":
      return `Alerta del vigía de ${comuna(p.comuna)}: ${limpiarTexto(p.texto, 140) ?? ""}`;
    case "vigia.estado":
      return `Estado del vigía de ${comuna(p.comuna)}.`;
    case "unidad.actualizada":
      return `Unidad ${p.id ?? "?"} de ${central(p.central)}: ${p.estado ?? "?"}.`;
    case "incidente.cerrado":
      return `Incidente cerrado${p.corroborado ? " (corroborado)" : ""}: ${limpiarTexto(p.motivo, 140) ?? ""}`;
    default:
      return e.tipo;
  }
}

/** Mismo filtro que la vista de hack-agents: cada central ve sus propuestas y sus mensajes. */
export function eventoVisible(e: Evento, audiencia: CentralId): boolean {
  if (audiencia === "general") return true;
  const p = (e.payload ?? {}) as P;
  if (e.tipo === "propuesta.creada") return p.central === audiencia;
  if (e.tipo === "mensaje.emitido") return p.audiencia === audiencia;
  return true;
}

// ─── Expediente ──────────────────────────────────────────────────────────────

function resumenPropuesta(p: Propuesta, nombres: NombresComunas, puedeConfirmar: boolean, ahora?: string) {
  const vence = p.vence_en ? Date.parse(p.vence_en) : null;
  const cuenta =
    p.autonomia === "veto" && vence !== null && ahora ? Math.max(0, Math.round((vence - Date.parse(ahora)) / 1000)) : null;
  return {
    id: p.id,
    incidente_id: p.incidente_id,
    central: p.central,
    central_nombre: nombreCentral(p.central, nombres),
    unidad: p.unidad,
    rol: p.rol,
    accion: p.accion,
    destino: p.destino,
    eta_s: p.eta,
    margen_s: p.margen,
    motivo: limpiarTexto(p.motivo, 400),
    evidencia: p.evidencia,
    estado: p.estado,
    autonomia: p.autonomia,
    version_plan: p.version_plan,
    creada_en: p.creada_en,
    vence_en: p.vence_en,
    /** Segundos de ventana de veto que le quedan (D32). Null si no es una ventana de veto. */
    cuenta_regresiva_s: cuenta,
    puede_confirmar: puedeConfirmar,
    demo: p.demo,
  };
}

export interface OpcionesVista {
  /** Hora pedida para rebobinar (ISO). */
  hasta?: string;
  /** Máximo de eventos de la bitácora que se devuelven (los últimos). */
  maxEventos: number;
  /** Hora de referencia para la cuenta regresiva de la ventana de veto. Por defecto, ahora. */
  ahora?: string;
}

/** Expediente para el modelo: incidente, procedencia, propuestas y bitácora. */
export function resumirVista(
  vista: VistaIncidente,
  eventos: readonly Evento[],
  nombres: NombresComunas,
  opciones: OpcionesVista,
) {
  const inc = vista.incidente;
  if (!inc) throw new DatoNoEncontrado("Ese incidente no existe o todavía no se abrió.");
  const audiencia = vista.audiencia;

  const senales = new Map(vista.senales.map((s) => [s.id, s]));
  const hallazgos = new Map(vista.hallazgos.map((h) => [h.id, h]));
  const procedencia: Record<string, { id: string; tipo: "senal" | "hallazgo" | "otro"; fuente: string | null }[]> = {};
  for (const [campo, ids] of Object.entries(inc.procedencia)) {
    procedencia[campo] = (ids ?? []).map((id) => {
      const s = senales.get(id);
      if (s) return { id, tipo: "senal" as const, fuente: s.fuente };
      const h = hallazgos.get(id);
      if (h) return { id, tipo: "hallazgo" as const, fuente: `especialista ${h.especialista}` };
      return { id, tipo: "otro" as const, fuente: null };
    });
  }

  const visibles = eventos
    .filter((e) => eventoVisible(e, audiencia))
    .filter((e) => !opciones.hasta || antesDe(e.t, opciones.hasta))
    .sort((a, b) => a.seq - b.seq);
  const bitacora = visibles.slice(-opciones.maxEventos).map((e) => ({
    seq: e.seq,
    t: e.t,
    tipo: e.tipo,
    actor: e.actor.tipo === "humano" ? `operador (${e.actor.central ?? "?"})` : e.actor.rol,
    autonomia: e.actor.autonomia,
    texto: textoEvento(e, nombres),
  }));

  const puede = new Set(vista.puede_confirmar);
  const propias = vista.senales.filter((s) => inc.senales.includes(s.id));
  const simulables = [{ demo: inc.demo }, ...propias, ...vista.propuestas, ...vista.hallazgos];

  return {
    audiencia: { id: audiencia, nombre: nombreCentral(audiencia, nombres) },
    periodo: opciones.hasta
      ? {
          texto: `expediente rebobinado a ${opciones.hasta}`,
          hasta: opciones.hasta,
          estado_del_servidor_en: vista.t,
          rebobinado_en_servidor: vista.t == null || antesDe(vista.t, opciones.hasta),
        }
      : { texto: `expediente al ${vista.t ?? inc.actualizado_en}`, hasta: vista.t ?? inc.actualizado_en },
    incidente: {
      id: inc.id,
      estado: inc.estado,
      version: inc.version,
      tipo: inc.tipo,
      gravedad: inc.gravedad,
      prioridad: inc.prioridad,
      arma: inc.arma,
      vehiculo: sinPatente(inc.vehiculo),
      huida: inc.huida ? { ...inc.huida, punto: limpiarTexto(inc.huida.punto) } : null,
      comuna_actual: nombreComuna(inc.comuna_actual, nombres),
      comuna_codigo: inc.comuna_actual,
      origen: inc.origen,
      fuentes_independientes: inc.fuentes_independientes,
      abierto_en: inc.abierto_en,
      actualizado_en: inc.actualizado_en,
      cerrado_en: inc.cerrado_en,
      demo: inc.demo,
    },
    procedencia,
    senales: propias.map((s) => ({
      id: s.id,
      puerta: s.puerta,
      fuente: s.fuente,
      fuente_raiz: s.fuente_raiz,
      url: s.url,
      extracto: limpiarTexto(s.extracto),
      comuna: nombreComuna(s.comuna, nombres),
      ocurrio_en: s.ocurrio_en,
      recibida_en: s.recibida_en,
      confianza: s.confianza,
      demo: s.demo,
    })),
    centrales_sumadas: inc.centrales.map((c) => ({
      id: c.central,
      nombre: nombreCentral(c.central, nombres),
      motivo: limpiarTexto(c.motivo),
      sumada_en: c.sumada_en,
      no_confirmado: c.no_confirmado,
      unidades: c.unidades,
    })),
    propuestas: vista.propuestas.map((p) => resumenPropuesta(p, nombres, puede.has(p.id), opciones.ahora)),
    puede_confirmar: vista.puede_confirmar,
    decisiones: vista.decisiones.map((d) => ({ ...d, cambio: limpiarTexto(d.cambio) })),
    mensajes: vista.mensajes.map((m) => ({ ...m, texto: limpiarTexto(m.texto, 600) })),
    avisos: vista.avisos.map((a) => ({ ...a, destino_nombre: nombreCentral(a.destino, nombres), texto: limpiarTexto(a.texto) })),
    hallazgos: vista.hallazgos.map((h) => ({
      id: h.id,
      especialista: h.especialista,
      tipo: h.tipo,
      texto: limpiarTexto(h.texto, 400),
      evidencia: h.evidencia,
      confianza: h.confianza,
      creado_en: h.creado_en,
      demo: h.demo,
    })),
    especialistas: vista.especialistas,
    plan: vista.plan
      ? {
          version: vista.plan.version,
          puntos: vista.plan.puntos.length,
          propuestas: vista.plan.propuestas,
          fuente_tiempos: vista.plan.fuente_tiempos,
          calculado_en: vista.plan.calculado_en,
        }
      : null,
    sin_cobertura: vista.sin_cobertura.map((t) => ({ ...t, comuna: nombreComuna(t.comuna, nombres) })),
    bitacora: {
      total: visibles.length,
      mostrados: bitacora.length,
      eventos: bitacora,
    },
    demo: declararDemo(simulables),
  };
}

// ─── Bandeja y decisión ──────────────────────────────────────────────────────

/** Propuestas pendientes de una central, la que vence primero arriba. */
export function resumirBandeja(central: CentralResuelta, propuestas: readonly Propuesta[], nombres: NombresComunas, ahora?: string) {
  const pendientes = propuestas
    .filter((p) => p.estado === "pendiente")
    .sort((a, b) => Date.parse(a.vence_en ?? "9999") - Date.parse(b.vence_en ?? "9999"));
  return {
    central,
    total: pendientes.length,
    pendientes: pendientes.map((p) => resumenPropuesta(p, nombres, central.id !== "general", ahora)),
    demo: declararDemo(pendientes),
  };
}

export type ResultadoEntrada = "aprobar" | "cambiar" | "frenar";

export interface ArgsDecidir {
  confirmado_por_operador: boolean;
  resultado: ResultadoEntrada;
  cambio?: string;
  operador?: string;
  /** Unidad nueva (opcional): la unidad que el operador elige al cambiar. */
  cambio_unidad?: string;
  /** Punto nuevo (opcional): el punto que el operador elige al cambiar. */
  cambio_punto?: string;
}

/** Operador por defecto cuando el chat no trae la cuenta del operador. */
export const OPERADOR_CHAT = "chat-mcp";

/** Sin la confirmación explícita del operador no se decide nada. */
export function exigirConfirmacion(args: Pick<ArgsDecidir, "confirmado_por_operador">): void {
  if (args.confirmado_por_operador !== true) {
    throw new FaltaConfirmacion(
      "No se decidió nada: falta la confirmación explícita del operador. Muéstrale la propuesta y " +
        "vuelve a llamar con confirmado_por_operador = true solo si la aprueba o la cambia en este chat.",
    );
  }
}

/** La vista general ve todo pero no confirma nada. */
export function exigirCentralQueDecide(central: CentralResuelta): void {
  if (central.id === "general") {
    throw new DatoNoEncontrado(
      "La vista general ve todo pero no confirma nada. La decide la central dueña de la unidad (ver bandeja_central).",
    );
  }
}

/**
 * Revisa una decisión antes de mandarla. Exige la confirmación explícita del operador, que la
 * central no sea la vista general y que la propuesta esté pendiente en SU bandeja.
 */
export function validarDecision(
  args: ArgsDecidir,
  central: CentralResuelta,
  propuestaId: string,
  bandeja: readonly Propuesta[],
): { propuesta: Propuesta; datos: DatosDecision } {
  exigirConfirmacion(args);
  exigirCentralQueDecide(central);
  const cambio = args.cambio?.trim();
  // Cambiar sin texto ni opción elegida es pedir las opciones: no exige "cambio".
  const pideOpciones = args.resultado === "cambiar" && !cambio && !args.cambio_unidad && !args.cambio_punto;
  const propuesta = bandeja.find((p) => p.id === propuestaId.trim());
  if (!propuesta) {
    const ids = bandeja.filter((p) => p.estado === "pendiente").map((p) => p.id);
    throw new DatoNoEncontrado(
      `La propuesta "${propuestaId}" no está pendiente en la bandeja de ${central.nombre}. ` +
        (ids.length ? `Pendientes: ${ids.join(", ")}.` : "No tiene propuestas pendientes.") +
        " Solo la central dueña de la unidad puede decidirla.",
    );
  }
  if (propuesta.central !== central.id) {
    throw new DatoNoEncontrado(`La propuesta "${propuesta.id}" es de ${propuesta.central}, no de ${central.id}.`);
  }
  if (propuesta.estado !== "pendiente") {
    throw new DatoNoEncontrado(`La propuesta "${propuesta.id}" ya no está pendiente (estado: ${propuesta.estado}).`);
  }
  return {
    propuesta,
    datos: {
      resultado: args.resultado === "cambiar" ? "cambiada" : args.resultado === "frenar" ? "frenada" : "confirmada",
      operador: args.operador?.trim() || OPERADOR_CHAT,
      cambio: args.resultado === "cambiar" && !pideOpciones ? cambio || null : null,
    },
  };
}

/**
 * Las opciones de cambio de una propuesta, para el modelo y el panel: qué había, qué unidades y
 * puntos hay y cada combinación con su ETA y margen. El punto lleva su nombre para que el
 * operador no vea solo un id.
 */
export function resumirAlternativas(alt: AlternativasPropuesta) {
  const nombrePunto = new Map(alt.puntos.map((p) => [p.id, p.nombre]));
  return {
    original: alt.original,
    unidades: alt.unidades,
    puntos: alt.puntos,
    opciones: alt.opciones.map((o) => ({ ...o, punto_nombre: nombrePunto.get(o.punto) ?? o.punto })),
    plan_calculado_en: alt.plan_calculado_en,
    transcurrido_s: alt.transcurrido_s,
    fuente: alt.fuente,
    limites: alt.limites,
    avisos: alt.avisos,
  };
}

// ─── Replay ──────────────────────────────────────────────────────────────────

export function resumirReplay(estado: EstadoReplay) {
  return {
    replay: estado,
    demo: {
      demo: true,
      demos: estado.total_pasos,
      total: estado.total_pasos,
      texto:
        "Todo lo que genera el replay es SIMULADO: señales, llamadas, unidades y GPS. Entra por las " +
        "mismas puertas que en vivo, pero no son hechos reales.",
    },
  };
}
