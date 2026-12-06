// Umbrales y parámetros del orquestador. Los valores marcados "POR DEFINIR Dnn" son
// provisionales: la decisión está abierta en docs/product/08-decisiones-abiertas.md.
// No los fijes en la lógica: léelos de aquí, para cambiarlos en un solo lugar.

import type { CentralId, CodigoComuna, Comuna, RolUnidad, RondaProgramada, TipoFuerza, TipoIncidente, TipoPlaybook } from "./contrato";
import type { TipoVia } from "./tactico/troncal";

/** Todas las comunas del Gran Santiago (34). El diseño sirve para todas. */
export const COMUNAS_SANTIAGO: readonly Comuna[] = [
  { codigo: "13101", nombre: "Santiago" },
  { codigo: "13102", nombre: "Cerrillos" },
  { codigo: "13103", nombre: "Cerro Navia" },
  { codigo: "13104", nombre: "Conchalí" },
  { codigo: "13105", nombre: "El Bosque" },
  { codigo: "13106", nombre: "Estación Central" },
  { codigo: "13107", nombre: "Huechuraba" },
  { codigo: "13108", nombre: "Independencia" },
  { codigo: "13109", nombre: "La Cisterna" },
  { codigo: "13110", nombre: "La Florida" },
  { codigo: "13111", nombre: "La Granja" },
  { codigo: "13112", nombre: "La Pintana" },
  { codigo: "13113", nombre: "La Reina" },
  { codigo: "13114", nombre: "Las Condes" },
  { codigo: "13115", nombre: "Lo Barnechea" },
  { codigo: "13116", nombre: "Lo Espejo" },
  { codigo: "13117", nombre: "Lo Prado" },
  { codigo: "13118", nombre: "Macul" },
  { codigo: "13119", nombre: "Maipú" },
  { codigo: "13120", nombre: "Ñuñoa" },
  { codigo: "13121", nombre: "Pedro Aguirre Cerda" },
  { codigo: "13122", nombre: "Peñalolén" },
  { codigo: "13123", nombre: "Providencia" },
  { codigo: "13124", nombre: "Pudahuel" },
  { codigo: "13125", nombre: "Quilicura" },
  { codigo: "13126", nombre: "Quinta Normal" },
  { codigo: "13127", nombre: "Recoleta" },
  { codigo: "13128", nombre: "Renca" },
  { codigo: "13129", nombre: "San Joaquín" },
  { codigo: "13130", nombre: "San Miguel" },
  { codigo: "13131", nombre: "San Ramón" },
  { codigo: "13132", nombre: "Vitacura" },
  { codigo: "13201", nombre: "Puente Alto" },
  { codigo: "13401", nombre: "San Bernardo" },
];

/**
 * Comunas de la primera etapa (D23, cerrada): Las Condes, Vitacura, Lo Barnechea y
 * Providencia. Es configuración, no lógica: para sumar una comuna se agrega aquí, con su
 * perfil de zona, su vigía y su central.
 */
export const COMUNAS_ETAPA: readonly CodigoComuna[] = ["13114", "13132", "13115", "13123"];

/**
 * ¿La central existe en esta etapa? Carabineros, PDI y la vista general siempre; una central
 * municipal, solo si su comuna está en COMUNAS_ETAPA. Una ruta que pasa por otra comuna deja
 * el tramo sin cobertura en la bitácora, pero no suma una central que no opera.
 */
export function centralActiva(central: CentralId, comunas: readonly CodigoComuna[] = COMUNAS_ETAPA): boolean {
  if (!central.startsWith("municipal-")) return true;
  return comunas.includes(central.slice("municipal-".length));
}

/** Nombre del OrquestadorAgent único de la ciudad. */
export const NOMBRE_ORQUESTADOR = "santiago";

export const CONFIG = {
  /** Regla de unión de una señal con un incidente abierto. */
  union: {
    /** POR DEFINIR D18: minutos desde la última señal del incidente. */
    ventana_min: 30,
    /** POR DEFINIR D18: distancia máxima a la ruta probable o al último punto, en metros. */
    distancia_m: 3000,
    /** POR DEFINIR D16: si la regla no decide, Jev une cuando P(mismo hecho) >= este valor. */
    jev_mismo_hecho: 0.6,
  },

  /** Umbrales de Jev por nivel de autonomía. */
  autonomia: {
    /** POR DEFINIR D16: P(hecho delictual) mínima para guardar un ítem como señal. */
    hecho_delictual: 0.5,
    /** POR DEFINIR D16: P mínima para abrir un incidente con 2 fuentes independientes. */
    abrir_incidente: 0.7,
    /** POR DEFINIR D16: P(arma) mínima para avisar a Carabineros sin pedir permiso. */
    aviso_arma: 0.8,
    /**
     * POR DEFINIR D16: P(hecho delictual) mínima para preguntarle al operador por una señal
     * suelta que no alcanza para actuar (alerta "señal sin incidente" del vigía a la central de
     * la comuna). Bajo esta P, la señal solo espera otra fuente y no molesta a nadie.
     */
    preguntar_operador: 0.4,
    /** Fuentes independientes que permiten avisos automáticos sin llamada (doc 12, cerrado). */
    fuentes_para_aviso: 2,
  },

  /** Cuándo se suma una central vecina al incidente. */
  sumar_central: {
    /** POR DEFINIR D19: distancia de la ruta probable al límite comunal, en metros. */
    distancia_limite_m: 1500,
    /** POR DEFINIR D19: minutos estimados del auto al límite comunal. */
    minutos_al_limite: 5,
    /** POR DEFINIR D19: una señal desde la comuna suma su central. */
    por_senal_en_comuna: true,
  },

  /** Plan táctico. */
  tactico: {
    /** POR DEFINIR D20: "matriz_r2" (precalculada con OSM) o "osrm" (motor de rutas). */
    fuente_tiempos: "matriz_r2" as "matriz_r2" | "osrm",
    /** Clave de la matriz en R2 (bucket ARCHIVO). */
    clave_matriz: "matriz/tiempos.json",
    /** Velocidad media supuesta del auto que huye, km/h (provisional, ligado a D20). */
    velocidad_auto_kmh: 45,
    /** Minutos de las isócronas de la zona de búsqueda. */
    isocronas_min: [2, 5, 10] as readonly number[],
    /** Rutas probables que se muestran (2 o 3). */
    max_rutas: 3,
    /** POR DEFINIR D20: el auto que huye va más rápido en autopista y más lento en calle. */
    factor_via_auto: { autopista: 1.6, avenida: 1, calle: 0.7 } as Record<TipoVia, number>,
    /** POR DEFINIR D20: respaldo sin matriz. Velocidad de una unidad por tipo de vía, km/h. */
    velocidad_via_kmh: { autopista: 70, avenida: 40, calle: 25 } as Record<TipoVia, number>,
    /** POR DEFINIR D20: respaldo sin matriz. Largo real / largo en línea recta. */
    tortuosidad: 1.35,
    /** Un tramo de la matriz más largo que línea recta × esto es un rodeo: se acota. */
    max_tortuosidad: 2,
    /** Una unidad en emergencia tarda esta fracción del tiempo normal de la matriz. */
    factor_unidad_emergencia: 0.85,
    /** Minutos hacia adelante en que se buscan rutas probables. */
    horizonte_rutas_min: 10,
    /** Margen mínimo (segundos) para proponer una intercepción. */
    margen_min_s: 30,
    /** No se proponen intercepciones a más de esto del momento actual, en segundos. */
    horizonte_intercepcion_s: 8 * 60,
    /** Rutas con menos probabilidad que esto no generan tramos sin cobertura. */
    prob_min_tramo: 0.15,
    /** Unidades municipales que se quedan en cada comuna si no hay PlanTurno. */
    cobertura_sin_plan: 1,
    /** Roles que puede tomar cada fuerza (doc 12, "Roles según la fuerza"). */
    roles_por_fuerza: {
      carabineros: ["interceptar"],
      seguridad_municipal: ["seguir", "observar"],
      pdi: [],
    } as Record<TipoFuerza, RolUnidad[]>,
  },

  /** Orquestador: eco, unión, apertura y jefe de turno. Valores provisionales. */
  orquestador: {
    /** Eco de fuente: dos textos con esta similitud (Jaccard de palabras) son el mismo relato. */
    eco: { similitud_min: 0.8, ventana_min: 180 },
    /** Consultas a Jev por señal como desempate de la regla de unión (acota el costo). */
    union: { max_consultas_jev: 2 },
    apertura: {
      /** Fuentes independientes que abren un incidente sin llamada (doc 12, cerrado). */
      fuentes_independientes: 2,
      /** Gravedad de Jev (1 a 5) desde la que la prioridad del playbook sube un nivel. */
      gravedad_sube_prioridad: 4,
    },
    /** Tipos compatibles para la regla de unión, además del mismo tipo. */
    tipos_compatibles: [
      ["robo_vehiculo", "secuestro"],
      ["robo_vehiculo", "disparos"],
      ["secuestro", "disparos"],
      ["robo_telefono", "robo_sin_urgencia"],
    ] as readonly (readonly [TipoIncidente, TipoIncidente])[],
    /**
     * Series: incidentes de distintas comunas con el mismo modus operandi y vehículo. El
     * playbook Banda une 3 o más (doc 12). Al llegar al mínimo se lanza el playbook "banda".
     */
    series: { ventana_h: 12, min_incidentes: 3, min_comunas: 2 },
    /** Minutos que el orquestador guarda cada señal (eco, espera, idempotencia). */
    retencion_min: 24 * 60,
    /** Eventos de ciudad que se guardan para el feed. */
    eventos_ciudad_max: 500,
  },

  /** Posiciones de unidades en la bitácora de cada incidente (unidad.actualizada). Provisional. */
  unidades_bitacora: {
    /** Segundos mínimos entre dos posiciones anotadas de la misma unidad (si no cambia de estado). */
    intervalo_min_s: 15,
  },

  /** Playbook (PlaybookWorkflow). Tiempos reales, no simulados. Valores provisionales. */
  playbook: {
    /** Cuánto espera el playbook los primeros hallazgos antes del primer plan, en segundos. */
    espera_hallazgos_s: 90,
    /** Cada cuánto revisa si los especialistas terminaron. */
    intervalo_revision: "5 seconds" as const,
    /** Cuánto espera una señal nueva antes de revisar si el incidente se cerró. */
    espera_replanificar: "30 minutes" as const,
    /** Ciclos máximos de plan por incidente (cota de pasos del workflow). */
    max_ciclos: 24,
    /** Escalamientos a Carabineros por ciclo. */
    max_escalamientos: 3,
  },

  /** Copiloto de voz. Valores provisionales. */
  copiloto: {
    /** Llamadas al LLM por llamada de voz (una por segmento). Después, solo reglas. */
    max_llamadas_llm: 40,
    /** Tokens totales por llamada de voz. */
    max_tokens: 40000,
    /** Tokens de salida por extracción. Es parte de la clave de la caché del replay. */
    max_tokens_salida: 600,
    /** Actualizaciones de la Señal después de la primera. */
    max_actualizaciones: 6,
    /** Confianza inicial de una llamada: testigo directo, lugar y hora concretos (doc 12). */
    confianza_llamada: 0.9,
    /** Caracteres del extracto de la Señal. */
    max_caracteres_extracto: 600,
  },

  /** Aprobaciones de una persona (waitForApproval). Valor provisional, sin decisión registrada. */
  aprobacion: {
    /** Plazo para decidir una propuesta. Al vencer se propone escalar a Carabineros. */
    plazo: "3 minutes" as const,
  },

  /** Ingesta. */
  ingesta: {
    /** POR DEFINIR D15: páginas por búsqueda. Se pide 1; la siguiente solo si viene llena. */
    paginas_inicial: 1,
    /** POR DEFINIR D15: máximo de páginas por búsqueda. */
    paginas_max: 3,
    /** Resultados por página y por red (límite de hack-api: 1 a 50). */
    por_pagina: 20,
    /** Rondas por cron (wrangler.jsonc → triggers.crons). La dirigida no tiene cron. */
    rondas_por_cron: {
      "*/5 * * * *": "ciudad",
      "0 * * * *": "local",
    } as Record<string, RondaProgramada>,
    /**
     * Fuentes fuera de treg de la ronda ciudad. No tienen costo.
     * hack-api todavía no las expone por HTTP (ver src/clientes/hackapi.ts → buscarFuente).
     */
    fuentes_ciudad: ["fiscalia", "transporte"] as readonly ("fiscalia" | "transporte")[],
    /** Minutos hacia atrás de cada ronda (since = t − ventana). Provisional. */
    ventanas_min: { ciudad: 60, local: 24 * 60 },
    /** La ronda local solo consulta cuentas "verificada". */
    solo_cuentas_verificadas: true,
    /** Confianza inicial por fuente, antes de mezclarla con Jev. Provisional. */
    confianza_fuente: { fiscalia: 0.9, transporte: 0.8, x_oficial: 0.75, x: 0.4 } as Record<string, number>,
    /** Ítems por paso de Jev en el workflow (un step.do por lote). */
    items_por_paso_jev: 10,
  },

  /** Términos de delito de la ronda ciudad, unidos con OR y sin lugar. */
  terminos_ciudad: [
    "portonazo",
    "encerrona",
    "turbazo",
    "balazos",
    "disparos",
    "asalto",
    "robo con violencia",
    "secuestro",
    "auto robado",
  ] as readonly string[],

  /**
   * treg (lo llama hack-api). Ver docs/architecture/orquestador.md#costos.
   * Decisión D24 (cerrada): en modo vivo, de treg se usa SOLO X. Nada de TikTok, Instagram
   * ni Facebook. hackapi.ts filtra `sources` con esta lista.
   */
  treg: {
    /** Redes de treg habilitadas en modo vivo. */
    redes: ["x"] as readonly "x"[],
    /** Herramientas de treg que usa la red X (las elige hack-api según query o username). */
    herramientas_x: ["treg.x.search.posts", "treg.x.user.posts"] as readonly string[],
    /** Tope por llamada a X, en USD (cabecera X-Treg-Route-Max-Cost). */
    tope_usd: 0.005 as number,
    /** Sin cascada: una búsqueda vacía no prueba con el proveedor siguiente y no cobra dos veces. */
    cabeceras: { "X-Treg-Route-Waterfall": "0" } as Record<string, string>,
  },

  /** Jev en Workers AI. */
  jev: {
    modelo: "typesafe/jev",
    /** Caracteres máximos del texto que se envía (igual que backend/ingest). */
    max_caracteres: 4000,
  },

  /** LLM (Inkling 2 Mini vía endpoint OpenAI-compatible). Puede entrar en loop: se acota. */
  llm: {
    /** Turnos máximos de un bucle de herramientas. */
    max_turnos: 6,
    /** Tokens de salida máximos por llamada. */
    max_tokens_salida: 1200,
    /** Tokens totales (entrada + salida) por agente o por llamada de voz. */
    max_tokens_total: 40000,
    /** Reintentos si la salida no es JSON válido. */
    reintentos: 1,
    temperatura: 0,
    timeout_ms: 30000,
    /** Pedir response_format json_object. Depende del proveedor; si falla, solo prompt. */
    usar_response_format: false,
  },

  /** ElevenLabs Scribe. */
  elevenlabs: {
    modelo_realtime: "scribe_v3_live",
    modelo_archivo: "scribe_v3",
    idioma: "es",
    /** Términos que mejoran la transcripción. */
    keyterms: ["portonazo", "encerrona", "Kennedy", "Vitacura", "Las Condes", "arma"] as readonly string[],
  },

  /** Vigías: reglas locales. */
  vigia: {
    /** Concentración: N señales del mismo tipo en el mismo sector en la ventana. */
    concentracion_n: 3,
    concentracion_ventana_min: 60,
    /** Fuera de lo normal: veces sobre lo habitual para esa comuna y hora. */
    fuera_de_lo_normal_factor: 2,
    /** Señal sin incidente: minutos sin respaldo antes de avisar. */
    senal_sin_incidente_min: 30,
    /** Lado de la celda de la grilla que hace de sector (sin sectores del perfil), en metros. */
    sector_m: 1000,
    /** Fuera de lo normal: señales mínimas en la hora para alertar. */
    fuera_de_lo_normal_minimo: 3,
    /** Ventana del conteo de "fuera de lo normal", en minutos. */
    fuera_de_lo_normal_ventana_min: 60,
    linea_base: {
      /** Días con conteos propios necesarios para usar la historia del vigía. */
      dias_min: 3,
      /** Señales por hora y tipo si no hay historia ni Ley STOP. */
      defecto_por_hora: 1,
      /** Señales esperadas por cada caso de Ley STOP (casos por semana, no posts). */
      senales_por_caso: 0.1,
      /** Semanas de Ley STOP que se promedian. */
      semanas_ley_stop: 4,
    },
    /** Minutos que una alerta queda activa. */
    alerta_vigente_min: 60,
    /** Segundos entre revisiones de señales en espera. */
    revision_s: 60,
    /** Minutos que el vigía guarda cada señal. */
    retencion_min: 24 * 60,
    /** Zona horaria de las horas del día ("lo habitual para esa hora"). */
    zona_horaria: "America/Santiago",
  },

  /** Replay. */
  replay: {
    /** POR DEFINIR D22: factor de velocidad (1 = tiempo real). */
    velocidad: 5,
    /** POR DEFINIR D22: prefijo de los escenarios en R2. */
    prefijo_escenarios: "escenarios/",
    /** Segundos simulados entre el último segmento de una llamada y su cierre. */
    cierre_llamada_s: 10,
    /** Si la propuesta todavía no llega a la bandeja, la decisión se reintenta. */
    reintentos_decision: 10,
    /** Espera real entre reintentos de una decisión, en milisegundos. */
    espera_reintento_ms: 3000,
    /**
     * Correr el replay con MODO "vivo". Apagado: la demo reinicia lo simulado en todas las
     * centrales y decide propuestas con un operador de guion, así que no se mezcla con lo real.
     */
    permitir_en_vivo: false,
  },

  /** Caché por hash de entrada. */
  cache: {
    prefijo_r2: "cache/",
  },
} as const;

/** Prioridad de cada playbook (tabla de doc 12). */
export const PRIORIDAD_PLAYBOOK: Record<TipoPlaybook, "baja" | "media" | "alta" | "critica" | "maxima" | "serie"> = {
  robo_vehiculo: "alta",
  robo_telefono: "media",
  disparos: "critica",
  secuestro: "maxima",
  banda: "serie",
  robo_sin_urgencia: "baja",
  nino_perdido: "alta",
  otro: "media",
};
