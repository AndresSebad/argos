// Tipos del motor táctico. Son la entrada y la salida del motor, sin nada de un Worker.
// hack-agents y hack-mcp convierten sus tipos a estos (los de hack-agents calzan tal cual).
// Coordenadas [lon, lat] (orden GeoJSON). Tiempos en segundos. Distancias en metros.

/** Código CUT de la comuna ("13114" = Las Condes). */
export type CodigoComuna = string;
/** [lon, lat]. */
export type Coordenada = number[];
export type Polilinea = Coordenada[];
/** Anillos GeoJSON: el primero es el exterior. */
export type Poligono = Coordenada[][];

/** "municipal-<código>", "carabineros", "pdi"... */
export type CentralId = string;
export type TipoFuerza = "seguridad_municipal" | "carabineros" | "pdi";
export type RolUnidad = "seguir" | "observar" | "interceptar" | "cubrir";
export type EstadoUnidad = "disponible" | "asignada" | "en_ruta" | "ocupada" | "fuera_de_servicio";

export type DireccionHuida =
  | "norte"
  | "sur"
  | "oriente"
  | "poniente"
  | "nororiente"
  | "norponiente"
  | "suroriente"
  | "surponiente"
  | "desconocido";

/** Real o simulado, dicho en cada salida. */
export type Origen = "real" | "simulado";

// ─── Entrada ─────────────────────────────────────────────────────────────────

export interface HuidaMotor {
  direccion: DireccionHuida;
  lat: number | null;
  lon: number | null;
  hora: string | null;
}

/** Lo que el motor lee de un incidente. */
export interface IncidenteMotor {
  id: string;
  version: number;
  arma: boolean | null;
  huida: HuidaMotor | null;
  comuna_actual: CodigoComuna | null;
  /** IDs de las señales unidas, en orden de llegada. */
  senales: string[];
  /** IDs de las señales que respaldan cada campo. Solo se lee `huida`. */
  procedencia: { huida?: string[] };
  /** Centrales sumadas y sus unidades asignadas al incidente. */
  centrales: { central: CentralId; unidades: string[] }[];
  actualizado_en: string;
  simulada: boolean;
}

/** Lo que el motor lee de una señal: lugar, hora y dirección. */
export interface SenalMotor {
  id: string;
  lat: number | null;
  lon: number | null;
  ocurrio_en: string | null;
  recibida_en: string;
  datos?: { huida?: { direccion: DireccionHuida } | null } | null;
}

/** El incidente con sus señales (el expediente de hack-agents calza tal cual). */
export interface ExpedienteMotor {
  incidente: IncidenteMotor | null;
  senales: SenalMotor[];
}

export type EntradaMotor = IncidenteMotor | ExpedienteMotor;

export interface UnidadMotor {
  id: string;
  fuerza: TipoFuerza;
  /** Central dueña: solo ella confirma su despacho. */
  central: CentralId;
  comuna: CodigoComuna | null;
  lat: number;
  lon: number;
  estado: EstadoUnidad;
  simulada: boolean;
}

/** Plan de patrullaje del turno de una comuna (cobertura mínima). */
export interface PlanTurnoMotor {
  comuna: CodigoComuna;
  sectores: { sector: string; unidades: string[]; dano_esperado: number | null }[];
  /** Fuente y período ("Ley STOP, semana 48/2026"). */
  fuente: string;
}

// ─── Salida ──────────────────────────────────────────────────────────────────

export interface RutaProbable {
  id: string;
  polilinea: Polilinea;
  probabilidad: number;
  /** IDs de las señales que respaldan la ruta. */
  senales: string[];
}

export interface Prediccion {
  incidente_id: string;
  rutas: RutaProbable[];
  /** Área que el auto puede alcanzar según el tiempo que pasó. */
  area_alcanzable: Poligono | null;
  calculada_en: string;
  simulada: boolean;
}

export interface PuntoIntercepcion {
  id: string;
  incidente_id: string;
  ruta: string;
  lat: number;
  lon: number;
  eta_auto: number;
  unidad: string | null;
  eta_unidad: number | null;
  /** eta_auto − eta_unidad. Positivo: la unidad llega antes. */
  margen: number | null;
  simulada: boolean;
}

export interface Isocrona {
  minutos: number;
  poligono: Poligono;
}

export interface ZonaBusqueda {
  incidente_id: string;
  ultimo_avistamiento: { lat: number; lon: number; hora: string; senal_id: string };
  velocidad_estimada: number;
  isocronas: Isocrona[];
  simulada: boolean;
}

export interface TramoSinCobertura {
  incidente_id: string;
  ruta: string;
  comuna: CodigoComuna;
  central: CentralId;
  tramo: Polilinea;
}

/** Propuesta de asignación. Siempre espera a la central dueña de la unidad. */
export interface PropuestaMotor {
  id: string;
  incidente_id: string;
  central: CentralId;
  unidad: string | null;
  rol: RolUnidad;
  destino: { lat: number; lon: number; nombre: string | null };
  ruta: Polilinea;
  eta: number | null;
  margen: number | null;
  motivo: string;
  evidencia: string[];
  accion: "ruta.cortar" | "unidad.despachar";
  autonomia: "aprobacion";
  estado: "pendiente";
  version_plan: number;
  creada_en: string;
  vence_en: string | null;
  simulada: boolean;
}

export interface PlanTactico {
  incidente_id: string;
  version: number;
  prediccion: Prediccion;
  zona: ZonaBusqueda | null;
  puntos: PuntoIntercepcion[];
  propuestas: string[];
  cobertura_minima: string[];
  sin_cobertura: TramoSinCobertura[];
  /** De dónde salen los tiempos de viaje (D20). Para citar. */
  fuente_tiempos: string;
  calculado_en: string;
  simulada: boolean;
}

export interface LimiteCruzado {
  desde: CodigoComuna;
  hacia: CodigoComuna;
  lat: number;
  lon: number;
  hora: string;
}

/** Una central que el motor propone sumar al incidente compartido (D19). */
export interface CentralASumar {
  central: CentralId;
  motivo: string;
}

/**
 * Supuestos del cálculo, para citarlos y no presentarlos como certezas. Van en cada respuesta.
 */
export interface Supuestos {
  /** "© Mapbox, © OpenStreetMap" o el respaldo usado. */
  fuente_rutas: string;
  /** Proveedor de rutas: "mapbox", "fixtures" o "linea_recta". */
  proveedor_rutas: string;
  /** Tramos de la red con tiempo de Mapbox / total. */
  tramos_con_rutas: number;
  tramos_total: number;
  /** Tramos dibujados en línea recta por falta de ruta (último recurso). */
  tramos_linea_recta: number;
  /** Unidades con ETA de la matriz de Mapbox / unidades evaluadas. */
  etas_con_matriz: number;
  etas_total: number;
  velocidad_auto_kmh: number;
  velocidad_estimada: boolean;
  /** Fracción del tiempo de Mapbox que tarda una unidad en emergencia. */
  factor_unidad_emergencia: number;
  /** Tramos con rodeo de la ruta (> max_tortuosidad × la línea recta): tiempo escalado y trazado recto. */
  tramos_acotados: number;
  /** D26. */
  pesos: { escape: number; direccion: number; historial: number };
  sigma_m: number;
  radio_candidatas_m: number;
  /** D19. */
  sumar_central: { prob_min: number; minutos_al_limite: number; carabineros_si_arma: boolean };
  /** Avisos sobre los datos (línea recta, fixtures faltantes, etc.). */
  avisos: string[];
}
