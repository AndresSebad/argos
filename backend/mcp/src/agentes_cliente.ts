// Cliente HTTP de argos-agents (el orquestador de Argos) por service binding AGENTS.
//
// argos-agents no tiene URL pública: este MCP lo llama por el binding con rutas /api/...
// Los tipos de abajo son una copia mínima de backend/agents/src/contrato.ts. No se importan
// de allá para que cada Worker compile solo. Si el contrato cambia, actualizar aquí.

import { DatoNoEncontrado } from "./datos";

// ─── Tipos (subconjunto de backend/agents/src/contrato.ts) ───────────────────

export type CodigoComuna = string;
export type CentralId = string;
export type Coordenada = number[];
export type Polilinea = Coordenada[];

export interface Vehiculo {
  marca_modelo: string | null;
  color: string | null;
  patente: string | null;
  descripcion: string | null;
}

export interface Huida {
  direccion: string;
  punto: string | null;
  lat: number | null;
  lon: number | null;
  hora: string | null;
}

export interface Actor {
  tipo: "agente" | "humano";
  rol: string;
  central: CentralId | null;
  autonomia: string;
}

export interface Senal {
  id: string;
  puerta: "llamada" | "monitoreo";
  fuente: string;
  url: string | null;
  extracto: string;
  comuna: CodigoComuna | null;
  comunas_posibles: CodigoComuna[];
  lat: number | null;
  lon: number | null;
  ocurrio_en: string | null;
  recibida_en: string;
  confianza: number;
  fuente_raiz: string;
  demo: boolean;
}

export interface CentralSumada {
  central: CentralId;
  motivo: string;
  sumada_en: string;
  no_confirmado: boolean;
  unidades: string[];
}

export interface Incidente {
  id: string;
  version: number;
  estado: "abierto" | "cerrado";
  tipo: string | null;
  gravedad: number | null;
  prioridad: string | null;
  arma: boolean | null;
  vehiculo: Vehiculo | null;
  huida: Huida | null;
  comuna_actual: CodigoComuna | null;
  ruta_probable: Polilinea | null;
  senales: string[];
  procedencia: Partial<Record<string, string[]>>;
  centrales: CentralSumada[];
  origen: "llamada" | "monitoreo";
  fuentes_independientes: number;
  abierto_en: string;
  actualizado_en: string;
  cerrado_en: string | null;
  playbook_id: string | null;
  demo: boolean;
}

/** Datos para cerrar un incidente (DatosCierre de argos-agents). */
export interface DatosCierre {
  central: CentralId;
  operador: string;
  motivo: string;
  /** Solo lo corroborado pasa a hechos_cerrados y al plan de despliegue. */
  corroborado: boolean;
}

export interface ResumenIncidente {
  id: string;
  version: number;
  estado: "abierto" | "cerrado";
  tipo: string | null;
  gravedad: number | null;
  prioridad: string | null;
  arma: boolean | null;
  vehiculo: Vehiculo | null;
  comuna_actual: CodigoComuna | null;
  lat: number | null;
  lon: number | null;
  ruta_probable: Polilinea | null;
  ultima_senal_en: string;
  centrales: CentralId[];
  unidades_pedidas: string[];
  origen: "llamada" | "monitoreo";
  fuentes_independientes: number;
  demo: boolean;
}

export interface Unidad {
  id: string;
  fuerza: string;
  central: CentralId;
  comuna: CodigoComuna | null;
  lat: number;
  lon: number;
  estado: string;
  actualizada_en: string;
  demo: boolean;
  /** true: móvil del mundo vivo, el único que se puede despachar (las del replay no lo traen). */
  mundo_vivo?: boolean;
  /** Misión en curso (yendo o atendiendo). Solo los móviles del mundo vivo. */
  mision?: MisionUnidad | null;
  /** Circuito de su ronda por calles. Solo los móviles del mundo vivo. */
  ronda?: Polilinea;
}

/** A dónde va una unidad del mundo vivo y por dónde (MisionUnidad de argos-agents). */
export interface MisionUnidad {
  /** Incidente del orquestador o ID de la llamada, según quién la despachó. */
  incidente_id: string | null;
  fase: "ida" | "atencion";
  destino: { lat: number; lon: number };
  /** Lo que le falta de la ida por calles, desde su posición. Vacía al llegar. */
  ruta: Polilinea;
  llega_en: string;
}

/** Lo que este MCP lee del tablero (GET /api/tablero): qué llamadas abrieron cada incidente. */
export interface TableroLlamadas {
  incidentes: { id: string; llamadas: string[] }[];
}

export interface AlertaVigia {
  id: string;
  comuna: CodigoComuna;
  regla: string;
  sector: string | null;
  tipo: string | null;
  senales: string[];
  texto: string;
  emitida_en: string;
  demo: boolean;
}

export interface EstadoVigia {
  comuna: CodigoComuna;
  senales_ultima_hora: number;
  alertas_activas: AlertaVigia[];
  actualizado_en: string;
}

export interface Serie {
  id: string;
  incidentes: string[];
  comunas: CodigoComuna[];
  criterio: { modus_operandi: string | null; vehiculo: string | null };
  probabilidad: number;
  demo: boolean;
}

export interface EstadoCiudad {
  incidentes_activos: ResumenIncidente[];
  unidades: Unidad[];
  vigias: EstadoVigia[];
  series: Serie[];
  actualizado_en: string;
}

export interface Propuesta {
  id: string;
  incidente_id: string;
  central: CentralId;
  unidad: string | null;
  rol: string;
  destino: { lat: number; lon: number; nombre: string | null };
  ruta: Polilinea;
  eta: number | null;
  margen: number | null;
  motivo: string;
  evidencia: string[];
  accion: string;
  autonomia: string;
  estado: "pendiente" | "confirmada" | "cambiada" | "vencida" | "bloqueada" | "frenada";
  version_plan: number;
  creada_en: string;
  vence_en: string | null;
  demo: boolean;
}

/** Alternativas de una propuesta (otra unidad u otro punto), con el margen recalculado. */
export interface AlternativasPropuesta {
  incidente_id: string;
  propuesta_id: string;
  central: CentralId;
  rol: string;
  calculado_en: string;
  plan_calculado_en: string | null;
  transcurrido_s: number;
  original: { unidad: string | null; punto: string };
  unidades: { id: string; estado: string; actual: boolean }[];
  puntos: { id: string; nombre: string; ruta: string | null; lat: number; lon: number; eta_auto_s: number | null; actual: boolean }[];
  opciones: { unidad: string; punto: string; eta_unidad_s: number; eta_auto_s: number | null; margen_s: number | null; eta_fuente: "matriz" | "linea_recta" }[];
  fuente: string;
  limites: string;
  avisos: string[];
}

export type ResultadoDecision = "confirmada" | "cambiada" | "frenada";

export interface Decision {
  propuesta_id: string;
  incidente_id: string;
  central: CentralId;
  operador: string;
  resultado: ResultadoDecision;
  cambio: string | null;
  hora: string;
  version_plan: number;
  decidido_por?: "sistema" | "operador";
  /** true al frenar o rechazar. */
  rechazada?: boolean;
  /** La versión cambiada que se ejecuta (solo al cambiar con una opción elegida). */
  cambio_a?: {
    unidad: string;
    punto: string;
    destino: { lat: number; lon: number; nombre: string };
    eta_unidad_s: number;
    eta_auto_s: number | null;
    margen_s: number | null;
    eta_fuente: "matriz" | "linea_recta";
    calculado_en: string;
  };
}

export interface DatosDecision {
  resultado: ResultadoDecision;
  /** ID de la cuenta del operador, no su nombre. */
  operador: string;
  cambio?: string | null;
  /** La opción elegida al cambiar (otra unidad u otro punto): es la que se ejecuta. */
  alternativa?: { unidad: string; punto: string };
}

export interface Hallazgo {
  id: string;
  incidente_id: string;
  especialista: string;
  tipo: string;
  texto: string;
  evidencia: string[];
  confianza: number;
  creado_en: string;
  demo: boolean;
}

export interface Mensaje {
  incidente_id: string;
  audiencia: string;
  texto: string;
  propuestas: string[];
  emitido_en: string;
}

export interface Aviso {
  incidente_id: string;
  destino: CentralId;
  texto: string;
  motivo: string;
  no_confirmado: boolean;
  enviado_en: string;
}

export interface TramoSinCobertura {
  incidente_id: string;
  ruta: string;
  comuna: CodigoComuna;
  central: CentralId;
}

export interface EspecialistaLanzado {
  id: string;
  rol: string;
  pregunta: string;
  plazo: string;
  estado: string;
  lanzado_en: string;
}

export interface PlanTactico {
  version: number;
  puntos: unknown[];
  propuestas: string[];
  cobertura_minima: string[];
  fuente_tiempos: string;
  calculado_en: string;
  demo: boolean;
}

export interface VistaIncidente {
  incidente: Incidente | null;
  senales: Senal[];
  plan: PlanTactico | null;
  propuestas: Propuesta[];
  decisiones: Decision[];
  hallazgos: Hallazgo[];
  mensajes: Mensaje[];
  avisos: Aviso[];
  sin_cobertura: TramoSinCobertura[];
  especialistas: EspecialistaLanzado[];
  ultimo_seq: number;
  t: string | null;
  audiencia: string;
  puede_confirmar: string[];
}

export interface Evento {
  id: string;
  seq: number;
  t: string;
  tipo: string;
  incidente_id: string | null;
  actor: Actor;
  payload: unknown;
}

/** Un evento del replay: hora "HH:MM:SS" del escenario, tipo y una frase corta. */
export interface EventoReplay {
  paso: number;
  hora: string;
  t: string;
  tipo: string;
  texto: string;
}

/** D22: el replay no tiene reloj ni velocidad. Avanza evento a evento. */
export interface EstadoReplay {
  escenario: string | null;
  estado: "detenido" | "en_curso" | "terminado";
  paso: number;
  total_pasos: number;
  /** Hora simulada del último evento inyectado. */
  t: string | null;
  ultimo: EventoReplay | null;
  siguiente: EventoReplay | null;
  iniciado_en: string | null;
}

/** Respuesta de POST /api/replay/avanzar. */
export interface AvanceReplay extends EstadoReplay {
  inyectados: EventoReplay[];
  notas: string[];
}

// ─── Errores ─────────────────────────────────────────────────────────────────

/** argos-agents no está conectado, no responde o todavía no expone la ruta. */
export class AgentesNoDisponible extends DatoNoEncontrado {}

/** Lo mínimo del service binding (Fetcher). Así se prueba con un fetch falso. */
export interface Enlace {
  fetch(request: Request): Promise<Response>;
}

const SIN_BINDING =
  "argos-agents no está conectado a este servidor MCP (falta el service binding AGENTS). " +
  "Sin él no hay sala de situación, incidentes ni bandejas. En local, levanta argos-agents " +
  "(cd backend/agents && bun run dev:local) y luego este MCP. Las demás tools siguen funcionando.";

// ─── Cliente ─────────────────────────────────────────────────────────────────

/** Un incidente resuelto porque llegó la unidad asignada (asignar_patrulla). */
export interface Llegada {
  incidente_id: string;
  llamada_id: string | null;
  unidad_id: string;
  llego_en: string;
}

export class ClienteAgentes {
  constructor(private readonly enlace: Enlace | undefined) {}

  get conectado(): boolean {
    return this.enlace != null;
  }

  /** GET /api/ciudad → EstadoCiudad. */
  estadoCiudad(): Promise<EstadoCiudad> {
    return this.pedir("GET", "/api/ciudad");
  }

  /** GET /api/tablero → incidentes abiertos con las llamadas que los abrieron (y más, que acá no se lee). */
  tablero(): Promise<TableroLlamadas> {
    return this.pedir("GET", "/api/tablero");
  }

  /** GET /api/incidentes → índice de incidentes abiertos. */
  incidentes(): Promise<ResumenIncidente[]> {
    return this.pedir("GET", "/api/incidentes");
  }

  /** GET /api/incidentes/:id?central=X[&t=ISO] → VistaIncidente (con t: el expediente a esa hora). */
  verIncidente(id: string, central: CentralId, t?: string): Promise<VistaIncidente> {
    const q = new URLSearchParams({ central });
    if (t) q.set("t", t);
    return this.pedir("GET", `/api/incidentes/${encodeURIComponent(id)}?${q}`);
  }

  /** GET /api/incidentes/:id/eventos?desde=N&central=X → eventos con seq > N. */
  eventos(id: string, desde: number, central: CentralId): Promise<Evento[]> {
    const q = new URLSearchParams({ desde: String(desde), central });
    return this.pedir("GET", `/api/incidentes/${encodeURIComponent(id)}/eventos?${q}`);
  }

  /**
   * POST /api/incidentes/:id/cerrar → Incidente. Lo decide una persona: el cuerpo lleva
   * confirmado_por_operador: true y argos-agents lo vuelve a exigir.
   */
  cerrarIncidente(id: string, datos: DatosCierre): Promise<Incidente> {
    return this.pedir("POST", `/api/incidentes/${encodeURIComponent(id)}/cerrar`, { ...datos, confirmado_por_operador: true });
  }

  /** GET /api/centrales/:id/bandeja → propuestas pendientes de esa central. */
  bandeja(central: CentralId): Promise<Propuesta[]> {
    return this.pedir("GET", `/api/centrales/${encodeURIComponent(central)}/bandeja`);
  }

  /** GET /api/incidentes/:id/alternativas?central=X&propuesta=P → AlternativasPropuesta. */
  alternativas(incidente: string, central: CentralId, propuestaId: string): Promise<AlternativasPropuesta> {
    const q = new URLSearchParams({ central, propuesta: propuestaId });
    return this.pedir("GET", `/api/incidentes/${encodeURIComponent(incidente)}/alternativas?${q}`);
  }

  /** POST /api/centrales/:id/propuestas/:pid/decision → Decision. */
  decidir(central: CentralId, propuestaId: string, datos: DatosDecision): Promise<Decision> {
    return this.pedir(
      "POST",
      `/api/centrales/${encodeURIComponent(central)}/propuestas/${encodeURIComponent(propuestaId)}/decision`,
      datos,
    );
  }

  /** GET /api/centrales/:id/llegadas → incidentes resueltos al llegar una unidad de la central. */
  llegadas(central: CentralId): Promise<Llegada[]> {
    return this.pedir("GET", `/api/centrales/${encodeURIComponent(central)}/llegadas`);
  }

  /** GET /api/centrales/:id/unidades → Unidad[] (GPS a la hora actual). */
  unidadesDe(central: CentralId): Promise<Unidad[]> {
    return this.pedir("GET", `/api/centrales/${encodeURIComponent(central)}/unidades`);
  }

  /** POST /api/centrales/:id/moviles/:uid/despacho → Unidad (mundo vivo). */
  despacharMovil(
    central: CentralId,
    unidad: string,
    datos: {
      lat: number;
      lon: number;
      operador: string;
      incidente_id?: string | null;
      /** true: al llegar, la llamada queda resuelta y la patrulla sigue su ronda. */
      resuelve?: boolean;
      /** La llamada que se resuelve al llegar. */
      llamada_id?: string | null;
    },
  ): Promise<Unidad> {
    return this.pedir(
      "POST",
      `/api/centrales/${encodeURIComponent(central)}/moviles/${encodeURIComponent(unidad)}/despacho`,
      datos,
    );
  }

  /** POST /api/centrales/:id/moviles/:uid/liberar → Unidad: vuelve a su ronda. */
  liberarMovil(central: CentralId, unidad: string, operador: string): Promise<Unidad> {
    return this.pedir(
      "POST",
      `/api/centrales/${encodeURIComponent(central)}/moviles/${encodeURIComponent(unidad)}/liberar`,
      { operador },
    );
  }

  /** POST /api/replay/iniciar → EstadoReplay. Deja el caso en su hora de inicio. */
  iniciarReplay(escenario: string): Promise<EstadoReplay> {
    return this.pedir("POST", "/api/replay/iniciar", { escenario });
  }

  /** POST /api/replay/avanzar → AvanceReplay. Sin hora: el siguiente evento. */
  avanzarReplay(hasta?: string): Promise<AvanceReplay> {
    return this.pedir("POST", "/api/replay/avanzar", hasta ? { hasta } : {});
  }

  private async pedir<T>(metodo: "GET" | "POST", ruta: string, cuerpo?: unknown): Promise<T> {
    if (!this.enlace) throw new AgentesNoDisponible(SIN_BINDING);
    // El host de la URL no importa con un service binding: solo cuentan la ruta y el método.
    const request = new Request(`https://argos-agents${ruta}`, {
      method: metodo,
      headers: cuerpo === undefined ? undefined : { "content-type": "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    let res: Response;
    try {
      res = await this.enlace.fetch(request);
    } catch (error) {
      console.error(error);
      throw new AgentesNoDisponible(
        "No pude conectar con argos-agents. Puede estar detenido o desplegándose. Intenta de nuevo en un momento.",
      );
    }
    const texto = await res.text();
    let json: unknown;
    try {
      json = texto ? JSON.parse(texto) : undefined;
    } catch {
      json = undefined;
    }
    if (!res.ok) throw errorDeRespuesta(res.status, metodo, ruta.split("?")[0], json, texto);
    if (json === undefined) {
      throw new AgentesNoDisponible(`argos-agents respondió sin JSON en ${metodo} ${ruta.split("?")[0]}.`);
    }
    return deHackAgents(json) as T;
  }
}

/**
 * argos-agents marca lo de la demo con `simulada` (su contrato interno). En el MCP ese campo se
 * llama `demo`: se traduce una vez, al recibir.
 */
function deHackAgents(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(deHackAgents);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k === "simulada" ? "demo" : k] = deHackAgents(x);
    return out;
  }
  return v;
}

/** Traduce un error HTTP de argos-agents a un mensaje útil para el modelo. */
export function errorDeRespuesta(
  estado: number,
  metodo: string,
  ruta: string,
  json: unknown,
  texto: string,
): DatoNoEncontrado {
  const detalle =
    json && typeof json === "object" && "error" in json && typeof json.error === "string"
      ? json.error
      : texto.slice(0, 200) || `HTTP ${estado}`;
  if (estado === 404 && detalle === "Ruta no encontrada") {
    return new AgentesNoDisponible(`argos-agents todavía no expone ${metodo} ${ruta}.`);
  }
  if (estado === 501) {
    return new AgentesNoDisponible(`argos-agents todavía no implementa esta parte (${detalle}).`);
  }
  if (estado === 503) {
    return new AgentesNoDisponible(
      `argos-agents no responde (${detalle}). Puede estar detenido o desplegándose. En local: ` +
        "cd backend/agents && bun run dev:local. Las demás tools siguen funcionando.",
    );
  }
  if (estado === 400 || estado === 404 || estado === 409) {
    return new DatoNoEncontrado(`argos-agents: ${detalle}`);
  }
  return new AgentesNoDisponible(`argos-agents respondió con error ${estado}: ${detalle}`);
}
