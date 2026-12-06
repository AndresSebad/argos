// Respuestas de hack-agents con la forma del contrato (backend/agents/src/contrato.ts), para el
// caso de demo Las Condes → Vitacura. Todo es simulado.
import type {
  EstadoCiudad,
  Evento,
  Propuesta,
  ResumenIncidente,
  VistaIncidente,
} from "../../src/agentes_cliente";

export const NOMBRES = { "13114": "Las Condes", "13132": "Vitacura", "13115": "Lo Barnechea", "13123": "Providencia" };

const agente = (rol: string) => ({ tipo: "agente" as const, rol, central: null, autonomia: "solo" });

export const RESUMEN: ResumenIncidente = {
  id: "inc_portonazo1",
  version: 4,
  estado: "abierto",
  tipo: "robo_vehiculo",
  gravedad: 4,
  prioridad: "critica",
  arma: true,
  vehiculo: { marca_modelo: "sedán", color: "gris", patente: "ABCD12", descripcion: "sedán gris patente ABCD12" },
  comuna_actual: "13132",
  lat: -33.39,
  lon: -70.58,
  ruta_probable: null,
  ultima_senal_en: "2026-12-06T21:07:00-03:00",
  centrales: ["municipal-13114", "municipal-13132", "carabineros"],
  unidades_pedidas: ["vit-m2"],
  origen: "llamada",
  fuentes_independientes: 2,
  simulada: true,
};

const OTRO: ResumenIncidente = {
  ...RESUMEN,
  id: "inc_telefono22",
  tipo: "robo_telefono",
  prioridad: "media",
  comuna_actual: "13123",
  vehiculo: null,
  arma: false,
  centrales: ["municipal-13123"],
  simulada: false,
};

export const PROPUESTA: Propuesta = {
  id: "pro_cortekennedy",
  incidente_id: RESUMEN.id,
  central: "municipal-13132",
  unidad: "vit-m2",
  rol: "interceptar",
  destino: { lat: -33.39, lon: -70.59, nombre: "Kennedy con Padre Hurtado" },
  ruta: [
    [-70.58, -33.39],
    [-70.59, -33.39],
  ],
  eta: 120,
  margen: 40,
  motivo: "Llega 40 s antes que el auto. Llamar al +56 9 1234 5678 del testigo.",
  evidencia: ["sen_llamada1"],
  accion: "unidad.despachar",
  autonomia: "aprobacion",
  estado: "pendiente",
  version_plan: 1,
  creada_en: "2026-12-06T21:06:00-03:00",
  vence_en: "2026-12-06T21:08:00-03:00",
  simulada: true,
};

export const CIUDAD: EstadoCiudad = {
  incidentes_activos: [OTRO, RESUMEN],
  unidades: [
    { id: "vit-m2", fuerza: "seguridad_municipal", central: "municipal-13132", comuna: "13132", lat: -33.39, lon: -70.58, estado: "disponible", actualizada_en: "2026-12-06T21:06:00-03:00", simulada: true },
    { id: "lc-c1", fuerza: "seguridad_municipal", central: "municipal-13114", comuna: "13114", lat: -33.41, lon: -70.56, estado: "en_ruta", actualizada_en: "2026-12-06T21:06:00-03:00", simulada: true },
  ],
  vigias: [
    { comuna: "13123", senales_ultima_hora: 1, alertas_activas: [], actualizado_en: "2026-12-06T21:06:00-03:00" },
    {
      comuna: "13114",
      senales_ultima_hora: 5,
      alertas_activas: [
        { id: "ale_1", comuna: "13114", regla: "concentracion", sector: null, tipo: "robo_vehiculo", senales: ["s1", "s2"], texto: "3 portonazos en 1 hora", emitida_en: "2026-12-06T21:05:00-03:00", simulada: true },
      ],
      actualizado_en: "2026-12-06T21:06:00-03:00",
    },
  ],
  series: [],
  actualizado_en: "2026-12-06T21:07:00-03:00",
};

export const INDICE: ResumenIncidente[] = [RESUMEN, OTRO];

export const VISTA: VistaIncidente = {
  incidente: {
    id: RESUMEN.id,
    version: 4,
    estado: "abierto",
    tipo: "robo_vehiculo",
    gravedad: 4,
    prioridad: "critica",
    arma: true,
    vehiculo: RESUMEN.vehiculo,
    huida: { direccion: "poniente", punto: "por Kennedy", lat: -33.39, lon: -70.58, hora: "2026-12-06T21:05:00-03:00" },
    comuna_actual: "13132",
    ruta_probable: null,
    senales: ["sen_llamada1", "sen_x1"],
    procedencia: { tipo: ["sen_llamada1"], vehiculo: ["sen_llamada1", "hal_1"] },
    centrales: [
      { central: "municipal-13114", motivo: "Origen del hecho", sumada_en: "2026-12-06T21:04:30-03:00", no_confirmado: false, unidades: [] },
      { central: "municipal-13132", motivo: "La ruta cruza a Vitacura", sumada_en: "2026-12-06T21:06:00-03:00", no_confirmado: true, unidades: ["vit-m2"] },
    ],
    origen: "llamada",
    fuentes_independientes: 2,
    abierto_en: "2026-12-06T21:04:00-03:00",
    actualizado_en: "2026-12-06T21:07:00-03:00",
    cerrado_en: null,
    playbook_id: "pla_1",
    simulada: true,
  },
  senales: [
    { id: "sen_llamada1", puerta: "llamada", fuente: "llamada central Las Condes", url: null, extracto: "Me robaron el auto, RUT 12.345.678-9", comuna: "13114", comunas_posibles: [], lat: -33.41, lon: -70.56, ocurrio_en: "2026-12-06T21:04:00-03:00", recibida_en: "2026-12-06T21:04:10-03:00", confianza: 0.9, fuente_raiz: "llamada", simulada: true },
    { id: "sen_x1", puerta: "monitoreo", fuente: "x", url: "https://x.com/i/status/1", extracto: "Portonazo en Kennedy", comuna: "13114", comunas_posibles: [], lat: null, lon: null, ocurrio_en: null, recibida_en: "2026-12-06T21:06:00-03:00", confianza: 0.6, fuente_raiz: "x:@vecino", simulada: true },
  ],
  plan: null,
  propuestas: [PROPUESTA],
  decisiones: [],
  hallazgos: [
    { id: "hal_1", incidente_id: RESUMEN.id, especialista: "patente", tipo: "dato", texto: "El auto calza con un encargo", evidencia: ["sen_x1"], confianza: 0.7, creado_en: "2026-12-06T21:06:30-03:00", simulada: true },
  ],
  mensajes: [],
  avisos: [],
  sin_cobertura: [],
  especialistas: [],
  ultimo_seq: 3,
  t: "2026-12-06T21:07:00-03:00",
  audiencia: "municipal-13132",
  puede_confirmar: [PROPUESTA.id],
};

export const EVENTOS: Evento[] = [
  { id: "evt_1", seq: 1, t: "2026-12-06T21:04:00-03:00", tipo: "incidente.abierto", incidente_id: RESUMEN.id, actor: agente("orquestador"), payload: { tipo: "robo_vehiculo", comuna_actual: "13114", prioridad: "critica" } },
  { id: "evt_2", seq: 2, t: "2026-12-06T21:05:30-03:00", tipo: "limite.cruzado", incidente_id: RESUMEN.id, actor: agente("tactico"), payload: { desde: "13114", hacia: "13132", lat: 0, lon: 0, hora: "" } },
  { id: "evt_3", seq: 3, t: "2026-12-06T21:06:00-03:00", tipo: "propuesta.creada", incidente_id: RESUMEN.id, actor: agente("playbook"), payload: PROPUESTA },
  { id: "evt_4", seq: 4, t: "2026-12-06T21:06:10-03:00", tipo: "propuesta.creada", incidente_id: RESUMEN.id, actor: agente("playbook"), payload: { ...PROPUESTA, id: "pro_otra", central: "carabineros" } },
];
