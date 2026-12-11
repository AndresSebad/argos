// Umbrales y parámetros del orquestador. Los valores marcados "POR DEFINIR Dnn" son
// provisionales: la decisión está abierta en docs/product/08-decisiones-abiertas.md.
// No los fijes en la lógica: léelos de aquí, para cambiarlos en un solo lugar.

import type { CentralId, CodigoComuna, Comuna, RolUnidad, TipoFuerza, TipoIncidente, TipoPlaybook } from "./contrato";
import type { TipoVia } from "./tactico";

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
    /** D18 (cerrada): minutos máximos desde la última señal del incidente. */
    ventana_min: 20,
    /**
     * D18 (cerrada): distancia máxima, en metros, al punto donde estaría el auto en alguna ruta
     * probable a la hora de la señal. Es 3σ, con σ = 400 m (D26). Sin rutas, se mide al último
     * punto conocido con el mismo umbral.
     */
    distancia_m: 3 * 400,
    /**
     * Velocidad del auto en km/h para ubicarlo en una ruta que no trae su duración. Es la misma
     * velocidad supuesta del plan táctico (CONFIG.tactico.velocidad_auto_kmh).
     */
    velocidad_ruta_kmh: 45,
    /** Provisional: si la regla no decide, Jev une cuando P(mismo hecho) >= este valor. */
    jev_mismo_hecho: 0.6,
  },

  /**
   * Umbrales de Jev por nivel de autonomía (D16, cerrada). Con la P de Jev del incidente:
   * - >= aviso_automatico: el sistema avisa y suma centrales solo, marcado "no confirmado"
   *   (además exige una llamada o 2 fuentes independientes, doc 12);
   * - entre preguntar_operador y aviso_automatico: queda como señal y no avisa solo;
   * - bajo preguntar_operador: revisión humana.
   * Mover, cortar o cerrar siempre espera a la central (src/supervisor.ts).
   */
  autonomia: {
    /** Provisional: P(hecho delictual) mínima para guardar un ítem como señal (ingesta). */
    hecho_delictual: 0.5,
    /** Provisional: P mínima para abrir un incidente con 2 fuentes independientes. */
    abrir_incidente: 0.7,
    /** D16: P mínima para avisar y sumar centrales sin pedir permiso ("no confirmado"). */
    aviso_automatico: 0.8,
    /** D16: P(arma) mínima para que el arma cuente: suma a Carabineros y le avisa. */
    aviso_arma: 0.8,
    /**
     * D16: bajo esta P, revisión humana. El supervisor deja cada aviso y cada suma a una persona.
     * El vigía tampoco le pregunta al operador por una señal suelta bajo esta P: la señal espera
     * otra fuente.
     */
    preguntar_operador: 0.5,
    /** Fuentes independientes que permiten avisos automáticos sin llamada (doc 12, cerrado). */
    fuentes_para_aviso: 2,
    /**
     * D32 (cerrada): modo por acción. "automatico_con_veto": el sistema ejecuta solo tras la
     * ventana de veto (`veto_s`); "aprobacion": espera al operador como antes. Sin excepciones:
     * arma, otra central o confianza no cambian el modo.
     */
    modo_por_accion: {
      "unidad.despachar": "automatico_con_veto",
      "ruta.cortar": "automatico_con_veto",
      "incidente.cerrar": "aprobacion",
    } as Record<string, "automatico_con_veto" | "aprobacion">,
    /**
     * D32: segundos de la ventana de veto. 0 (desde el 07-12-2026): Argos despacha y corta solo,
     * sin esperar a nadie; la persona supervisa y cierra el caso. Con más de 0 vuelve la ventana
     * en que el operador puede frenar o cambiar.
     */
    veto_s: 0 as number,
    /**
     * Cuando llega la patrulla mandada con asignar_patrulla (misión que resuelve), el sistema
     * cierra solo el incidente del orquestador de esa llamada y la patrulla sigue su ronda. Pedido
     * del equipo (2026-12-06); cambia D32 en «cerrar sigue siendo del operador». false: vuelve a
     * esperar al operador.
     */
    cerrar_al_llegar_patrulla: true,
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
    /**
     * Velocidad media supuesta del auto que huye, km/h, si una ruta no trae tiempos de Mapbox
     * (provisional, ligado a D20). Con tiempos, manda factor_velocidad_huida.
     */
    velocidad_auto_kmh: 70,
    /**
     * Velocidades de una persecución (POR DEFINIR D20, configurable). Quien huye de un portonazo
     * no maneja como el tráfico normal: va a la velocidad de Mapbox sin tráfico × este factor.
     * En la ruta de la demo, Mapbox da ~50 km/h de promedio (con el retorno); × 1,6 son ~80 km/h,
     * más rápido en Kennedy y Costanera y más lento en las calles. Las patrullas en emergencia
     * (Carabineros y Seguridad Ciudadana por igual) van a Mapbox / factor_unidad_emergencia del
     * motor (0,6, unas 1,67 veces): parejo con el auto, como en una persecución real.
     */
    factor_velocidad_huida: 1.6,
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
    /**
     * Con un arma, ¿la seguridad municipal solo sigue u observa? Por ahora no (decisión del
     * equipo): Seguridad Ciudadana también corta el paso y detiene, haya arma o no. Con true
     * vuelve la regla anterior (solo Carabineros intercepta) en el motor, el playbook, el
     * supervisor y los mensajes.
     */
    arma_restringe_municipal: false as boolean,
    /** Roles con arma posible. Sin arma (o sin arma_restringe_municipal), todas pueden además interceptar. */
    roles_por_fuerza: {
      carabineros: ["interceptar"],
      seguridad_municipal: ["seguir", "observar"],
      pdi: [],
    } as Record<TipoFuerza, RolUnidad[]>,
  },

  /**
   * Historial de hechos (#26): la tabla `hechos` de D1 (prensa y redes, la llena ingest) para el
   * término historial del motor (D26) y la capa de puntos calientes de la vista del caso.
   * Solo hechos con un punto propio: precisión mejor que "comuna" (el centro de la comuna no dice
   * dónde pasó). Valores provisionales, configurables.
   */
  historial: {
    /** Días hacia atrás desde la hora del origen. Igual que historial_dias del motor de rutas. */
    dias: 30,
    /** Radio de lectura alrededor del origen, m: radio de candidatas (6 km, D26) + 300 m del historial. */
    radio_m: 6300,
    /** Filas máximas que se leen de D1 por consulta. */
    max_filas: 500,
    /** Puntos máximos (agrupados por coordenada) de la capa del caso. Mantiene la vista liviana. */
    max_puntos_caso: 40,
    /** Decimales de las coordenadas de la capa: 3 (~100 m), la precisión con que ingest las guarda. */
    decimales: 3,
    /** Segundos que se reusa una lectura de D1 en el mismo isolate (la web pide el caso cada 5 s). */
    cache_s: 300,
    /** Tipos de `hechos` que no son delitos: no van al historial ni a la capa. */
    no_delitos: ["accidente-vial", "accidente-grave", "incendio"] as readonly string[],
    /**
     * Provisional: tipos de `hechos` "parecidos" a cada tipo de incidente, los que cuentan para el
     * término historial. Un tipo sin entrada usa todos los delitos. La capa del caso muestra todos.
     */
    tipos_por_incidente: {
      robo_vehiculo: ["robo-vehiculo", "robo-violento", "persecucion", "receptacion"],
      robo_telefono: ["robo-sorpresa", "robo-violento", "hurto"],
      disparos: ["disparos", "armas", "homicidio", "lesiones"],
      secuestro: ["secuestro", "robo-violento", "robo-vehiculo"],
    } as Partial<Record<TipoIncidente, readonly string[]>>,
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

  /**
   * Playbook (PlaybookWorkflow). Valores provisionales. Estas esperas son tiempo real también
   * en un incidente simulado: en replay los especialistas responden al momento (respaldo
   * determinista), así que la revisión de hallazgos no frena la demo.
   */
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

  /**
   * Aprobaciones de una persona (waitForApproval). Valor provisional, sin decisión registrada.
   * En un incidente simulado el plazo cuenta en la hora del escenario (D22): ver
   * CONFIG.replay.plazo_real_simulado.
   */
  aprobacion: {
    /** Plazo para decidir una propuesta. Al vencer se propone escalar a Carabineros. */
    plazo: "3 minutes" as const,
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
    /** Tokens de salida máximos por llamada. Incluye el razonamiento de Inkling (~700 en "max"). */
    max_tokens_salida: 8000,
    /** Tokens totales (entrada + salida) por agente o por llamada de voz. */
    max_tokens_total: 40000,
    /** Reintentos si la salida no es JSON válido. */
    reintentos: 1,
    temperatura: 0,
    /**
     * Razonamiento de Inkling para especialistas y contradictor: "max" (créditos ilimitados; medido
     * ~2,8 s contra ~1,5 s en "low"). El copiloto de la llamada usa "low": su salida es de 600 tokens.
     */
    reasoning_effort: "max" as "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max",
    timeout_ms: 30000,
    /** Pedir response_format json_object. Depende del proveedor; si falla, solo prompt. */
    usar_response_format: false,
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
      /** Señales por hora y tipo si no hay historia ni datos de Carabineros. */
      defecto_por_hora: 1,
      /** Señales esperadas por cada caso de Carabineros (casos por semana, no posts). */
      senales_por_caso: 0.1,
      /** Semanas de Carabineros que se promedian. */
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
    /**
     * D22 (cerrada): el replay no tiene reloj ni velocidad. Avanza evento a evento con
     * ReplayRunner.avanzar(hasta?). Prefijo de los escenarios en R2.
     */
    prefijo_escenarios: "escenarios/",
    /** Segundos simulados entre el último segmento de una llamada y su cierre. */
    cierre_llamada_s: 10,
    /**
     * Si la propuesta todavía no llega a la bandeja (el playbook la está armando), avanzar()
     * reintenta la decisión. Después la salta y lo dice.
     */
    reintentos_decision: 12,
    /** Espera real entre reintentos de una decisión, en milisegundos. */
    espera_reintento_ms: 1500,
    /**
     * Plazo real de una aprobación en un incidente simulado. El plazo que cuenta es el del
     * escenario (Propuesta.vence_en): IncidenteAgent la vence cuando la hora del escenario lo
     * pasa. Este es solo el tope real del waitForEvent del playbook.
     */
    plazo_real_simulado: "24 hours" as const,
    /**
     * Correr el replay con MODO "vivo". Apagado: la demo reinicia lo simulado en todas las
     * centrales y decide propuestas con un operador de guion, así que no se mezcla con lo real.
     */
    permitir_en_vivo: false,
    /** Minutos que una unidad del replay sigue en la lista después de su última actualización. */
    unidades_vigentes_min: 30,
  },

  /**
   * Criminal simulado del mundo vivo (D29, D30; #39). La verdad vive solo en MundoAgent: la ruta
   * sorteada nunca va al motor, al incidente ni al panel.
   */
  criminal: {
    /** D30: la ruta más probable queda en ≤ 1 − desvio_minimo; el exceso se reparte por peso. */
    desvio_minimo: 0.2,
    /** En cada cruce donde otra ruta probable se separa, probabilidad de cambiarse a ella. */
    prob_cambio_en_cruce: 0.1,
    /** Un móvil a esta distancia o menos del auto lo ve: emite una señal "terreno". */
    radio_avistamiento_m: 150,
    /** Un móvil con misión confirmada que espera en su punto a esta distancia o menos de la ruta lo atrapa cuando el auto llega. */
    radio_atrapado_m: 80,
    /** Más lejos que esto del origen, el auto escapó. */
    radio_escape_m: 8000,
    /**
     * Segundos desde la llamada (en tiempo de la persecución, ver `ritmo`) sin que un móvil lo
     * alcance: se pierde el rastro y escapó. En vivo, la ruta de Mapbox al poniente desde Kennedy
     * con Manquehue primero va ~950 m al oriente a retornar: el auto pasa por Kennedy con Vespucio
     * a los ~3,7 km (~170 s a ~80 km/h). Es un tope: casi siempre termina antes la ruta. A ritmo
     * 3, 420 s son ~2 min 20 s reales. La captura no tiene mínimo: llega cuando el auto alcanza
     * a la patrulla que ya espera en su punto.
     */
    max_persecucion_s: 420,
    /**
     * Velocidad del auto que huye si su ruta no trae duración, km/h. Con duración, manda
     * velocidad_desde_ruta.
     */
    velocidad_auto_kmh: 70,
    /**
     * true: el auto va al ritmo que el motor le estima a su ruta (largo / duración: Mapbox ×
     * CONFIG.tactico.factor_velocidad_huida), dentro de [velocidad_min_kmh, velocidad_max_kmh].
     * Es la misma velocidad con que el plan lo espera en cada punto: el plan no ve la ruta, pero
     * sí sabe a qué ritmo huye un auto.
     */
    velocidad_desde_ruta: true,
    velocidad_min_kmh: 30,
    velocidad_max_kmh: 110,
    /**
     * Ritmo de la persecución: el auto y las patrullas despachadas se mueven `ritmo` veces más
     * rápido que el reloj real, para que la demo dure ~1 min y no ~4. El plan se calcula en
     * tiempo real; como ambos se aceleran igual, quien llega antes en el plan llega antes en el
     * mapa. max_persecucion_s se mide en tiempo de la persecución. 1 = tiempo real.
     */
    ritmo: 2,
    /** Segundos entre revisiones mientras haya un criminal activo (sin crimen, el DO duerme). */
    revision_s: 4,
    /**
     * Segundos que la unidad que capturó se queda en la escena antes de volver sola a su ronda,
     * con aviso en la bitácora. El operador puede liberarla antes. null: solo el operador la
     * libera (como antes).
     */
    escena_s: 20 as number | null,
    /**
     * Cámaras fijas de televigilancia (src/mundo/camaras.ts). Si el auto pasa a ≤ radio_m de una,
     * entra una señal "camara" con el punto de la cámara y la hora en que pasó. Es un
     * avistamiento firme: el plan concentra la probabilidad en la ruta que pasa por ahí (o
     * re-ancla las rutas) y, si cambia la ruta principal, propone el re-objetivo (#43). Entre
     * cámaras no hay rastro: el sistema sigue sin ver la ruta sorteada (D30).
     */
    /**
     * Unidad de contacto: la que se topa con el auto (a ≤ radio_avistamiento_m) y no está cortando
     * más adelante pasa a seguirlo por su misma calle, `atras_m` detrás. Una a la vez. Mientras lo
     * sigue avisa dónde va cada `senal_cada_s` segundos (reloj real). No lo detiene: eso lo decide
     * la captura.
     *
     * `perdida`: la patrulla puede perderlo de vista (tráfico, un semáforo, una maniobra). Por
     * minuto de seguimiento, `prob_por_min`; si el auto dobla en un cruce (cambia de ruta), además
     * `prob_en_giro`. Al perderlo avisa por radio: el último punto es donde lo vio `atras_s`
     * segundos antes del aviso. Vuelve a su ronda y no lo retoma (otra unidad sí puede).
     * Calibrado con California 2023 (docs/product/13-persecucion-y-captura.md): 16 % de las
     * persecuciones termina porque el auto evadió a la policía, y casi todas duran menos de 5 min.
     * Con 0,1/min y 0,25 por giro, en 3 min se pierde ~27 % sin giro y ~45 % con uno.
     * [POR DEFINIR] no hay cifra chilena; la cartilla (OG 3376) manda suspender si se pierde.
     */
    contacto: {
      activo: true as boolean,
      atras_m: 60,
      senal_cada_s: 6,
      /** `buscar_min`: tras perderlo, la unidad busca en la zona del último punto antes de volver. */
      perdida: { activo: true as boolean, prob_por_min: 0.1, prob_en_giro: 0.25, atras_s: 4, buscar_min: 3 },
      /**
       * Apoyo: una segunda unidad que se topa con el auto mientras otra lo sigue se suma detrás de
       * ella (a 2 × atras_m). Es lo habitual: una o dos unidades persiguen y las demás cortan. Si la
       * primera lo pierde, el apoyo lo sigue teniendo y toma el contacto.
       */
      apoyo: { activo: true as boolean },
      /**
       * Corte pasado: si el auto ya pasó por el punto de una unidad que iba a cortarlo (y la que lo
       * sigue lo informa), esa unidad deja el corte y vuelve a su ronda; el plan la puede volver a
       * usar. `margen_m`: cuánto más allá del punto tiene que ir el auto.
       */
      corte_pasado: { activo: true as boolean, margen_m: 150 },
      /**
       * Tras un corte que ya no sirve (el auto pasó por su punto, o pasó frente a ella sin que lo
       * detuviera y otra ya lo sigue), en orden (src/mundo/recorte.ts): otro corte más adelante del
       * plan si llega con `margen_min_s` de ventaja; si no, apoyo si lo sigue una sola unidad y esta
       * queda a menos de `apoyo_m` del auto; si no, vuelve a su ronda. `punto_igual_m`: un punto a
       * menos de esto de otro corte (o del que deja) cuenta como el mismo.
       */
      tras_corte: { activo: true as boolean, margen_min_s: 15, apoyo_m: 500, punto_igual_m: 150 },
    },
    /**
     * Intento de detención (src/criminal/detencion.ts): toparse con el auto no es atraparlo.
     * Calibrado con tasas públicas de detención en persecuciones (justificación y fuentes en
     * docs/product/13-persecucion-y-captura.md). Con `activo` false, vuelve la captura segura: el
     * auto que llega al punto donde espera una patrulla queda atrapado.
     */
    detencion: {
      activo: true as boolean,
      /**
       * Patrulla apostada en el punto, sin nadie detrás. No bloquea con el móvil (prohibido, OG 3376
       * de Carabineros): lo detiene solo si el auto se frena ahí (taco, semáforo, maniobra).
       */
      base_corte: 0.1,
      /**
       * Con la unidad de contacto detrás, a ≤ encajonado_m: el auto queda encerrado entre las dos.
       * Bajo a propósito: en la prensa chilena casi ninguna persecución termina así (una de 35) y
       * en California la detención forzada es el 3 % (ver `eventos`, que es donde termina la
       * mayoría).
       */
      base_encajonado: 0.25,
      encajonado_m: 250,
      /** Cada patrulla más en el mismo punto (a ≤ mismo_punto_m). */
      bono_por_unidad: 0.1,
      mismo_punto_m: 120,
      prob_max: 0.95,
      /** A esta velocidad o más no se embiste: la probabilidad se multiplica por factor_velocidad_alta. */
      velocidad_alta_kmh: 90,
      factor_velocidad_alta: 0.6,
      /** Riesgo para terceros según el entorno (multiplica la probabilidad). */
      factor_entorno: { avenida_dia: 0.4, avenida_noche: 0.8, autopista: 0.7, calle: 1 },
      /** Una vía de la red troncal a ≤ esto define el entorno; si no, calle residencial. */
      radio_via_m: 120,
      /** Horas «de día» en Santiago (más gente en la calle). */
      dia_desde_h: 7,
      dia_hasta_h: 21,
    },
    /**
     * Cómo termina de verdad (src/criminal/eventos.ts): en cada revisión el auto puede chocar,
     * quedar en panne o los ocupantes bajarse y huir a pie. Tasas por minuto de persecución con el
     * auto presionado (una unidad del caso a ≤ radio_presion_m). Calibración en
     * docs/product/13-persecucion-y-captura.md: prensa chilena (choque 66 %, a pie 23 %) y
     * California 2023 (detención tras choque 88 %, a pie 70 %, panne 95 %).
     */
    eventos: {
      activo: true as boolean,
      tasa_min: { choque: 0.15, a_pie: 0.07, panne: 0.012 },
      /** Sin nadie del caso cerca, el conductor baja el ritmo y se mezcla: menos choques y bajadas. */
      factor_sin_presion: 0.25,
      radio_presion_m: 400,
      factor_entorno_choque: { avenida_dia: 1.3, avenida_noche: 0.9, autopista: 1, calle: 0.8 },
      velocidad_alta_kmh: 90,
      factor_velocidad_alta_choque: 1.5,
      /** Unidades del caso a esta distancia o menos llegan en el primer minuto tras el evento. */
      radio_respuesta_m: 500,
      /**
       * Probabilidad de detenerlos tras el evento según cuántas unidades del caso estén a mano
       * (0, 1, 2, 3 o más). Sin nadie cerca, escapan.
       */
      prob_detencion: {
        choque: [0, 0.8, 0.88, 0.93],
        a_pie: [0, 0.45, 0.7, 0.85],
        panne: [0, 0.85, 0.92, 0.95],
      },
    },
    camaras: {
      activo: true,
      radio_m: 40,
    },
    /**
     * Semilla de la demo: el auto toma la ruta cubierta. null = sorteo por crimen (D30). En
     * Kennedy con Manquehue al poniente da R3 (5,7 km), sin cambio en cruces: R1 (1 km) termina
     * antes de que llegue una patrulla.
     */
    semilla: 36 as number | null,
  },

  /**
   * Agentes de IA en los flujos (T33, #51). El agente propone o comenta; la regla y Jev deciden
   * y la persona confirma. Sin respuesta válida, cada flujo sigue con su regla determinista.
   * Apagado = el flujo queda igual que antes del cableo.
   */
  agentes_ia: {
    /** Vigía (T29): segunda opinión con texto en la banda "señal" de Jev (D16, 0,5 a 0,8). */
    vigia: true,
    /** Unión (T30): narrativa (`justificacion`) cuando Jev desempata la unión. */
    union: true,
    /**
     * Asignación (T31): ajustes del agente como propuestas extra con aprobación. Apagado para
     * la demo: suma propuestas a la bandeja de las centrales.
     */
    asignacion: false,
    /**
     * Rutas (T28): el agente ajusta la distribución de rutas probables del plan. Apagado para
     * la demo: cambia las probabilidades, la zona y la intercepción del plan.
     */
    rutas: false,
    /** Razonamiento en el camino caliente (vigía, unión, plan): rápido. */
    razonamiento: "low" as "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max",
    /** Tope de cada llamada en el camino caliente, en ms. Después, la regla determinista. */
    timeout_ms: 8000,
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
