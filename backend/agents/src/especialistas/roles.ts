// Roles de los especialistas: nombre visible, tarea, herramientas y pregunta por defecto.
// Dueño: playbook. Puro: sin bindings.
//
// El nombre del rol va en el nombre del Durable Object ("<incidente>--<rol>"): solo [a-z_].

import type { Incidente } from "../contrato";

export const ROLES_ESPECIALISTA = [
  "patente",
  "huida",
  "intercepcion",
  "serie",
  "ubicacion",
  "zona_busqueda",
  "triangulacion",
  "riesgo",
  "redes",
  "reventa",
  "patron",
  "sectores",
  "reunificacion",
  "contradictor",
] as const;
export type RolEspecialista = (typeof ROLES_ESPECIALISTA)[number];

/** Herramientas que puede usar un especialista (ver src/especialistas/herramientas.ts). */
export type NombreHerramienta =
  | "busqueda_dirigida"
  | "jev_noul"
  | "jev_choice"
  | "tiempo_viaje"
  | "registrar_hallazgo"
  | "pedir_especialista";

export interface DefinicionRol {
  rol: RolEspecialista;
  /** Nombre para mostrar en la ficha del caso. */
  nombre: string;
  /** Qué hace, en frases cortas. Va en el prompt de sistema. */
  tarea: string;
  herramientas: readonly NombreHerramienta[];
  /** Plazo por defecto (duración de Workflows). */
  plazo: string;
  /** Pregunta por defecto, si el playbook no da otra. */
  pregunta: (incidente: Incidente | null) => string;
}

const BASICAS = ["jev_noul", "registrar_hallazgo", "pedir_especialista"] as const;

function vehiculo(incidente: Incidente | null): string {
  const v = incidente?.vehiculo;
  if (!v) return "el vehículo";
  return [v.marca_modelo, v.color].filter(Boolean).join(" ") || "el vehículo";
}

export const ROLES: Record<RolEspecialista, DefinicionRol> = {
  patente: {
    rol: "patente",
    nombre: "Patente",
    tarea:
      "Busca la patente y la descripción del vehículo. Une las lecturas de patente de distintas señales. " +
      "Si hay dos patentes distintas, regístralo como contradicción.",
    herramientas: [...BASICAS, "busqueda_dirigida"],
    plazo: "2 minutes",
    pregunta: (i) => `¿Cuál es la patente y la descripción de ${vehiculo(i)}?`,
  },
  huida: {
    rol: "huida",
    nombre: "Huida",
    tarea:
      "Determina la dirección de huida y el último punto conocido, con su hora. " +
      "Usa tiempo_viaje para estimar dónde puede estar ahora.",
    herramientas: [...BASICAS, "busqueda_dirigida", "tiempo_viaje", "jev_choice"],
    plazo: "2 minutes",
    pregunta: (i) => `¿Hacia dónde huyó ${vehiculo(i)} y cuál es su último punto conocido?`,
  },
  intercepcion: {
    rol: "intercepcion",
    nombre: "Intercepción",
    tarea:
      "Revisa los puntos de intercepción del plan y qué unidad llega antes que el auto. " +
      "Compara tiempos con tiempo_viaje. No asignas unidades: solo informas.",
    herramientas: [...BASICAS, "tiempo_viaje"],
    plazo: "2 minutes",
    pregunta: () => "¿En qué puntos de la ruta probable una unidad llega antes que el auto?",
  },
  serie: {
    rol: "serie",
    nombre: "Serie",
    tarea:
      "Busca si este hecho se parece a otros de otras comunas: modus operandi, vehículo y horario. " +
      "Sin perfiles de personas: el foco es el hecho y el lugar.",
    herramientas: [...BASICAS, "busqueda_dirigida", "jev_choice"],
    plazo: "3 minutes",
    pregunta: () => "¿Este hecho es parte de una serie con otros incidentes recientes?",
  },
  ubicacion: {
    rol: "ubicacion",
    nombre: "Ubicación",
    tarea:
      "Determina la ubicación actual más probable con la última señal. " +
      "Si la víctima comparte la ubicación de su teléfono, úsala solo si está en el expediente.",
    herramientas: [...BASICAS, "busqueda_dirigida", "tiempo_viaje"],
    plazo: "2 minutes",
    pregunta: () => "¿Dónde está ahora lo buscado, según la última señal?",
  },
  zona_busqueda: {
    rol: "zona_busqueda",
    nombre: "Zona de búsqueda",
    tarea: "Acota la zona de búsqueda con el último avistamiento y el tiempo que pasó.",
    herramientas: [...BASICAS, "busqueda_dirigida", "tiempo_viaje"],
    plazo: "2 minutes",
    pregunta: () => "¿Cuál es la zona de búsqueda más acotada con lo que sabemos?",
  },
  triangulacion: {
    rol: "triangulacion",
    nombre: "Triangulación",
    tarea: "Une los reportes de disparos en un punto probable. Usa las coordenadas de las señales.",
    herramientas: [...BASICAS],
    plazo: "90 seconds",
    pregunta: () => "¿Desde qué punto se dispararon, según todos los reportes?",
  },
  riesgo: {
    rol: "riesgo",
    nombre: "Riesgo",
    tarea:
      "Evalúa el riesgo: arma, cantidad de disparos y unidades municipales cerca. " +
      "Si hay un arma, la seguridad municipal no interviene.",
    herramientas: [...BASICAS, "jev_choice"],
    plazo: "90 seconds",
    pregunta: () => "¿Qué riesgo hay para las unidades y para las personas en la zona?",
  },
  redes: {
    rol: "redes",
    nombre: "Redes",
    tarea:
      "Busca en X relatos del hecho en la zona con búsqueda dirigida. " +
      "Marca los ecos: copias del mismo relato son una sola fuente.",
    herramientas: [...BASICAS, "busqueda_dirigida"],
    plazo: "3 minutes",
    pregunta: () => "¿Qué relatos públicos en X hay sobre este hecho y cuáles son independientes?",
  },
  reventa: {
    rol: "reventa",
    nombre: "Reventa",
    tarea:
      "Busca coincidencias de reventa del objeto robado. " +
      "Todo resultado es para revisión humana: nunca es una alerta automática.",
    herramientas: [...BASICAS, "busqueda_dirigida"],
    plazo: "5 minutes",
    pregunta: () => "¿Hay avisos de reventa que calcen con el objeto robado? (para revisión humana)",
  },
  patron: {
    rol: "patron",
    nombre: "Patrón",
    tarea:
      "Busca el patrón de la serie: horario, tipo de lugar, vehículo y modus operandi. " +
      "Sin perfiles de personas.",
    herramientas: [...BASICAS, "busqueda_dirigida", "jev_choice"],
    plazo: "5 minutes",
    pregunta: () => "¿Qué patrón comparten los incidentes de la serie (horario, lugar, vehículo, modus operandi)?",
  },
  sectores: {
    rol: "sectores",
    nombre: "Sectores",
    tarea: "Divide el área de búsqueda en sectores y propone el orden de búsqueda. Registra el avance.",
    herramientas: [...BASICAS, "tiempo_viaje"],
    plazo: "2 minutes",
    pregunta: () => "¿En qué sectores dividimos la búsqueda y en qué orden?",
  },
  reunificacion: {
    rol: "reunificacion",
    nombre: "Reunificación",
    tarea:
      "Prepara la reunificación: punto de encuentro y qué verificar del adulto antes de la entrega. " +
      "No pidas ni registres datos personales.",
    herramientas: [...BASICAS],
    plazo: "2 minutes",
    pregunta: () => "¿Dónde se hace la entrega y qué se verifica antes?",
  },
  contradictor: {
    rol: "contradictor",
    nombre: "Contradictor",
    tarea:
      "Busca evidencia contra el plan y contra los datos del incidente: señales que no calzan, " +
      "datos que se contradicen y ecos que inflan la confianza. Tu trabajo es dudar.",
    herramientas: [...BASICAS, "busqueda_dirigida", "jev_choice"],
    plazo: "2 minutes",
    pregunta: () => "¿Qué evidencia contradice los datos del incidente o el plan?",
  },
};

/** true si el texto es un rol conocido. */
export function esRol(valor: string): valor is RolEspecialista {
  return (ROLES_ESPECIALISTA as readonly string[]).includes(valor);
}

/** Rol a partir de un texto libre ("Zona de búsqueda", "zona-busqueda"). Null si no calza. */
export function normalizarRol(valor: string): RolEspecialista | null {
  const limpio = valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/^especialista[:\s]*/, "")
    .replace(/\bde\b/g, " ")
    .replace(/[\s-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  if (esRol(limpio)) return limpio;
  const porNombre = ROLES_ESPECIALISTA.find(
    (r) =>
      ROLES[r].nombre
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase() === valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim(),
  );
  return porNombre ?? null;
}

/** Rol del actor de un especialista en la bitácora: "especialista:patente". */
export function rolActor(rol: string): string {
  return `especialista:${rol}`;
}

/** Prompt de sistema del especialista. Reglas comunes más la tarea del rol. */
export function promptSistema(rol: RolEspecialista, pregunta: string): string {
  const def = ROLES[rol];
  return [
    `Eres el especialista ${def.nombre} de un incidente en curso en Santiago de Chile.`,
    `Tu tarea: ${def.tarea}`,
    `Tu pregunta: ${pregunta}`,
    "Reglas:",
    "- Trabajas solo sobre este incidente.",
    "- Usa solo datos del expediente o de tus herramientas. No inventes.",
    "- Cada hallazgo cita su evidencia por ID (señales, consultas u otros hallazgos).",
    '- Si no sabes algo, dilo: usa el tipo "pregunta".',
    "- No escribas nombres de personas privadas, RUT ni teléfonos. No identifiques personas.",
    "- El foco es el lugar, el vehículo y el hecho.",
    "- No ordenas nada: el sistema propone y una persona decide.",
    "- Frases cortas, en español.",
  ].join("\n");
}
