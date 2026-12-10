// Contrato que la web lee de argos-agents por /api/argos/* (worker.ts). Copia de los tipos de
// backend/agents/src/contrato.ts (Tablero, VistaCaso, Propuesta, EstadoCiudad): la web no importa
// del backend. Coordenadas como [lon, lat], igual que el contrato.
//
// Nunca llegan aquí la verdad del criminal (ruta sorteada, posición real, semilla) ni patentes:
// argos-agents no las publica y worker.ts borra esas claves por si acaso.

export type Coordenada = [lon: number, lat: number];
export type Polilinea = Coordenada[];

export type CentralId = string;
export type CodigoComuna = string;
export type TipoFuerza = "seguridad_municipal" | "carabineros" | "pdi";
export type Prioridad = "baja" | "media" | "alta" | "critica" | "maxima" | "serie";
/** Escala de argos-agents (1 a 5). La web la pasa a 4 niveles con `nivelDe`. */
export type GravedadOrquestador = 1 | 2 | 3 | 4 | 5;
export type RolUnidad = "seguir" | "observar" | "interceptar" | "cubrir";
export type EstadoUnidad = "disponible" | "asignada" | "en_ruta" | "ocupada" | "fuera_de_servicio";
export type EstadoPropuesta = "pendiente" | "confirmada" | "cambiada" | "rechazada" | "vencida" | "bloqueada" | "frenada";
/**
 * Lo que manda el operador. Frenar (ventana de veto, D32) y rechazar (aprobación) son el mismo
 * rechazo explícito: argos-agents lo guarda con `rechazada: true` y la vista del caso lo muestra
 * como "rechazada".
 */
export type ResultadoDecision = "confirmada" | "cambiada" | "frenada" | "rechazada";
export type Puerta = "llamada" | "monitoreo";
export type Resultado = "atrapado" | "escapado" | null;

/** Niveles de gravedad de las tarjetas de Argos (paleta de Ignacio). */
export type Nivel = "critica" | "alta" | "media" | "baja";

/** Un móvil del mundo vivo, sin la verdad del criminal (igual que /api/mundo/estado). */
export interface MovilPublico {
  id: string;
  central: CentralId;
  fuerza: TipoFuerza;
  comuna: CodigoComuna | null;
  lat: number;
  lon: number;
  fase: string;
  estado: EstadoUnidad;
  en_escena: boolean;
  simulada: boolean;
}

/**
 * La ruta favorita cambió (A3). `reanclada`: el motor recalculó las rutas desde otro punto, los ids
 * no se comparan y `a.antes` es null. `senal`: la que movió la predicción (null si no se sabe).
 */
export interface GiroRuta {
  hora: string;
  de: { id: string; probabilidad: number; polilinea: Polilinea };
  a: { id: string; probabilidad: number; antes: number | null };
  reanclada: boolean;
  senal: { id: string; puerta: Puerta; fuente: string; hora: string; lat: number | null; lon: number | null } | null;
}

export interface RutaResumen {
  id: string;
  probabilidad: number;
  duracion_s: number | null;
  polilinea: Polilinea;
}

export interface IncidenteTablero {
  id: string;
  tipo: string | null;
  prioridad: Prioridad | null;
  gravedad: GravedadOrquestador | null;
  arma: boolean | null;
  comuna_actual: CodigoComuna | null;
  /** Último punto de las señales (no la verdad). */
  lat: number | null;
  lon: number | null;
  abierto_en: string | null;
  ultima_senal_en: string;
  centrales: CentralId[];
  /** Ids de las llamadas que abrieron o sumaron señales al incidente. */
  llamadas: string[];
  ruta_principal: RutaResumen | null;
  rutas: number;
  pendientes: { id: string; central: CentralId; unidad: string | null; rol: RolUnidad; vence_en: string | null }[];
  resultado: Resultado;
  en_escena: string[];
  simulada: boolean;
}

/** GET /api/tablero de argos-agents. */
export interface Tablero {
  generado_en: string;
  fuente: string;
  limites: string;
  simulado: true;
  moviles: MovilPublico[];
  incidentes: IncidenteTablero[];
  /** Cámaras fijas de televigilancia del sector. Puede faltar con un hack-agents anterior. */
  camaras?: CamaraTablero[];
}

export interface CamaraTablero {
  id: string;
  nombre: string;
  comuna: CodigoComuna | null;
  lat: number;
  lon: number;
}

export interface PropuestaCaso {
  id: string;
  central: CentralId;
  unidad: string | null;
  rol: RolUnidad;
  destino: { lat: number; lon: number; nombre: string | null };
  eta_s: number | null;
  margen_s: number | null;
  estado: EstadoPropuesta;
  vence_en: string | null;
  motivo: string;
  puede_confirmar: boolean;
  /** Qué hace: "aviso.enviar" es un aviso del playbook a otra central, sin unidad. Puede faltar con un argos-agents anterior. */
  accion?: string;
  /** Nivel de autonomía (D32): "veto" = la ventana de veto; "aprobacion" = espera al operador. */
  autonomia?: string;
  /** Segundos de ventana de veto que le quedan (D32). Null si no es una ventana de veto. */
  cuenta_regresiva_s?: number | null;
}

export interface UnidadCaso {
  id: string;
  central: CentralId;
  fuerza: TipoFuerza;
  comuna: CodigoComuna | null;
  lat: number;
  lon: number;
  estado: EstadoUnidad;
  en_plan: boolean;
  /** Despachada a este caso (va, atiende o espera en la escena). Puede faltar con un hack-agents anterior. */
  asignada?: boolean;
  /** km/h en la calle ahora. Solo con unidades vivas del mundo. */
  velocidad_kmh?: number;
  /** Lo que le falta de la ida a este caso, por calles. Solo yendo. */
  ruta_mision?: Polilinea;
  /** true: es la unidad de contacto, va detrás del auto. */
  siguiendo?: boolean;
  actualizada_en: string;
  simulada: boolean;
}

/**
 * Hechos recientes cerca del caso (tabla `hechos`: prensa y redes, sin verificar), agrupados por
 * coordenada a 3 decimales. Contexto del lugar, no señales del incidente (#26).
 */
export interface CapaPuntosCalientes {
  fuente: string;
  /** Fechas ISO de la ventana y su texto: "hechos recientes, 06/11 a 06/12/2026". */
  periodo: { desde: string; hasta: string; texto: string };
  radio_m: number;
  total: number;
  /** Los parecidos al tipo del incidente: cuentan para el término historial del motor. */
  parecidos: number;
  puntos: { lat: number; lon: number; n: number; tipos: string[]; ultima: string }[];
  limites: string;
  simulado: false;
}

/** El plan del turno que dio los sectores (#30) y el daño esperado del sector del caso (#26). */
export interface ContextoPlanCaso {
  plan_id: string;
  /** "Carabineros de Chile (Ley STOP), semanas 47 a 48/2026". */
  fuente: string;
  periodo: string;
  sector: {
    id: string;
    nombre: string;
    comuna: CodigoComuna;
    dano_esperado: number;
    casos: number;
    moviles_plan: number;
    distancia_m: number;
  } | null;
  nota: string;
  simulado: boolean;
}

/** GET /api/incidentes/:id/caso?central=X&t=ISO de argos-agents. */
export interface VistaCaso {
  incidente_id: string;
  version: number;
  audiencia: string;
  t: string | null;
  generado_en: string;
  incidente: {
    estado: "abierto" | "cerrado";
    tipo: string | null;
    prioridad: Prioridad | null;
    gravedad: GravedadOrquestador | null;
    arma: boolean | null;
    vehiculo: { color: string | null; marca_modelo: string | null; descripcion: string | null } | null;
    huida: { direccion: string; punto: string | null } | null;
    comuna_actual: CodigoComuna | null;
    /** Comuna donde empezó el caso. Falta con un argos-agents anterior. */
    comuna_origen?: CodigoComuna | null;
    abierto_en: string;
    origen: Puerta;
    fuentes_independientes: number;
    centrales: { central: CentralId; motivo: string; no_confirmado: boolean; unidades: string[] }[];
  };
  senales: {
    id: string;
    puerta: Puerta;
    fuente: string;
    hora: string;
    lat: number | null;
    lon: number | null;
    texto: string;
    /** Por qué se unió al incidente. Puede faltar con un argos-agents anterior o en la señal que lo abrió. */
    union?: { texto: string; decidio: "regla" | "jev"; justificacion?: NarrativaIA };
  }[];
  /** Puntos de las señales en orden de hora: lo visto, no la verdad. */
  recorrido: Polilinea;
  ultimo_avistamiento: { lat: number; lon: number; hora: string; senal_id: string } | null;
  rutas: RutaResumen[];
  /** Último cambio de la ruta favorita y la señal que lo causó (A3). Falta con un argos-agents anterior. */
  giro_ruta?: GiroRuta | null;
  zona: { velocidad_kmh: number; isocronas: { minutos: number; anillo: Polilinea }[] } | null;
  puntos: {
    id: string;
    ruta: string;
    lat: number;
    lon: number;
    eta_auto_s: number;
    unidad: string | null;
    eta_unidad_s: number | null;
    margen_s: number | null;
  }[];
  sin_cobertura: { ruta: string; comuna: CodigoComuna; central: CentralId; tramo: Polilinea }[];
  /** Vigentes (sin las vencidas). */
  propuestas: PropuestaCaso[];
  /** Vencidas sin decisión: aparte y sin botones. Puede faltar con un argos-agents anterior. */
  propuestas_vencidas?: PropuestaCaso[];
  decisiones: {
    propuesta_id: string;
    central: CentralId;
    resultado: ResultadoDecision;
    cambio: string | null;
    hora: string;
    /** La cuenta del operador: solo la ve su propia central; las otras reciben null. "sistema" si decidió el sistema. */
    operador: string | null;
    /** D32: "sistema" (ventana de veto vencida sin veto) u "operador". Puede faltar con un argos-agents anterior. */
    decidido_por?: "sistema" | "operador";
    /** La versión cambiada que se ejecutó (otra unidad u otro punto, con el margen recalculado). */
    cambio_a?: CambioEjecutado | null;
  }[];
  /** Avisos armados cuando la acción se ejecuta, para las otras centrales: preparados, no se envían. */
  avisos?: AvisoArmado[];
  unidades: UnidadCaso[];
  unidades_vivas: boolean;
  resultado: Resultado;
  /** Opcionales: un argos-agents anterior a #26 no los manda. */
  puntos_calientes?: CapaPuntosCalientes | null;
  contexto_plan?: ContextoPlanCaso | null;
  /**
   * Lo que piensa y decide Argos en el caso, la línea más nueva primero (20 o menos). Opcional: un
   * argos-agents anterior no lo manda. Sale de la bitácora del incidente, con la hora real.
   */
  pensamiento?: LineaPensamiento[];
  fuente_tiempos: string;
  fuente: string;
  limites: string;
  simulado: true;
}

/** Quién piensa o decide en una línea del caso (argos-agents: ActorPensamiento). */
export type ActorPensamiento = "senal" | "argos" | "union" | "especialista" | "rutas" | "plan" | "supervisor" | "central" | "operador" | "sistema";

/** Una línea de VistaCaso.pensamiento: un evento de la bitácora en una frase, sin ids ni cuentas. */
export interface LineaPensamiento {
  id: string;
  hora: string;
  actor: ActorPensamiento;
  /** Rol del especialista ("huida", "contradictor"...), solo con actor "especialista". */
  rol?: string;
  central: CentralId | null;
  texto: string;
  fuente: string;
}

/** Aviso que se arma al confirmar o cambiar una propuesta. Nunca se envía a nadie. */
export interface AvisoArmado {
  id: string;
  propuesta_id: string;
  origen: CentralId;
  destino: CentralId;
  texto: string;
  armado_en: string;
  entrega: "simulado_no_enviado";
  simulado: true;
}

/** GET /api/incidentes/:id/alternativas?central=&propuesta= de argos-agents (solo lectura). */
export interface AlternativasPropuesta {
  incidente_id: string;
  propuesta_id: string;
  central: CentralId;
  rol: RolUnidad;
  calculado_en: string;
  plan_calculado_en: string | null;
  transcurrido_s: number;
  original: { unidad: string | null; punto: string };
  unidades: { id: string; estado: EstadoUnidad; actual: boolean }[];
  puntos: { id: string; nombre: string; ruta: string | null; lat: number; lon: number; eta_auto_s: number | null; actual: boolean }[];
  opciones: { unidad: string; punto: string; eta_unidad_s: number; eta_auto_s: number | null; margen_s: number | null; eta_fuente: "matriz" | "linea_recta" }[];
  fuente: string;
  limites: string;
  avisos: string[];
  simulado: true;
}

/** Texto de un agente de IA (no decide nada). "red" = en vivo; "cache" = replay. */
export interface NarrativaIA {
  texto: string;
  origen: "red" | "cache" | "fallback";
  simulada: boolean;
}

/** Alerta de un vigía comunal (GET /api/ciudad). */
export interface AlertaVigia {
  id: string;
  comuna: CodigoComuna;
  regla: string;
  sector: string | null;
  tipo: string | null;
  senales: string[];
  texto: string;
  emitida_en: string;
  simulada: boolean;
  /** Segunda opinión del agente de IA (banda «señal» de D16). La alerta sale igual. */
  segunda_opinion?: NarrativaIA & { es_hecho: boolean };
}

/** Lo que la web usa de EstadoCiudad (GET /api/ciudad). */
export interface EstadoCiudad {
  vigias: { comuna: CodigoComuna; senales_ultima_hora: number; alertas_activas: AlertaVigia[]; actualizado_en: string }[];
  actualizado_en: string;
}

/** Cuerpo de POST /api/centrales/:c/propuestas/:p/decision (DatosDecision de argos-agents). */
export interface DatosDecision {
  resultado: ResultadoDecision;
  operador: string;
  cambio?: string | null;
  /** Al cambiar: la unidad y el punto elegidos entre las alternativas. Se ejecuta esa versión. */
  alternativa?: { unidad: string; punto: string };
}

/** La versión cambiada que se ejecutó (Decision.cambio_a de argos-agents). */
export interface CambioEjecutado {
  unidad: string;
  punto: string;
  destino: { lat: number; lon: number; nombre: string | null };
  eta_unidad_s: number;
  eta_auto_s: number | null;
  margen_s: number | null;
  eta_fuente: "matriz" | "linea_recta";
  calculado_en: string;
}

/** Lo que manda la web a /api/argos/.../decision: argos-web agrega el operador (la sesión de Argos). */
export type CuerpoDecision = Omit<DatosDecision, "operador">;

/** Un reporte ciudadano de SoSafe ya limpio (GET /api/argos/sosafe). No está verificado. */
export interface ReporteSosafe {
  id: string;
  tipo: string;
  gravedad: Nivel;
  lng: number;
  lat: number;
  reportado_en: string;
  texto: string;
  fuente: string;
}

/** Un intento de detención que falló: el auto siguió (hack-agents, src/criminal/detencion.ts). */
export interface IntentoCaso {
  unidad: string;
  central: CentralId;
  resultado: "no_intervino" | "esquivo" | "atrapado";
  probabilidad: number;
  punto: [number, number];
  entorno: "avenida_dia" | "avenida_noche" | "autopista" | "calle";
  encajonado: boolean;
  en_el_punto: number;
  hora: string;
  texto: string;
}
