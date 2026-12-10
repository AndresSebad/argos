// Ontología y contrato con el front. Fuente: docs/product/12-orquestador.md, secciones
// "Ontología" y "Contrato con el front". Si cambias un tipo aquí, cambia el doc y avisa al
// front: el replay y el modo en vivo usan este mismo contrato.
//
// Convenciones:
// - Fechas: string ISO 8601 con zona (ej. "2026-12-06T21:04:00-03:00"). En replay, hora simulada.
// - Coordenadas: orden GeoJSON [lon, lat]. Los objetos con `lat` y `lon` sueltos usan grados.
// - Tiempos (eta, margen): segundos. Distancias: metros. Velocidad: km/h.
// - Probabilidades y confianza: 0 a 1.
// - Todo lo simulado lleva `simulada: true`, y el front lo marca en pantalla.
// - Sin RUT, teléfonos ni nombres de privados. El foco es territorial.

import { z } from "zod";
import type { MovilPublico } from "./criminal/vistas";

// ─── Territorio y geometría ──────────────────────────────────────────────────

/** Código único territorial de la comuna (CUT), como texto. Ej. "13114" = Las Condes. */
export type CodigoComuna = string;

export interface Comuna {
  codigo: CodigoComuna;
  nombre: string;
}

/**
 * [lon, lat], orden GeoJSON. Siempre 2 números. Es number[] y no una tupla porque los stubs
 * RPC de Durable Objects convierten las tuplas en arreglos y el tipo dejaría de calzar.
 */
export type Coordenada = number[];
/** Línea de coordenadas en orden de recorrido. */
export type Polilinea = Coordenada[];
/** Polígono GeoJSON: anillo exterior primero y luego los huecos. */
export type Poligono = Coordenada[][];

export interface Punto {
  lat: number;
  lon: number;
}

// ─── Fuerzas, centrales y actores ────────────────────────────────────────────

export type TipoFuerza = "seguridad_municipal" | "carabineros" | "pdi";

/** Una fuerza. La seguridad municipal tiene comuna; Carabineros y PDI no tienen límite comunal. */
export interface Fuerza {
  tipo: TipoFuerza;
  comuna: CodigoComuna | null;
}

/**
 * ID de una central. Convención (ver src/ids.ts):
 * - "municipal-<codigo>" para la seguridad municipal de una comuna (ej. "municipal-13114")
 * - "carabineros", "pdi"
 * - "samu": solo recibe avisos (el playbook Disparos avisa al SAMU)
 * - "general" para la vista general (mando metropolitano: ve todo, no confirma nada)
 * Es también el nombre del CentralAgent.
 */
export type CentralId = string;

export type TipoCentral = "municipal" | "carabineros" | "pdi" | "samu" | "general";

/** La central de monitoreo de una fuerza. Un incidente puede tener varias. */
export interface Central {
  id: CentralId;
  tipo: TipoCentral;
  nombre: string;
  fuerza: Fuerza | null;
  comuna: CodigoComuna | null;
}

/**
 * Nivel de autonomía de una acción (tabla "Niveles de autonomía"):
 * - "solo": el sistema la hace solo (investigar, actualizar el incidente).
 * - "no_confirmado": el sistema la hace sin pedir permiso, con la marca "no confirmado".
 * - "aprobacion": solo una persona, en su propia central.
 * - "veto": el sistema la hace sola tras la ventana de veto (D32); el operador puede frenarla o cambiarla.
 * - "humano": la hizo una persona.
 */
export type NivelAutonomia = "solo" | "no_confirmado" | "aprobacion" | "veto" | "humano";

/**
 * Rol de quien produce un evento. Libre para especialistas ("especialista:patente").
 * Valores fijos: orquestador, vigia, ingesta, copiloto, supervisor, playbook, tactico,
 * replay, operador.
 */
export type RolActor = string;

export interface Actor {
  tipo: "agente" | "humano";
  rol: RolActor;
  /** Central desde la que actúa (operador o copiloto). Null si es del sistema. */
  central: CentralId | null;
  autonomia: NivelAutonomia;
}

// ─── Clasificación ───────────────────────────────────────────────────────────

/** Tipos de incidente. Jev elige uno (Choice). Cada tipo tiene su playbook. */
export const TIPOS_INCIDENTE = [
  "robo_vehiculo", // portonazo, encerrona, robo de auto
  "robo_telefono",
  "disparos",
  "secuestro",
  "robo_sin_urgencia",
  "nino_perdido",
  "otro",
] as const;
export type TipoIncidente = (typeof TIPOS_INCIDENTE)[number];

/** Playbooks: uno por tipo de incidente, más "banda" (serie de incidentes). */
export type TipoPlaybook = TipoIncidente | "banda";

/**
 * Gravedad 1 a 5 (Jev Score), la misma escala provisional del ingest.
 * POR DEFINIR D11: hoy conviven dos escalas; esta sigue a backend/ingest.
 */
export type Gravedad = 1 | 2 | 3 | 4 | 5;

/** Prioridad del playbook (tabla "Playbooks y agentes especialistas"). */
export type Prioridad = "baja" | "media" | "alta" | "critica" | "maxima" | "serie";

/** Lo que Jev respondió sobre una señal. Cada valor trae su probabilidad. */
export interface ClasificacionJev {
  /** Noul: "¿describe un hecho delictual reciente?". */
  es_delito: number;
  tipo: TipoIncidente | null;
  tipo_p: number | null;
  gravedad: Gravedad | null;
  gravedad_p: number | null;
  /** Noul: "¿hay un arma?". */
  arma_p: number | null;
  /** De dónde salió: Jev, la caché del replay o las reglas de respaldo. */
  origen: OrigenRespuesta;
}

/** De dónde salió una respuesta de un servicio externo. */
export type OrigenRespuesta = "red" | "cache" | "fallback";

// ─── Datos del hecho ─────────────────────────────────────────────────────────

/** Descripción de un vehículo. En lo simulado, la patente es ficticia. */
export interface Vehiculo {
  marca_modelo: string | null;
  color: string | null;
  patente: string | null;
  descripcion: string | null;
}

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

export interface Huida {
  direccion: DireccionHuida;
  /** Texto del lugar tal como se dijo ("Av. Kennedy al poniente"). */
  punto: string | null;
  lat: number | null;
  lon: number | null;
  hora: string | null;
}

/**
 * Lo que el LLM extrae del texto libre (copiloto o especialista). Jev no extrae texto.
 * Si un dato no se menciona, va null y su nombre en `incertidumbre`. No se inventa.
 */
export interface DatosExtraidos {
  tipo: TipoIncidente | null;
  arma: boolean | null;
  vehiculo: Vehiculo | null;
  ocupantes: number | null;
  huida: Huida | null;
  /** Lugar del hecho tal como se dijo. La comuna la decide el perfil de zona, no el LLM. */
  lugar: string | null;
  incertidumbre: string[];
}

// ─── Señal ───────────────────────────────────────────────────────────────────

/** Por dónde entró la señal: alguien avisa (llamada) o el sistema mira (monitoreo). */
export type Puerta = "llamada" | "monitoreo";

/** Un dato que entra por una puerta. */
export interface Senal {
  id: string;
  puerta: Puerta;
  /** Fuente: "llamada", "x", "fiscalia", "transporte"... De treg solo se usa X (D31). */
  fuente: string;
  url: string | null;
  /** Extracto del texto. Sin RUT, teléfonos ni nombres de privados. */
  extracto: string;
  /** Comuna reconocida con los perfiles de zona. Null si no se pudo decidir. */
  comuna: CodigoComuna | null;
  /** Si `comuna` es null: las comunas posibles según los hitos del texto. Si no, []. */
  comunas_posibles: CodigoComuna[];
  lat: number | null;
  lon: number | null;
  /** Hora del hecho (no la de publicación). Null si el texto no la dice. */
  ocurrio_en: string | null;
  recibida_en: string;
  /** Qué tan seguros estamos de que es verdad antes de verificarla (0 a 1). */
  confianza: number;
  /**
   * Eco de fuente: ID de la primera señal con el mismo relato. Una copia lleva el ID del
   * original; una señal original lleva su propio ID. Dos señales son independientes si
   * tienen distinta `fuente_raiz`.
   */
  fuente_raiz: string;
  clasificacion: ClasificacionJev | null;
  /** Datos que extrajo el LLM (llamada) o que trae la fuente. */
  datos: DatosExtraidos | null;
  simulada: boolean;
}

/** Mensaje de la Queue "senales". */
export interface MensajeSenales {
  senal: Senal;
  /** "voz": crimen de la llamada (D29, vía hack-mcp). "mundo": avistamiento en terreno simulado. */
  origen: "ingesta" | "copiloto" | "replay" | "voz" | "mundo";
}

// ─── Incidente ───────────────────────────────────────────────────────────────

export type EstadoIncidente = "abierto" | "cerrado";

/** Una central sumada al incidente compartido. Nunca hay "traspaso": todas ven lo mismo. */
export interface CentralSumada {
  central: CentralId;
  motivo: string;
  sumada_en: string;
  /** true si la sumó el sistema sin confirmación ("un incidente puede entrar a tu comuna"). */
  no_confirmado: boolean;
  /** IDs de las unidades de esa central asignadas al incidente. */
  unidades: string[];
}

/** Por campo del incidente: IDs de las señales y hallazgos que respaldan el dato. */
export type Procedencia = Partial<Record<CampoIncidente, string[]>>;

export type CampoIncidente =
  | "tipo"
  | "gravedad"
  | "arma"
  | "vehiculo"
  | "huida"
  | "comuna_actual"
  | "ruta_probable";

/** Un hecho en curso, con sus señales unidas. Un incidente, un expediente. */
export interface Incidente {
  id: string;
  /** Sube con cada cambio. Las decisiones dicen sobre qué versión se tomaron. */
  version: number;
  estado: EstadoIncidente;
  tipo: TipoIncidente | null;
  gravedad: Gravedad | null;
  prioridad: Prioridad | null;
  arma: boolean | null;
  vehiculo: Vehiculo | null;
  huida: Huida | null;
  comuna_actual: CodigoComuna | null;
  ruta_probable: Polilinea | null;
  /** IDs de las señales unidas, en orden de llegada. */
  senales: string[];
  procedencia: Procedencia;
  centrales: CentralSumada[];
  /** Puerta de la primera señal: decide si los avisos automáticos están permitidos. */
  origen: Puerta;
  /** Cuántas `fuente_raiz` distintas tiene. */
  fuentes_independientes: number;
  /**
   * P de Jev de que el hecho es real: combina sus fuentes independientes (src/autonomia.ts).
   * Decide el nivel de autonomía (D16). Sin dato, el supervisor pide revisión humana.
   */
  confianza?: number;
  abierto_en: string;
  actualizado_en: string;
  cerrado_en: string | null;
  /** ID de la instancia de PlaybookWorkflow. */
  playbook_id: string | null;
  simulada: boolean;
}

/** Fila del índice de incidentes abiertos del orquestador (lo que necesita la regla de unión). */
export interface ResumenIncidente {
  id: string;
  version: number;
  estado: EstadoIncidente;
  tipo: TipoIncidente | null;
  gravedad: Gravedad | null;
  prioridad: Prioridad | null;
  arma: boolean | null;
  vehiculo: Vehiculo | null;
  comuna_actual: CodigoComuna | null;
  /** Último punto conocido. */
  lat: number | null;
  lon: number | null;
  ruta_probable: Polilinea | null;
  /**
   * Rutas probables del último plan, con la hora en que el auto parte. La regla de unión (D18)
   * ubica al auto en cada una a la hora de la señal. Vacío o ausente: aún no hay plan.
   */
  rutas_probables?: RutaEnResumen[];
  /** Hora de la última señal unida. La ventana de la regla de unión cuenta desde aquí. */
  ultima_senal_en: string;
  /** Hora en que se abrió. Opcional: las filas guardadas antes de este campo no la traen. */
  abierto_en?: string;
  centrales: CentralId[];
  /** Unidades que piden los planes del incidente (para conflicto.recurso). */
  unidades_pedidas: string[];
  origen: Puerta;
  fuentes_independientes: number;
  simulada: boolean;
}

/** Una ruta probable en el índice del orquestador (lo que necesita la regla de unión). */
export interface RutaEnResumen {
  id: string;
  polilinea: Polilinea;
  probabilidad: number;
  /** Hora en que el auto está en el primer punto (el último avistamiento del plan). */
  desde: string;
  /** Segundos del auto hasta el último punto. Null: se usa CONFIG.union.velocidad_ruta_kmh. */
  duracion_s: number | null;
}

/** Por qué una señal se unió a un incidente. Visible en el incidente. */
export interface RazonUnion {
  ventana_ok: boolean;
  distancia_ok: boolean;
  tipo_ok: boolean;
  /** Null si la señal no describe un vehículo. */
  vehiculo_ok: boolean | null;
  minutos: number | null;
  distancia_m: number | null;
  /**
   * Contra qué se midió la distancia (D18): el ID de la ruta probable donde estaría el auto a
   * la hora de la señal, o null si se midió al último punto. Ausente en razones antiguas.
   */
  ruta?: string | null;
  /** Quién decidió: la regla o Jev como desempate. */
  decidio: "regla" | "jev";
  /** Noul "la señal describe el mismo hecho que el incidente". Null si no se preguntó. */
  jev_p: number | null;
  texto: string;
  /** Narrativa del agente de IA cuando Jev desempató (T30). No cambia el veredicto. */
  justificacion?: NarrativaIA;
}

/** Texto de un agente de IA sobre una decisión de la regla o de Jev (T33). No decide nada. */
export interface NarrativaIA {
  texto: string;
  /** "red" (vivo) o "cache" (replay). Sin respuesta válida no hay narrativa. */
  origen: OrigenRespuesta;
  simulada: boolean;
}

/** Un incidente cerrado o un dato histórico. Alimenta la prevención. */
export interface Hecho {
  id: string;
  incidente_id: string | null;
  tipo: TipoIncidente;
  gravedad: Gravedad | null;
  comuna: CodigoComuna;
  lat: number | null;
  lon: number | null;
  ocurrio_en: string;
  /** Solo lo corroborado pasa a hecho. */
  fuentes: string[];
  simulada: boolean;
}

// ─── Unidades y propuestas ───────────────────────────────────────────────────

export type EstadoUnidad = "disponible" | "asignada" | "en_ruta" | "ocupada" | "fuera_de_servicio";

/** Un móvil o una patrulla de una fuerza. */
export interface Unidad {
  id: string;
  fuerza: TipoFuerza;
  /** Central dueña de la unidad: solo ella puede confirmar su despacho. */
  central: CentralId;
  comuna: CodigoComuna | null;
  lat: number;
  lon: number;
  estado: EstadoUnidad;
  actualizada_en: string;
  simulada: boolean;
  /** true: móvil del mundo vivo (ronda por calles), el único que se puede despachar. Las del replay no lo traen. */
  mundo_vivo?: boolean;
  /** Misión en curso (yendo o atendiendo). Solo los móviles del mundo vivo; sin misión, ausente o null. */
  mision?: MisionUnidad | null;
  /** km/h en la calle ahora (ronda, ida con baliza o 0 atendiendo). Solo los móviles del mundo vivo. */
  velocidad_kmh?: number;
}

/** Final del caso para el panel (#13). */
export interface FinalCaso {
  resultado: "atrapado" | "escapado";
  hora: string;
  /** Cómo terminó: «cb-r2 le cerró el paso y lo detuvo (calle residencial).» */
  texto?: string;
  /** Probabilidad de detenerlo que tenía el intento que lo logró (0 a 1). */
  probabilidad?: number;
  unidad: string | null;
  central: CentralId | null;
  lat: number;
  lon: number;
}

/** A dónde va una unidad del mundo vivo y por dónde. Simulado, como la unidad. */
export interface MisionUnidad {
  /** Incidente de la misión (el del orquestador o el ID de la llamada, según quién la despachó). */
  incidente_id: string | null;
  fase: "ida" | "atencion";
  destino: { lat: number; lon: number };
  /** Lo que le falta de la ida por calles, desde su posición (80 puntos o menos). Vacía al llegar. */
  ruta: Polilinea;
  /** Hora en que llega (o llegó) al destino. */
  llega_en: string;
  /** true: es la unidad de contacto, va detrás del auto (sin ruta ni destino fijo). */
  seguimiento?: boolean;
}

/** Rol de una unidad en el plan. La seguridad municipal no intercepta si hay un arma. */
export type RolUnidad = "seguir" | "observar" | "interceptar" | "cubrir";

export type EstadoPropuesta = "pendiente" | "confirmada" | "cambiada" | "vencida" | "bloqueada" | "frenada";

/** Lo que sugiere el investigador. Una persona la confirma o la cambia. */
export interface Propuesta {
  id: string;
  incidente_id: string;
  /** Central que decide (la dueña de la unidad). */
  central: CentralId;
  unidad: string | null;
  rol: RolUnidad;
  destino: Punto & { nombre: string | null };
  ruta: Polilinea;
  /** Segundos que tarda la unidad en llegar al destino. */
  eta: number | null;
  /** Segundos de ventaja de la unidad sobre el auto. Negativo: llega tarde. */
  margen: number | null;
  motivo: string;
  /** IDs de señales y hallazgos que la respaldan. */
  evidencia: string[];
  /** Acción que se ejecuta si se confirma. */
  accion: TipoAccion;
  autonomia: NivelAutonomia;
  estado: EstadoPropuesta;
  /** Versión del incidente sobre la que se armó la propuesta. */
  version_plan: number;
  creada_en: string;
  /** Hora límite para decidir. Después se emite aprobacion.vencida. */
  vence_en: string | null;
  simulada: boolean;
}

export type ResultadoDecision = "confirmada" | "cambiada" | "frenada";

/**
 * Lo que pide el operador. Rechazar y frenar son el mismo rechazo explícito (`rechazada: true`
 * en la Decision, con el motivo en `cambio`). Dentro de la ventana de veto (D32) se guarda como
 * "frenada": la acción no se ejecuta. En una propuesta que espera aprobación se guarda como
 * "cambiada": así el playbook (approved: false) y los lectores que solo conocen "confirmada" |
 * "cambiada" siguen igual.
 */
export type ResultadoOperador = ResultadoDecision | "rechazada";

/**
 * La otra unidad u otro punto que eligió el operador al cambiar una propuesta (opciones de GET
 * /api/incidentes/:id/alternativas). hack-agents recalcula la opción al decidir.
 */
export interface AlternativaElegida {
  unidad: string;
  /** ID del punto en AlternativasPropuesta.puntos ("destino" = el de la propuesta). */
  punto: string;
}

/** La versión cambiada que se ejecuta: la opción elegida con el margen que recalculó el motor. */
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

/** Lo que hizo el operador o el sistema con una propuesta. */
export interface Decision {
  propuesta_id: string;
  incidente_id: string;
  central: CentralId;
  /** ID del operador (cuenta de la central), no su nombre. "sistema" si lo hizo el sistema. */
  operador: string;
  resultado: ResultadoDecision;
  /**
   * true: el operador la rechazó o la frenó (resultado "frenada" en la ventana de veto, "cambiada"
   * sin plan alternativo si esperaba aprobación). No se ejecuta nada.
   */
  rechazada?: boolean;
  /** La versión cambiada que se ejecuta (otra unidad u otro punto), si el operador la eligió. */
  cambio_a?: CambioEjecutado;
  /** Qué cambió y por qué, si la cambió; el motivo, si la rechazó. */
  cambio: string | null;
  hora: string;
  /** Versión del plan sobre la que decidió. */
  version_plan: number;
  /** Quién decidió: "sistema" (ventana de veto vencida) u "operador". Por defecto "operador". */
  decidido_por?: "sistema" | "operador";
}

// ─── Plan táctico ────────────────────────────────────────────────────────────

export interface RutaProbable {
  id: string;
  polilinea: Polilinea;
  probabilidad: number;
  /**
   * Segundos del auto desde el primer punto hasta el último. Opcional: si falta, la regla de
   * unión (D18) ubica al auto con CONFIG.union.velocidad_ruta_kmh.
   */
  duracion_s?: number;
  /** IDs de las señales que respaldan esta ruta (Jev decide cuál respalda cada señal). */
  senales: string[];
}

/**
 * La ruta favorita (la más probable) cambió entre dos predicciones (A3). Lo anota el reductor al
 * aplicar una predicción nueva; queda el último giro. `reanclada`: el motor recalculó las rutas
 * desde otro punto (un avistamiento que no calzaba con ninguna), así que los ids no se comparan y
 * `a.antes` es null.
 */
export interface GiroRuta {
  /** Hora del evento que trajo la predicción nueva. */
  hora: string;
  /** La favorita anterior, con su geometría (el mapa la deja como trazo fantasma). */
  de: { id: string; probabilidad: number; polilinea: Polilinea };
  /** La favorita nueva; `antes`: la probabilidad que tenía esa misma ruta en la predicción previa. */
  a: { id: string; probabilidad: number; antes: number | null };
  reanclada: boolean;
  /** La señal que movió la predicción: la más nueva con lugar. Null si no se sabe. */
  senal: { id: string; puerta: Puerta; fuente: string; hora: string; lat: number | null; lon: number | null } | null;
}

export interface Prediccion {
  incidente_id: string;
  rutas: RutaProbable[];
  /** Área que el auto puede alcanzar según el tiempo que pasó. */
  area_alcanzable: Poligono | null;
  calculada_en: string;
  simulada: boolean;
}

/** Lugar de una ruta donde una unidad llega antes que el auto. */
export interface PuntoIntercepcion {
  id: string;
  incidente_id: string;
  /** ID de la RutaProbable. */
  ruta: string;
  lat: number;
  lon: number;
  /** Segundos que tarda el auto en llegar. */
  eta_auto: number;
  unidad: string | null;
  eta_unidad: number | null;
  /** eta_auto - eta_unidad. Positivo: la unidad llega antes. */
  margen: number | null;
  simulada: boolean;
}

export interface Isocrona {
  minutos: number;
  poligono: Poligono;
}

/** El área donde puede estar el vehículo, según el tiempo desde el último avistamiento. */
export interface ZonaBusqueda {
  incidente_id: string;
  ultimo_avistamiento: { lat: number; lon: number; hora: string; senal_id: string };
  velocidad_estimada: number;
  /** El front anima el crecimiento entre isócronas. */
  isocronas: Isocrona[];
  simulada: boolean;
}

/** Tramo de la ruta donde ninguna central tiene una unidad asignada. */
export interface TramoSinCobertura {
  incidente_id: string;
  ruta: string;
  comuna: CodigoComuna;
  /** Central a la que se le propone cubrirlo. */
  central: CentralId;
  tramo: Polilinea;
}

/** El plan táctico completo. Es determinista: código, no LLM. */
export interface PlanTactico {
  incidente_id: string;
  /** Versión del incidente usada para calcularlo. */
  version: number;
  prediccion: Prediccion;
  zona: ZonaBusqueda | null;
  puntos: PuntoIntercepcion[];
  /** IDs de las propuestas de asignación (una por unidad). */
  propuestas: string[];
  /** Unidades que se quedan para no dejar la comuna vacía. */
  cobertura_minima: string[];
  sin_cobertura: TramoSinCobertura[];
  /** De dónde salen los tiempos de viaje (POR DEFINIR D20). */
  fuente_tiempos: string;
  calculado_en: string;
  simulada: boolean;
}

/** "general" o el ID de una central (incluye "carabineros"). */
export type Audiencia = "general" | CentralId;

/** Lo que recibe cada audiencia. El LLM lo redacta a partir del plan. */
export interface Mensaje {
  incidente_id: string;
  audiencia: Audiencia;
  texto: string;
  /** IDs de las propuestas que acompaña. */
  propuestas: string[];
  emitido_en: string;
}

// ─── Investigación ───────────────────────────────────────────────────────────

/** Un dato que aporta un especialista al expediente. */
export interface Hallazgo {
  id: string;
  incidente_id: string;
  /** Rol del especialista: "patente", "huida", "contradictor"... */
  especialista: string;
  tipo: "dato" | "senal" | "contradiccion" | "pregunta" | "descarte";
  texto: string;
  /** Datos estructurados (ej. { vehiculo: {...} } o { direccion: "poniente" }). */
  datos: Record<string, unknown>;
  /** IDs de señales y consultas que lo respaldan. */
  evidencia: string[];
  confianza: number;
  creado_en: string;
  simulada: boolean;
}

/** Una consulta de un especialista (herramienta, búsqueda dirigida, Jev, LLM). */
export interface ConsultaInvestigacion {
  id: string;
  incidente_id: string;
  especialista: string;
  herramienta: string;
  consulta: string;
  resumen_resultado: string | null;
  hora: string;
}

/** Incidentes de distintas comunas que parecen del mismo grupo. */
export interface Serie {
  id: string;
  incidentes: string[];
  comunas: CodigoComuna[];
  criterio: { modus_operandi: string | null; vehiculo: string | null };
  probabilidad: number;
  simulada: boolean;
}

// ─── Vigías y ciudad ─────────────────────────────────────────────────────────

export type ReglaVigia = "concentracion" | "fuera_de_lo_normal" | "senal_sin_incidente";

/** Lo que emite un vigía cuando se cumple una regla local. */
export interface AlertaVigia {
  id: string;
  comuna: CodigoComuna;
  regla: ReglaVigia;
  /** Sector del perfil de zona, si aplica. */
  sector: string | null;
  tipo: TipoIncidente | null;
  senales: string[];
  texto: string;
  emitida_en: string;
  simulada: boolean;
  /**
   * Segunda opinión del agente de IA (T29), solo si la P de Jev de las señales queda en la banda
   * "señal" de D16 (0,5 a 0,8). La alerta sale igual: el agente no la quita ni avisa solo.
   */
  segunda_opinion?: NarrativaIA & { es_hecho: boolean };
}

export interface EstadoVigia {
  comuna: CodigoComuna;
  senales_ultima_hora: number;
  alertas_activas: AlertaVigia[];
  actualizado_en: string;
}

/** Snapshot para la sala de situación. */
export interface EstadoCiudad {
  incidentes_activos: ResumenIncidente[];
  unidades: Unidad[];
  vigias: EstadoVigia[];
  series: Serie[];
  actualizado_en: string;
}

/** El plan de patrullaje de un turno. Lo genera prevención. */
export interface PlanTurno {
  id: string;
  comuna: CodigoComuna;
  inicio: string;
  fin: string;
  /** Por sector: unidades asignadas y daño esperado. */
  sectores: { sector: string; unidades: string[]; dano_esperado: number | null }[];
  /** Fuente y período del cálculo (ej. "Carabineros, semana 48/2026"). */
  fuente: string;
  generado_en: string;
  simulada: boolean;
}

// ─── Acciones y autonomía ────────────────────────────────────────────────────

/** Acciones de la tabla de autonomía. `investigacion.*` acepta cualquier sufijo. */
export type TipoAccion =
  | `investigacion.${string}`
  | "incidente.actualizar"
  | "aviso.enviar"
  | "central.sumar"
  | "unidad.despachar"
  | "ruta.cortar"
  | "incidente.cerrar";

interface AccionBase {
  /** Incidente sobre el que actúa. El supervisor bloquea acciones fuera del incidente del agente. */
  incidente_id: string;
  actor: Actor;
  motivo: string;
}

export type Accion =
  | (AccionBase & { tipo: `investigacion.${string}`; datos: Record<string, unknown> })
  | (AccionBase & { tipo: "incidente.actualizar"; cambios: Partial<Incidente> })
  | (AccionBase & { tipo: "aviso.enviar"; destino: CentralId; texto: string })
  | (AccionBase & { tipo: "central.sumar"; central: CentralId })
  | (AccionBase & { tipo: "unidad.despachar"; unidad: string; central: CentralId; propuesta_id: string })
  | (AccionBase & { tipo: "ruta.cortar"; ruta: string; central: CentralId; propuesta_id: string })
  | (AccionBase & { tipo: "incidente.cerrar"; corroborado: boolean });

/**
 * Aviso que se arma cuando una central confirma (o cambia) una propuesta, para las otras
 * centrales sumadas (Carabineros, la central vecina). Queda en la bitácora del caso y NO se
 * envía a nadie: `entrega` lo dice siempre. Informar, no ordenar.
 */
export interface AvisoArmado {
  id: string;
  incidente_id: string;
  propuesta_id: string;
  /** Central que decidió. */
  origen: CentralId;
  destino: CentralId;
  texto: string;
  armado_en: string;
  entrega: "simulado_no_enviado";
  simulado: true;
}

/** Un aviso automático: informar, no ordenar. */
export interface Aviso {
  incidente_id: string;
  destino: CentralId;
  texto: string;
  motivo: string;
  no_confirmado: boolean;
  enviado_en: string;
}

// ─── Eventos ─────────────────────────────────────────────────────────────────

export const TIPOS_EVENTO = [
  "senal.recibida",
  "incidente.abierto",
  "incidente.actualizado",
  "senal.unida",
  "investigacion.consulta",
  "propuesta.creada",
  "decision.tomada",
  "aviso.enviado",
  "aviso.armado",
  "limite.cruzado",
  "central.sumada",
  "tramo.sin_cobertura",
  "prediccion.actualizada",
  "zona.actualizada",
  "plan_tactico.propuesto",
  "mensaje.emitido",
  "serie.detectada",
  "conflicto.recurso",
  "especialista.lanzado",
  "hallazgo.agregado",
  "aprobacion.vencida",
  "vigia.alerta",
  "vigia.estado",
  "unidad.actualizada",
  "incidente.cerrado",
] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

/** El payload de cada tipo de evento: el objeto que cambió. */
export interface PayloadsEvento {
  "senal.recibida": Senal;
  "incidente.abierto": Incidente;
  "incidente.actualizado": Incidente;
  "senal.unida": { senal: Senal; razon: RazonUnion };
  "investigacion.consulta": ConsultaInvestigacion;
  "propuesta.creada": Propuesta;
  "decision.tomada": Decision;
  "aviso.enviado": Aviso;
  "aviso.armado": AvisoArmado;
  "limite.cruzado": { desde: CodigoComuna; hacia: CodigoComuna; lat: number; lon: number; hora: string };
  "central.sumada": CentralSumada;
  "tramo.sin_cobertura": TramoSinCobertura;
  "prediccion.actualizada": Prediccion;
  "zona.actualizada": ZonaBusqueda;
  "plan_tactico.propuesto": PlanTactico;
  "mensaje.emitido": Mensaje;
  "serie.detectada": Serie;
  "conflicto.recurso": { unidad: string; incidentes: string[]; texto: string };
  "especialista.lanzado": { especialista_id: string; rol: string; pregunta: string; plazo: string };
  "hallazgo.agregado": Hallazgo;
  "aprobacion.vencida": { propuesta_id: string; central: CentralId; propuesta_escalar: string | null };
  "vigia.alerta": AlertaVigia;
  "vigia.estado": EstadoVigia;
  "unidad.actualizada": Unidad;
  "incidente.cerrado": { incidente_id: string; operador: string; motivo: string; corroborado: boolean };
}

/** Un evento del flujo ordenado. El front reconstruye la pantalla con los eventos. */
export interface Evento<T extends TipoEvento = TipoEvento> {
  id: string;
  /** Orden dentro del escenario o de la bitácora. */
  seq: number;
  /** Hora del hecho (en replay, la hora simulada). */
  t: string;
  tipo: T;
  incidente_id: string | null;
  actor: Actor;
  payload: PayloadsEvento[T];
}

/** Unión discriminada por `tipo`: un `switch (e.tipo)` estrecha el payload. */
export type EventoCualquiera = { [K in TipoEvento]: Evento<K> }[TipoEvento];

// ─── Expediente del incidente (estado del IncidenteAgent) ────────────────────

/** Clasificación del incidente al abrirlo. Jev decide tipo (Choice) y gravedad (Score). */
export interface ClasificacionIncidente {
  tipo: TipoIncidente;
  tipo_p: number;
  gravedad: Gravedad;
  gravedad_p: number;
  prioridad: Prioridad;
  /** Noul "¿hay un arma?". Null si no se preguntó. */
  arma_p: number | null;
}

/** Lo que el orquestador pasa a IncidenteAgent.abrir(). */
export interface DatosAbrirIncidente {
  /** ID del incidente = nombre del IncidenteAgent. */
  id: string;
  /** Señales que lo abren: una llamada, o 2 o más fuentes independientes. */
  senales: Senal[];
  clasificacion: ClasificacionIncidente;
  /** Por qué se abrió ("llamada", "2 fuentes independientes"...). Visible en el caso. */
  motivo: string;
  /** Hora de apertura. En replay, la hora simulada. Por defecto, ahora. */
  t?: string;
}

/** Hilo de un especialista que se lanzó en el incidente. */
export interface EspecialistaLanzado {
  id: string;
  rol: string;
  pregunta: string;
  plazo: string;
  estado: EstadoTrabajoEspecialista;
  lanzado_en: string;
}

/**
 * Todo el expediente de un incidente. Es la suma de su bitácora: el reductor puro
 * (src/incidente/**) aplica cada Evento sobre el expediente. Así estadoEn(t) = reducir los
 * eventos hasta t.
 */
export interface Expediente {
  incidente: Incidente | null;
  senales: Senal[];
  razones_union: Record<string, RazonUnion>;
  prediccion: Prediccion | null;
  /** Último cambio de la ruta favorita (A3). Puede faltar en estados viejos. */
  giro_ruta?: GiroRuta | null;
  zona: ZonaBusqueda | null;
  plan: PlanTactico | null;
  puntos: PuntoIntercepcion[];
  propuestas: Propuesta[];
  decisiones: Decision[];
  hallazgos: Hallazgo[];
  consultas: ConsultaInvestigacion[];
  mensajes: Mensaje[];
  avisos: Aviso[];
  /** Avisos armados al decidir (simulados, no enviados). Puede faltar en estados viejos. */
  avisos_armados?: AvisoArmado[];
  sin_cobertura: TramoSinCobertura[];
  especialistas: EspecialistaLanzado[];
  /**
   * Última posición conocida de cada unidad de las centrales sumadas (unidad.actualizada).
   * Con estadoEn(t) muestra dónde estaba cada unidad a esa hora.
   */
  unidades: Unidad[];
  /** Último seq de la bitácora (0 si no hay eventos). */
  ultimo_seq: number;
  /** Hora del último evento aplicado. */
  t: string | null;
}

/**
 * El expediente como lo ve una audiencia. Todas ven todo el expediente; las propuestas y
 * los mensajes se filtran a los de esa audiencia ("general" los ve todos, sin confirmar nada).
 */
export interface VistaIncidente extends Expediente {
  audiencia: Audiencia;
  /** IDs de las propuestas que esta audiencia puede confirmar (las de sus unidades). */
  puede_confirmar: string[];
}

/** Mensajes que los agentes mandan por WebSocket al front, además del state. */
export type MensajeWs =
  | { tipo: "evento"; evento: EventoCualquiera }
  | { tipo: "eventos"; eventos: EventoCualquiera[]; desde_seq: number }
  /** El expediente filtrado para una central (las centrales no reciben el state del SDK). */
  | { tipo: "vista"; vista: VistaIncidente };

// ─── Supervisor de permisos ──────────────────────────────────────────────────

/**
 * Resultado del supervisor para una acción:
 * - "ejecutar": se hace sola.
 * - "ejecutar_no_confirmado": se hace sola, con la marca "no confirmado".
 * - "ejecutar_con_veto": se hace sola tras la ventana de veto (D32); el operador puede frenarla o cambiarla.
 * - "aprobacion": espera a una persona de la central dueña (waitForApproval).
 * - "bloquear": no se hace y queda registrada.
 */
export type ResultadoSupervision = "ejecutar" | "ejecutar_no_confirmado" | "ejecutar_con_veto" | "aprobacion" | "bloquear";

export interface VeredictoSupervisor {
  resultado: ResultadoSupervision;
  motivo: string;
  /** Central que debe aprobar o frenar, si resultado = "aprobacion" o "ejecutar_con_veto". */
  central_aprueba: CentralId | null;
  /** Nivel de autonomía según Jev (D16). Solo en avisos y sumas de centrales. */
  nivel_jev?: "automatico" | "senal" | "revision_humana";
}

/** Lo que el supervisor necesita saber del incidente y del agente que actúa. */
export interface ContextoSupervisor {
  /** Incidente del agente que pide la acción. Null si el agente no tiene incidente. */
  incidente_del_agente: string | null;
  /** Estado del incidente sobre el que actúa la acción. Null si no existe. */
  incidente: Pick<Incidente, "id" | "estado" | "origen" | "fuentes_independientes" | "centrales" | "confianza"> | null;
}

// ─── Central y copiloto ──────────────────────────────────────────────────────

/** Un segmento final de la transcripción (committed_transcript de Scribe). */
export interface SegmentoTranscripcion {
  texto: string;
  t: string;
}

/** Lo que el copiloto le muestra al operador durante la llamada. */
export interface SugerenciaCopiloto {
  datos: DatosExtraidos;
  /** La pregunta que falta ("¿hacia dónde huyeron?"). Null si no falta nada. */
  pregunta: string | null;
  /** true cuando ya hay lugar y tipo: se puede emitir la Señal. */
  lista_para_senal: boolean;
  origen: OrigenRespuesta;
}

/** Una llamada en curso en una central. El copiloto ayuda; el operador atiende. */
export interface EstadoLlamada {
  id: string;
  central: CentralId;
  iniciada_en: string;
  terminada_en: string | null;
  transcripcion: SegmentoTranscripcion[];
  sugerencia: SugerenciaCopiloto | null;
  /** ID de la Señal emitida a la Queue, si ya se emitió. */
  senal_id: string | null;
  simulada: boolean;
}

/** Estado de un CentralAgent (lo que recibe su bandeja por useAgent). */
export interface EstadoCentral {
  central: Central | null;
  unidades: Unidad[];
  /** Propuestas sobre sus unidades. */
  bandeja: Propuesta[];
  decisiones: Decision[];
  /** Incidentes compartidos en los que está sumada. */
  incidentes: string[];
  avisos: Aviso[];
  alertas: AlertaVigia[];
  llamada: EstadoLlamada | null;
  actualizado_en: string;
}

/** Lo que el operador hace con una propuesta desde su bandeja. */
export interface DatosDecision {
  resultado: ResultadoOperador;
  /** ID de la cuenta del operador, no su nombre. */
  operador: string;
  /**
   * Qué cambió y por qué (o por qué la rechaza o la frena). Obligatorio si resultado = "rechazada",
   * y si es "cambiada" sin `alternativa`.
   */
  cambio?: string | null;
  /** Al cambiar: la otra unidad u otro punto elegido entre las alternativas. Se ejecuta esta versión. */
  alternativa?: AlternativaElegida;
  /** Hora de la decisión. Solo en replay: la hora simulada. Por defecto, ahora. */
  t?: string;
}

// ─── Especialistas ───────────────────────────────────────────────────────────

export type EstadoTrabajoEspecialista = "trabajando" | "terminado" | "vencido" | "detenido" | "error";

/** Lo que pide el playbook (o otro especialista) para lanzar un especialista. */
export interface PedidoEspecialista {
  incidente_id: string;
  /** "patente", "huida", "intercepcion", "serie", "ubicacion", "contradictor"... */
  rol: string;
  pregunta: string;
  /** Duración de Workflows/Agents (ej. "2 minutes"). Al vencer, entrega lo que tenga. */
  plazo: string;
}

/** Un paso del hilo de un especialista (visible en la ficha del caso, como Agent Manager). */
export interface PasoHilo {
  tipo: "consulta" | "resultado" | "hallazgo" | "pedido" | "nota";
  texto: string;
  /** ID de la consulta, hallazgo o pedido relacionado. */
  ref: string | null;
  t: string;
}

export interface EstadoEspecialista {
  id: string;
  incidente_id: string;
  rol: string;
  pregunta: string;
  plazo: string;
  estado: EstadoTrabajoEspecialista;
  hilo: PasoHilo[];
  /** IDs de los hallazgos que entregó. */
  hallazgos: string[];
  turnos: number;
  tokens: number;
  iniciado_en: string | null;
  terminado_en: string | null;
}

// ─── Ingesta ─────────────────────────────────────────────────────────────────

/**
 * Ronda de la ingesta (docs/architecture/orquestador.md, flujo 2). De treg solo X (D31).
 * - ciudad: Fiscalía RSS, Transporte Informa y búsqueda por delito en X, cada 5 min.
 * - local: cuentas de X del municipio y de su seguridad municipal, cada 60 min.
 * - dirigida: lo que pide un especialista, en X.
 */
export type RondaIngesta = "ciudad" | "local" | "dirigida";
export type RondaProgramada = Exclude<RondaIngesta, "dirigida">;

/** Búsqueda dirigida: "auto gris" con los hitos de una comuna unidos con OR, desde una hora. */
export interface ConsultaDirigida {
  incidente_id: string;
  /** Rol del especialista que la pide. */
  especialista: string;
  /** Texto sin lugar ("auto gris"). No se agrega la comuna. */
  texto: string;
  /** Comuna cuyos hitos se unen con OR. */
  comuna: CodigoComuna;
  /** Desde la hora del incidente. */
  desde: string;
}

/** Lo que devuelve una ejecución de IngestaWorkflow. */
export interface ResultadoIngesta {
  ronda: RondaIngesta;
  /** Llamadas hechas a hack-api (para medir D15). */
  llamadas: number;
  items: number;
  nuevos: number;
  /** IDs de las Señales guardadas en D1 y puestas en la Queue. */
  senales: string[];
  origen: OrigenRespuesta;
}

// ─── Replay ──────────────────────────────────────────────────────────────────

/**
 * Un paso de un escenario de replay. Entra por las mismas puertas que en vivo.
 * D22 (cerrada): sin reloj ni velocidad; el caso avanza evento a evento. `segundo` cuenta desde
 * `Escenario.inicio`. `hora` ("HH:MM:SS") es opcional y, si viene, debe calzar con `segundo`.
 */
export type PasoEscenario =
  | { tipo: "senal"; segundo: number; hora?: string; senal: Senal }
  | {
      tipo: "llamada";
      segundo: number;
      hora?: string;
      central: CentralId;
      /**
       * La transcripción por trozos, en orden. `segundo` es relativo al inicio de la llamada;
       * `hora` ("HH:MM:SS") es opcional y, si viene, debe calzar.
       */
      segmentos: { segundo: number; hora?: string; texto: string }[];
      /** Clave del audio en R2, si hay. */
      audio: string | null;
    }
  | { tipo: "gps"; segundo: number; hora?: string; unidad: Unidad }
  | { tipo: "decision"; segundo: number; hora?: string; central: CentralId; propuesta_rol: RolUnidad; decision: DatosDecision };

/**
 * La ruta que el auto toma de verdad en un escenario simulado. Solo para tests y para mover el
 * auto en el panel: el motor táctico NUNCA la lee.
 */
export interface VerdadEscenario {
  /** Frase corta: por dónde va el auto. */
  descripcion: string;
  /** Trazado real por calles, [lon, lat]. */
  polilinea: Polilinea;
  /** Segundo del escenario en que el auto pasa por cada punto de la polilínea (creciente). */
  segundos: number[];
  /** De dónde sale el trazado (por ejemplo "© Mapbox, © OpenStreetMap"). */
  fuente: string;
}

/** Un escenario guardado en R2 (CONFIG.replay.prefijo_escenarios) o en data/escenarios. */
export interface Escenario {
  id: string;
  nombre: string;
  descripcion: string;
  /** Hora simulada del segundo 0. */
  inicio: string;
  /** Unidades al empezar (todas simuladas). */
  unidades: Unidad[];
  pasos: PasoEscenario[];
  /** La ruta real del auto. Opcional. El motor nunca la lee. */
  verdad?: VerdadEscenario;
}

/** Un evento del replay como lo ve el chat (src/replay/linea.ts → eventoReplay). */
export interface EventoReplay {
  /** Índice de la acción en la línea de tiempo. */
  paso: number;
  /** "HH:MM:SS" en la zona del escenario. */
  hora: string;
  /** Hora ISO simulada. */
  t: string;
  tipo: "senal" | "llamada.iniciar" | "llamada.texto" | "llamada.terminar" | "gps" | "decision";
  texto: string;
}

/**
 * Estado del replay (D22, cerrada): sin reloj ni velocidad. El caso avanza evento a evento con
 * avanzar(hasta?). "en_curso": cargado y esperando el próximo avance.
 */
export interface EstadoReplay {
  escenario: string | null;
  estado: "detenido" | "en_curso" | "terminado";
  /** Índice del próximo paso a inyectar. */
  paso: number;
  total_pasos: number;
  /** Hora simulada del último evento inyectado (al iniciar, la del inicio del escenario). */
  t: string | null;
  /** Último evento inyectado. Null si todavía no se avanza. */
  ultimo: EventoReplay | null;
  /** Próximo evento. Null si el escenario terminó. */
  siguiente: EventoReplay | null;
  iniciado_en: string | null;
}

/** Lo que devuelve avanzar(): el estado y lo que se inyectó en este avance. */
export interface AvanceReplay extends EstadoReplay {
  inyectados: EventoReplay[];
  /** Avisos del avance: hora pasada, decisión saltada, fin del escenario. */
  notas: string[];
}

// ─── Validación en los bordes (Queue, HTTP) ──────────────────────────────────

const vehiculoSchema = z.object({
  marca_modelo: z.string().nullable(),
  color: z.string().nullable(),
  patente: z.string().nullable(),
  descripcion: z.string().nullable(),
});

const huidaSchema = z.object({
  direccion: z.enum([
    "norte",
    "sur",
    "oriente",
    "poniente",
    "nororiente",
    "norponiente",
    "suroriente",
    "surponiente",
    "desconocido",
  ]),
  punto: z.string().nullable(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  hora: z.string().nullable(),
});

export const datosExtraidosSchema = z.object({
  tipo: z.enum(TIPOS_INCIDENTE).nullable(),
  arma: z.boolean().nullable(),
  vehiculo: vehiculoSchema.nullable(),
  ocupantes: z.number().int().nullable(),
  huida: huidaSchema.nullable(),
  lugar: z.string().nullable(),
  incertidumbre: z.array(z.string()),
}) satisfies z.ZodType<DatosExtraidos>;

const clasificacionSchema = z.object({
  es_delito: z.number(),
  tipo: z.enum(TIPOS_INCIDENTE).nullable(),
  tipo_p: z.number().nullable(),
  gravedad: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).nullable(),
  gravedad_p: z.number().nullable(),
  arma_p: z.number().nullable(),
  origen: z.enum(["red", "cache", "fallback"]),
}) satisfies z.ZodType<ClasificacionJev>;

/** Valida una Señal que llega por la Queue o por HTTP. */
export const senalSchema = z.object({
  id: z.string().min(1),
  puerta: z.enum(["llamada", "monitoreo"]),
  fuente: z.string().min(1),
  url: z.string().nullable(),
  extracto: z.string(),
  comuna: z.string().nullable(),
  comunas_posibles: z.array(z.string()),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  ocurrio_en: z.string().nullable(),
  recibida_en: z.string(),
  confianza: z.number().min(0).max(1),
  fuente_raiz: z.string().min(1),
  clasificacion: clasificacionSchema.nullable(),
  datos: datosExtraidosSchema.nullable(),
  simulada: z.boolean(),
}) satisfies z.ZodType<Senal>;

export const mensajeSenalesSchema = z.object({
  senal: senalSchema,
  origen: z.enum(["ingesta", "copiloto", "replay", "voz", "mundo"]),
}) satisfies z.ZodType<MensajeSenales>;

// ─── Tablero de la ciudad y vista del caso (dashboard Argos) ─────────────────

/** Una ruta probable del motor, lista para dibujar (5 decimales). Es una predicción, no la ruta real. */
export interface RutaDibujo {
  id: string;
  probabilidad: number;
  duracion_s: number | null;
  polilinea: Polilinea;
}

/** Un incidente abierto en el tablero de la ciudad (GET /api/tablero). */
export interface IncidenteTablero {
  id: string;
  tipo: TipoIncidente | null;
  prioridad: Prioridad | null;
  gravedad: Gravedad | null;
  arma: boolean | null;
  comuna_actual: CodigoComuna | null;
  /** Último punto de las señales (no la verdad). */
  lat: number | null;
  lon: number | null;
  abierto_en: string | null;
  ultima_senal_en: string;
  centrales: CentralId[];
  /** IDs de las llamadas que lo abrieron o corrigieron (crimen.id = ID de la llamada en el MCP). */
  llamadas: string[];
  /** La ruta más probable del motor, con 80 puntos o menos. Null si aún no hay plan. */
  ruta_principal: RutaDibujo | null;
  /** Cuántas rutas probables hay. */
  rutas: number;
  /** Propuestas pendientes en las bandejas: esperan la decisión de la central dueña. */
  pendientes: { id: string; central: CentralId; unidad: string | null; rol: RolUnidad; vence_en: string | null }[];
  /** Final de la persecución. Null mientras sigue. */
  resultado: "atrapado" | "escapado" | null;
  /** Unidades que quedaron en la escena. */
  en_escena: string[];
  simulada: boolean;
}

/** El tablero de la ciudad: móviles vivos e incidentes abiertos. Sin la verdad del criminal. */
export interface Tablero {
  generado_en: string;
  fuente: string;
  limites: string;
  simulado: true;
  /** Igual que /api/mundo/estado. */
  moviles: MovilPublico[];
  incidentes: IncidenteTablero[];
  /** Cámaras fijas de televigilancia del sector (src/mundo/camaras.ts): dónde puede verse un auto. */
  camaras?: CamaraTablero[];
}

/** Una cámara fija en el tablero. */
export interface CamaraTablero {
  id: string;
  nombre: string;
  comuna: CodigoComuna | null;
  lat: number;
  lon: number;
}

/** Una propuesta en la vista del caso. Estado "rechazada" si la decisión fue un rechazo. */
export interface PropuestaCaso {
  id: string;
  central: CentralId;
  unidad: string | null;
  rol: RolUnidad;
  destino: { lat: number; lon: number; nombre: string | null };
  eta_s: number | null;
  margen_s: number | null;
  estado: EstadoPropuesta | "rechazada";
  vence_en: string | null;
  motivo: string;
  /** true si esta audiencia puede confirmarla (la central dueña, con la propuesta pendiente). */
  puede_confirmar: boolean;
  /** Qué hace, si no es "unidad.despachar": "aviso.enviar" (aviso del playbook, sin unidad), etc. */
  accion?: string;
  /** Nivel de autonomía (D32): "veto" = la ventana de veto; "aprobacion" = espera al operador. */
  autonomia?: string;
  /** Segundos de ventana de veto que le quedan (D32). Null si no es una ventana de veto. */
  cuenta_regresiva_s?: number | null;
}

/**
 * Otras unidades y otros puntos para una propuesta pendiente (GET
 * /api/incidentes/:id/alternativas?central=X&propuesta=P). Los ETA de las unidades salen del
 * motor táctico (matriz del cliente de rutas, D20); el del auto, del plan menos lo transcurrido.
 * Solo lectura: elegir una opción no decide nada.
 */
export interface AlternativasPropuesta {
  incidente_id: string;
  propuesta_id: string;
  central: CentralId;
  rol: RolUnidad;
  calculado_en: string;
  /** Hora del plan táctico de donde salen los puntos (null sin plan). */
  plan_calculado_en: string | null;
  /** Segundos desde el plan que se restan a la llegada del auto. */
  transcurrido_s: number;
  original: { unidad: string | null; punto: string };
  unidades: { id: string; estado: EstadoUnidad; actual: boolean }[];
  puntos: { id: string; nombre: string; ruta: string | null; lat: number; lon: number; eta_auto_s: number | null; actual: boolean }[];
  /** Una por unidad y punto. margen_s null si no hay llegada del auto (destino fuera de las rutas). */
  opciones: { unidad: string; punto: string; eta_unidad_s: number; eta_auto_s: number | null; margen_s: number | null; eta_fuente: "matriz" | "linea_recta" }[];
  fuente: string;
  limites: string;
  avisos: string[];
  simulado: true;
}

/**
 * Hechos recientes cerca del caso (tabla `hechos` de D1: prensa y redes, sin verificar), agrupados
 * por coordenada (#26). Contexto del lugar, no señales del incidente.
 */
export interface CapaPuntosCalientes {
  fuente: string;
  /** Ventana de la consulta (fechas ISO) y su texto: "hechos recientes, 06/11 a 06/12/2026". */
  periodo: { desde: string; hasta: string; texto: string };
  radio_m: number;
  /** Hechos en el radio y la ventana (uno por suceso). */
  total: number;
  /** De esos, los parecidos al tipo del incidente: los que cuentan para el término historial. */
  parecidos: number;
  /** Grupos por coordenada (3 decimales), los 40 más cercanos al origen. `n`: hechos en el punto; `tipos`: los 2 más frecuentes. */
  puntos: { lat: number; lon: number; n: number; tipos: string[]; ultima: string }[];
  limites: string;
  simulado: false;
}

/**
 * El plan de despliegue del turno que dio los sectores de la flota (#30) y el daño esperado del
 * sector del caso (#26), con su fuente y período de Ley STOP.
 */
export interface ContextoPlanCaso {
  plan_id: string;
  /** "Carabineros de Chile (Ley STOP), semanas 47 a 48/2026". */
  fuente: string;
  /** "semanas 47 a 48/2026". */
  periodo: string;
  /** Unidad vecinal del plan más cercana al origen, en su comuna. Null si la comuna no tiene plan. */
  sector: {
    id: string;
    nombre: string;
    comuna: CodigoComuna;
    /** Daño esperado del sector en el período del plan (casos × gravedad). */
    dano_esperado: number;
    casos: number;
    /** Móviles que el plan del turno pone en el sector. */
    moviles_plan: number;
    /** Distancia del origen al centro de la unidad vecinal, m. */
    distancia_m: number;
  } | null;
  /** Fuente del reparto por sector (casos estimados por unidad vecinal). */
  nota: string;
  /** Las posiciones de la flota son simuladas; los totales por comuna son reales. */
  simulado: boolean;
}

/**
 * Recorte del expediente para dibujar el caso (GET /api/incidentes/:id/caso). Lo visto (señales)
 * y lo previsto (rutas, zona, puntos). Sin patente, sin la ruta real del auto.
 */
export interface VistaCaso {
  incidente_id: string;
  version: number;
  audiencia: Audiencia;
  /** Hora del último evento aplicado al expediente (con `t`, la del rebobinado). */
  t: string | null;
  generado_en: string;
  incidente: {
    estado: EstadoIncidente;
    tipo: TipoIncidente | null;
    prioridad: Prioridad | null;
    gravedad: Gravedad | null;
    arma: boolean | null;
    /** Sin patente. */
    vehiculo: { color: string | null; marca_modelo: string | null; descripcion: string | null } | null;
    huida: { direccion: DireccionHuida; punto: string | null } | null;
    comuna_actual: CodigoComuna | null;
    abierto_en: string;
    origen: Puerta;
    fuentes_independientes: number;
    centrales: { central: CentralId; motivo: string; no_confirmado: boolean; unidades: string[] }[];
  };
  /** Texto de 140 caracteres o menos, sin patente ni datos personales. */
  senales: {
    id: string;
    puerta: Puerta;
    fuente: string;
    hora: string;
    lat: number | null;
    lon: number | null;
    texto: string;
    /**
     * Por qué se unió al incidente (la primera señal, que lo abrió, no tiene). `justificacion`:
     * el texto del agente de IA cuando Jev desempató (T30), con su origen ("red" o "cache").
     */
    union?: { texto: string; decidio: "regla" | "jev"; justificacion?: NarrativaIA };
  }[];
  /** Puntos de las señales en orden de hora: lo VISTO, no la verdad. */
  recorrido: Polilinea;
  ultimo_avistamiento: { lat: number; lon: number; hora: string; senal_id: string } | null;
  /** Ordenadas por probabilidad, de mayor a menor. */
  rutas: RutaDibujo[];
  /** Último cambio de la ruta favorita, con la señal que lo causó (A3). Null si no cambió nunca. */
  giro_ruta: GiroRuta | null;
  /** Isócronas con 1 de cada 2 vértices; cada anillo cerrado. */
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
  /** Las propuestas vigentes de esta audiencia ("general" ve todas y no confirma nada). Sin las vencidas. */
  propuestas: PropuestaCaso[];
  /** Las que vencieron sin decisión: aparte y sin botones. */
  propuestas_vencidas: PropuestaCaso[];
  /**
   * Decisiones con hora y central. `operador` (la cuenta, a veces un correo) solo lo ve la propia
   * central; las otras audiencias reciben null. "rechazada" sale de Decision.rechazada.
   */
  decisiones: {
    propuesta_id: string;
    central: CentralId;
    resultado: ResultadoDecision | "rechazada";
    cambio: string | null;
    hora: string;
    operador: string | null;
    /** Quién decidió (D32): "sistema" (ventana de veto vencida sin veto) u "operador". */
    decidido_por: "sistema" | "operador";
    /** La versión cambiada que se ejecutó, si el operador eligió otra unidad u otro punto. */
    cambio_a: CambioEjecutado | null;
  }[];
  /** Avisos armados al decidir para las otras centrales: simulados, no enviados. */
  avisos: Omit<AvisoArmado, "incidente_id">[];
  unidades: {
    id: string;
    central: CentralId;
    fuerza: TipoFuerza;
    comuna: CodigoComuna | null;
    lat: number;
    lon: number;
    estado: EstadoUnidad;
    /** Aparece en un punto, una propuesta o las unidades de una central sumada. */
    en_plan: boolean;
    /** Despachada a este caso: va, atiende o espera en la escena (su misión es de este incidente). */
    asignada?: boolean;
    /** km/h en la calle ahora. Solo con unidades vivas del mundo. */
    velocidad_kmh?: number;
    /** Lo que le falta de la ida a este caso, por calles (desde su posición). Solo yendo. */
    ruta_mision?: Polilinea;
    /** true: es la unidad de contacto, va detrás del auto. */
    siguiendo?: boolean;
    actualizada_en: string;
    simulada: boolean;
  }[];
  /** true: posición de ahora (centrales); false: la del expediente (con `t` o sin centrales). */
  unidades_vivas: boolean;
  resultado: "atrapado" | "escapado" | null;
  /**
   * El final de la persecución según MundoAgent: hora, la unidad que lo atrapó (la que espera en
   * su punto en el mapa) y dónde. En el escape, sin unidad y con el lugar de la llamada (nunca la
   * ruta sorteada). Null si sigue o no es del mundo.
   */
  final?: FinalCaso | null;
  /** Hechos recientes cerca del origen (#26). Null sin origen o sin consultar. */
  puntos_calientes: CapaPuntosCalientes | null;
  /** Plan del turno: período de Ley STOP y daño esperado del sector (#26, #30). Null sin plan. */
  contexto_plan: ContextoPlanCaso | null;
  /**
   * Lo que piensa y decide Argos en el caso, la línea más nueva primero (20 o menos). Sale de la
   * bitácora del incidente vista por esta audiencia: hora real del evento, sin ids ni la cuenta del
   * operador. Vacío con estados viejos o si no se pudo leer.
   */
  pensamiento: LineaPensamiento[];
  fuente_tiempos: string;
  fuente: string;
  limites: string;
  simulado: true;
}

/** Quién piensa o decide en una línea de VistaCaso.pensamiento. */
export type ActorPensamiento =
  | "senal" // la llamada o el monitoreo
  | "argos" // orquestador y playbook: abre, suma, avisa, lanza especialistas
  | "union" // unión de señales (regla o Jev)
  | "especialista" // un especialista (ver `rol`)
  | "rutas" // predicción de rutas del motor táctico
  | "plan" // plan de intercepción del motor táctico
  | "supervisor" // supervisor de permisos: cómo sale la propuesta (veto, aprobación)
  | "central" // una central que se suma
  | "operador" // el operador de una central (nunca su cuenta)
  | "sistema"; // Argos al vencer la ventana de veto (D32) o al cerrar

export interface LineaPensamiento {
  /** ID del evento de la bitácora (clave estable para el front). */
  id: string;
  /** Hora del evento. */
  hora: string;
  actor: ActorPensamiento;
  /** Rol del especialista ("huida", "contradictor"...), solo con actor "especialista". */
  rol?: string;
  /** Central de la que habla la línea (la que se suma, decide, recibe o es dueña). */
  central: CentralId | null;
  /** Una frase (230 caracteres o menos), sin patente, ids, coordenadas ni datos personales. */
  texto: string;
  fuente: string;
}
