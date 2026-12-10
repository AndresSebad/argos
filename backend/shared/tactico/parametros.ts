// Parámetros por defecto del motor táctico. Todos se pueden cambiar por argumento
// (opciones.parametros de planTactico); los que cambian salen en `supuestos`.
// D19, D20 y D26 están cerradas (docs/product/08-decisiones-abiertas.md).

import type { RolUnidad, TipoFuerza } from "./tipos";
import type { TipoVia } from "./troncal";

export interface Parametros {
  /** Velocidad media supuesta del auto que huye, km/h, si no se puede estimar. */
  velocidad_auto_kmh: number;
  /** Minutos de las isócronas de la zona de búsqueda. */
  isocronas_min: readonly number[];
  /** Rutas probables que se muestran. */
  max_rutas: number;

  /** D26: pesos del puntaje de rutas probables, σ y radio de candidatas. */
  pesos: { escape: number; direccion: number; historial: number };
  /** D26: σ de la actualización por señal, metros. */
  sigma_m: number;
  /** D26: radio de las salidas candidatas, metros. */
  radio_candidatas_m: number;

  /** D19: cuándo se suma una central vecina. */
  sumar_central: {
    /** Probabilidad mínima de las rutas que entran a la comuna. */
    prob_min: number;
    /** Minutos máximos del auto hasta el límite comunal. */
    minutos_al_limite: number;
    /** Carabineros se suma si hay arma. */
    carabineros_si_arma: boolean;
  };

  /** El auto que huye va más rápido en autopista y más lento en calle. */
  factor_via_auto: Record<TipoVia, number>;
  /** Último recurso sin ruta: velocidad de una unidad por tipo de vía, km/h. */
  velocidad_via_kmh: Record<TipoVia, number>;
  /** Último recurso sin ruta: largo real / largo en línea recta. */
  tortuosidad: number;
  /** Un tramo más largo que línea recta × esto es un rodeo (vía de un sentido): se acota. */
  max_tortuosidad: number;
  /**
   * Una unidad en emergencia tarda esta fracción del tiempo de Mapbox (perfil driving, sin
   * tráfico en vivo). Con 0,6 una patrulla va a ~40 km/h por avenida y ~60 km/h por autopista.
   */
  factor_unidad_emergencia: number;
  /**
   * El auto que huye va a la velocidad de Mapbox (driving, sin tráfico) × este factor en las
   * rutas probables. 1 = como un auto normal sin tráfico.
   */
  factor_velocidad_huida: number;
  /** Velocidad para llegar desde un punto a la red troncal (calles locales), km/h. */
  velocidad_acceso_kmh: number;
  /** Si el punto está más lejos que esto de la red, se usa el punto clave más cercano. */
  max_acceso_m: number;

  /** Minutos hacia adelante en que se buscan rutas probables. */
  horizonte_rutas_min: number;
  /** Una ruta debe durar al menos esto para contar, segundos. */
  ruta_min_s: number;
  /** Dos rutas son la misma si comparten más que esta fracción de su largo. */
  solape_max: number;
  /** Temperatura del softmax de probabilidades (más bajo = más concentrado). */
  temperatura: number;
  /** Peso de la dirección de huida en el puntaje actual de una ruta. */
  peso_direccion: number;
  /** Peso de usar vías rápidas (autopista y avenida). */
  peso_vias_rapidas: number;
  /** Peso de una señal que respalda la ruta. */
  peso_respaldo: number;
  /** Una señal respalda una ruta si está a menos de esto de la polilínea, metros. */
  respaldo_m: number;

  /** Velocidad del auto estimada con dos avistamientos: se acota a este rango, km/h. */
  velocidad_min_kmh: number;
  velocidad_max_kmh: number;

  /** Radio mínimo de una isócrona: lo que el auto recorre por calles locales, km/h. */
  velocidad_calle_kmh: number;
  /** Margen alrededor de cada punto alcanzable de una isócrona, metros. */
  margen_isocrona_m: number;
  /** Tope del área alcanzable, minutos desde el último avistamiento. */
  max_minutos_area: number;

  /** Margen mínimo (segundos) para proponer una intercepción. */
  margen_min_s: number;
  /** No se proponen intercepciones a más de esto del momento actual, segundos. */
  horizonte_intercepcion_s: number;
  /** Rutas con menos probabilidad que esto no generan tramos sin cobertura. */
  prob_min_tramo: number;
  /** Roles que puede tomar cada fuerza (doc 12, "Roles según la fuerza"). */
  roles_por_fuerza: Record<TipoFuerza, readonly RolUnidad[]>;
  /** Unidades municipales que se quedan en cada comuna si no hay plan de turno. */
  cobertura_sin_plan: number;
  /** Plazo para que la central decida una propuesta, segundos. */
  plazo_aprobacion_s: number;
}

export const PARAMETROS: Parametros = {
  velocidad_auto_kmh: 45,
  isocronas_min: [2, 5, 10],
  max_rutas: 3,

  pesos: { escape: 1.0, direccion: 1.5, historial: 0.5 },
  sigma_m: 400,
  radio_candidatas_m: 6000,

  sumar_central: { prob_min: 0.3, minutos_al_limite: 3, carabineros_si_arma: true },

  factor_via_auto: { autopista: 1.6, avenida: 1, calle: 0.7 },
  velocidad_via_kmh: { autopista: 70, avenida: 40, calle: 25 },
  tortuosidad: 1.35,
  max_tortuosidad: 2,
  factor_unidad_emergencia: 0.6,
  factor_velocidad_huida: 1,
  velocidad_acceso_kmh: 30,
  max_acceso_m: 2500,

  horizonte_rutas_min: 10,
  ruta_min_s: 60,
  solape_max: 0.6,
  temperatura: 0.45,
  peso_direccion: 3,
  peso_vias_rapidas: 0.8,
  peso_respaldo: 1,
  respaldo_m: 250,

  velocidad_min_kmh: 15,
  velocidad_max_kmh: 100,

  velocidad_calle_kmh: 25,
  margen_isocrona_m: 150,
  max_minutos_area: 30,

  margen_min_s: 30,
  horizonte_intercepcion_s: 8 * 60,
  prob_min_tramo: 0.15,
  roles_por_fuerza: {
    carabineros: ["interceptar"],
    seguridad_municipal: ["seguir", "observar"],
    pdi: [],
  },
  cobertura_sin_plan: 1,
  plazo_aprobacion_s: 180,
};

/** Cambios parciales a los parámetros (los objetos anidados también se pueden dar a medias). */
export type CambiosParametros = Partial<Omit<Parametros, "pesos" | "sumar_central">> & {
  pesos?: Partial<Parametros["pesos"]>;
  sumar_central?: Partial<Parametros["sumar_central"]>;
};

/** Parámetros por defecto con los cambios dados. */
export function conParametros(cambios: CambiosParametros = {}): Parametros {
  // Un campo en undefined no pisa el valor por defecto.
  const dados = Object.fromEntries(Object.entries(cambios).filter(([, v]) => v !== undefined)) as CambiosParametros;
  return {
    ...PARAMETROS,
    ...dados,
    pesos: { ...PARAMETROS.pesos, ...cambios.pesos },
    sumar_central: { ...PARAMETROS.sumar_central, ...cambios.sumar_central },
  };
}
