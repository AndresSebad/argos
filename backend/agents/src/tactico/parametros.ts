// Parámetros del plan táctico. Los que el equipo puede querer cambiar viven en CONFIG.tactico
// (src/config.ts); los de abajo sin CONFIG son detalles internos del cálculo.

import { CONFIG } from "../config";

export const PARAMETROS = {
  /** POR DEFINIR D20: "matriz_r2" o "osrm". */
  fuente_tiempos: CONFIG.tactico.fuente_tiempos,
  clave_matriz: CONFIG.tactico.clave_matriz,
  velocidad_auto_kmh: CONFIG.tactico.velocidad_auto_kmh,
  isocronas_min: CONFIG.tactico.isocronas_min,
  max_rutas: CONFIG.tactico.max_rutas,

  /** POR DEFINIR D20 (CONFIG.tactico). */
  factor_via_auto: CONFIG.tactico.factor_via_auto,
  velocidad_via_kmh: CONFIG.tactico.velocidad_via_kmh,
  tortuosidad: CONFIG.tactico.tortuosidad,
  /**
   * Un tramo de la matriz más largo que línea recta × esto es un rodeo (vía de un sentido o
   * punto en la calzada contraria). Se acota a este valor y se dibuja en línea recta.
   */
  max_tortuosidad: CONFIG.tactico.max_tortuosidad,
  /** Una unidad en emergencia tarda esta fracción del tiempo normal de la matriz. */
  factor_unidad_emergencia: CONFIG.tactico.factor_unidad_emergencia,
  /** Velocidad para llegar desde un punto a la red troncal (calles locales), km/h. */
  velocidad_acceso_kmh: 30,
  /** Si el punto está más lejos que esto de la red, se usa el punto clave más cercano. */
  max_acceso_m: 2500,

  /** Cuántos minutos hacia adelante se buscan rutas probables. */
  horizonte_rutas_min: CONFIG.tactico.horizonte_rutas_min,
  /** Una ruta debe durar al menos esto para contar (descarta destinos pegados al inicio). */
  ruta_min_s: 60,
  /** Dos rutas son la misma si comparten más que esta fracción de su largo. */
  solape_max: 0.6,
  /** Temperatura del softmax de probabilidades (más bajo = más concentrado). */
  temperatura: 0.45,
  /** Peso de la dirección de huida en el puntaje de una ruta. */
  peso_direccion: 3,
  /** Peso de usar vías rápidas (autopista y avenida). */
  peso_vias_rapidas: 0.8,
  /** Peso de una señal que respalda la ruta (cerca de la ruta o por decisión de Jev). */
  peso_respaldo: 1,
  /** Una señal respalda una ruta si está a menos de esto de la polilínea. */
  respaldo_m: 250,

  /** Velocidad del auto estimada con dos avistamientos: se acota a este rango, km/h. */
  velocidad_min_kmh: 15,
  velocidad_max_kmh: 100,

  /** Radio mínimo de una isócrona: lo que el auto recorre por calles locales. */
  velocidad_calle_kmh: 25,
  /** Margen alrededor de cada punto alcanzable de una isócrona, metros. */
  margen_isocrona_m: 150,
  /** Tope del área alcanzable (minutos desde el último avistamiento). */
  max_minutos_area: 30,

  /** Margen mínimo (segundos) para proponer una intercepción. */
  margen_min_s: CONFIG.tactico.margen_min_s,
  /** No se proponen intercepciones a más de esto del momento actual. */
  horizonte_intercepcion_s: CONFIG.tactico.horizonte_intercepcion_s,
  /** Rutas con menos probabilidad que esto no generan tramos sin cobertura. */
  prob_min_tramo: CONFIG.tactico.prob_min_tramo,

  /** Roles que puede tomar cada fuerza (doc 12, "Roles según la fuerza"). */
  roles_por_fuerza: CONFIG.tactico.roles_por_fuerza,

  /**
   * Cobertura mínima sin PlanTurno: unidades municipales disponibles que se quedan en cada
   * comuna involucrada. Con PlanTurno, se queda una unidad por sector con daño esperado.
   */
  cobertura_sin_plan: CONFIG.tactico.cobertura_sin_plan,
} as const;
