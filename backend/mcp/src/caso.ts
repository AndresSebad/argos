// Estado del caso para `estado_caso` (#23): con un escenario y una hora, todo lo que el panel del
// caso necesita para dibujarlo (#24). Sin estado: se calcula cada vez desde el escenario, con el
// mismo planTactico de argos-agents (rutas probables con geometría, zona por isócronas, D19 e
// intercepción). Las señales son los eventos del escenario hasta esa hora.
//
// Lleva TAMBIÉN todo lo que devolvía `replay_incidente` (escenario, incidentes, ruta del corredor):
// el panel de hoy (ui/caso.ts) lo sigue leyendo igual. Lo nuevo va al lado: rutas, zona, patrullas,
// propuestas, intercepciones, tramos sin cobertura, centrales a sumar y bitácora.
//
// El expediente vivo del orquestador (mundo vivo D22, D27–D30, con decisiones y patrullas en ronda)
// NO está aquí: es `ver_incidente` y `patrullas`, que hablan con argos-agents. Todo es SIMULADO.

import { comunaDe, nombreComuna, planTactico, type ClienteRutas, crearClienteRutas } from "../../shared/tactico";
import { normalizar, DatoNoEncontrado } from "./datos";
import {
  aMotor,
  conEfecto,
  CONFIANZA_SENAL,
  direccionDe,
  isoDe,
  nombreCentral,
  senalesAlMotor,
  type SenalEntrada,
  type TipoSenal,
} from "./durante";
import { CENTRALES, ESCENARIO, EVENTOS, UNIDADES, lugarPorId, type EventoReplay } from "./escenario";
import { estadoReplay, HORAS_REPLAY } from "./replay";
import { FUENTE_PLAN_TURNO, PERIODO_PLAN_TURNO, TEXTO_PLAN_TURNO } from "./plan_turno";

/** Escenarios disponibles (hoy uno: el de T02, #15). */
export const ESCENARIOS = [{ id: ESCENARIO.id, nombre: ESCENARIO.nombre }];

/** Tipo de evento del escenario → tipo de señal del motor. */
const TIPO_DE_EVENTO: Record<EventoReplay["tipo"], TipoSenal> = {
  llamada: "llamada",
  red_social: "red_social",
  posicion: "camara",
};

/** Escenario por id o parte del nombre ("las condes", "portonazo"). Sin entrada, el único. */
export function resolverEscenario(entrada?: string): (typeof ESCENARIOS)[number] {
  if (!entrada?.trim()) return ESCENARIOS[0];
  const e = normalizar(entrada).replace(/-/g, " ");
  const palabras = e.split(" ").filter((p) => p.length >= 3);
  const encontrados = ESCENARIOS.filter((x) => {
    const t = normalizar(`${x.id.replace(/-/g, " ")} ${x.nombre} ${ESCENARIO.descripcion}`);
    return t.includes(e) || (palabras.length > 0 && palabras.every((p) => t.includes(p)));
  });
  if (encontrados.length === 1) return encontrados[0];
  throw new DatoNoEncontrado(
    `${encontrados.length ? "Varios escenarios coinciden" : `No conozco el escenario "${entrada}"`}. Escenarios: ${ESCENARIOS.map((x) => `${x.id} (${x.nombre})`).join("; ")}.`,
  );
}

function aMinutos(hora: string): number {
  const [h, m] = hora.split(":").map(Number);
  return h * 60 + m;
}

/** Nombre legible de una central del motor ("municipal-13132", "sc-vitacura", "carabineros"). */
function nombreDeCentral(id: string): string {
  const m = /^municipal-(\d+)$/.exec(id);
  if (m) {
    const comuna = normalizar(nombreComuna(m[1]));
    const c = CENTRALES.find((x) => normalizar(x.jurisdiccion) === comuna);
    return c ? nombreCentral(c.id) : `Seguridad municipal de ${nombreComuna(m[1])}`;
  }
  return nombreCentral(id);
}

/** Si la llamada menciona un arma ("uno tenía una pistola"). Supuesto declarado en la salida. */
function armaDelTexto(texto: string | undefined): boolean | null {
  if (!texto) return null;
  const t = normalizar(texto);
  if (/\bSIN ARMAS?\b|\bNO (TENIAN|LLEVABAN|VI) (UN |NINGUN )?ARMA/.test(t)) return false;
  return /\b(PISTOLA|ARMA|REVOLVER|ESCOPETA|CUCHILLO|FIERRO)\b/.test(t) ? true : null;
}

export interface OpcionesCaso {
  escenario?: string;
  /** "HH:MM". Sin hora, la del primer evento. */
  hora?: string;
  cliente?: ClienteRutas;
}

export async function estadoCaso(opciones: OpcionesCaso = {}) {
  const escenario = resolverEscenario(opciones.escenario);
  const hora = opciones.hora ?? HORAS_REPLAY[0];
  if (!/^\d{1,2}:\d{2}$/.test(hora)) throw new DatoNoEncontrado(`Hora no válida "${hora}": usa "HH:MM" (eventos: ${HORAS_REPLAY.join(", ")}).`);
  const cliente = opciones.cliente ?? crearClienteRutas();
  const base = estadoReplay(hora);
  const limite = aMinutos(hora);
  const eventos = EVENTOS.filter((e) => aMinutos(e.hora) <= limite);
  const ahora = isoDe(ESCENARIO.fecha, hora);

  // Los eventos del escenario como señales del motor: la llamada es el origen.
  const entradas: SenalEntrada[] = eventos.map((e) => {
    const l = lugarPorId(e.lugar);
    return {
      tipo: TIPO_DE_EVENTO[e.tipo],
      hora: e.hora,
      ...(l ? { lng: l.lng, lat: l.lat } : {}),
      huida: e.texto,
      fuente: e.fuente,
    };
  });
  const { motor: senales, usadas } = senalesAlMotor(entradas, ESCENARIO.fecha, { prefijo: "evento" });
  // Nombre del lugar del escenario (senalesAlMotor recibe coordenadas y no lo conoce).
  usadas.forEach((u, i) => (u.lugar = lugarPorId(eventos[i].lugar)?.nombre ?? u.lugar));
  const llamada = eventos.find((e) => e.tipo === "llamada");
  const idLlamada = senales[eventos.indexOf(llamada!)]?.id;
  const arma = armaDelTexto(llamada?.texto);
  const direccion = direccionDe(llamada?.texto);
  const origen = lugarPorId(llamada?.lugar);
  const unidades = UNIDADES.map(aMotor);

  const plan =
    llamada && origen && idLlamada
      ? await planTactico(
          {
            incidente: {
              id: `caso-${escenario.id}`,
              version: senales.length,
              arma,
              huida: direccion ? { direccion, lat: null, lon: null, hora: isoDe(ESCENARIO.fecha, llamada.hora) } : null,
              comuna_actual: comunaDe([origen.lng, origen.lat]),
              senales: senales.map((s) => s.id),
              procedencia: { huida: [idLlamada] },
              centrales: [],
              actualizado_en: ahora,
              // Campo del motor compartido (backend/shared): conserva su nombre.
              simulada: true,
            },
            senales,
          },
          unidades,
          null,
          ahora,
          { cliente },
        )
      : null;

  const conPropuesta = new Map((plan?.propuestas_base ?? []).map((p) => [p.unidad, p.id]));
  const rutas = (plan?.rutas ?? []).map((r) => ({
    id: r.id,
    hacia: r.salida.nombre,
    salida: r.salida,
    probabilidad: r.probabilidad,
    probabilidad_inicial: r.probabilidad_inicial,
    minutos: r.minutos,
    metros: r.metros,
    explicacion: r.explicacion,
    senales: r.senales,
    /** Trazado por calle [lon, lat], del origen a la salida. */
    linea: r.linea,
  }));
  const propuestas = (plan?.propuestas_base ?? []).map((p) => ({
    id: p.id,
    unidad: p.unidad,
    central: p.central,
    central_nombre: nombreDeCentral(p.central),
    rol: p.rol,
    accion: p.accion,
    destino: p.destino,
    /** Recta de la unidad al destino [lon, lat] (no es la ruta por calle). */
    ruta: p.ruta,
    eta_s: p.eta,
    margen_s: p.margen,
    motivo: p.motivo,
    evidencia: p.evidencia,
    estado: p.estado,
    requiere_confirmacion: true,
    vence_en: p.vence_en,
    demo: p.simulada,
    /** Segundos de ventana de veto que le quedan. Null si no es una ventana de veto. */
    cuenta_regresiva_s: p.vence_en ? Math.max(0, Math.round((Date.parse(p.vence_en) - Date.parse(ahora)) / 1000)) : null,
    autonomia: p.autonomia,
  }));
  const patrullas = UNIDADES.map((u) => ({
    id: u.id,
    central: u.fuerza,
    central_nombre: nombreCentral(u.fuerza),
    fuerza: CENTRALES.find((c) => c.id === u.fuerza)?.fuerza ?? u.fuerza,
    tipo: u.tipo,
    estado: u.estado,
    jurisdiccion: u.jurisdiccion,
    lng: u.lng,
    lat: u.lat,
    propuesta: conPropuesta.get(u.id) ?? null,
    demo: true,
  }));

  const senalesUsadas = conEfecto(usadas, plan?.cambios ?? []);
  // Bitácora: lo que llegó (eventos) y lo que el motor hizo con cada señal, en orden de hora.
  const bitacora = [
    ...eventos.map((e, i) => ({
      hora: e.hora,
      tipo: "senal" as const,
      fuente: e.fuente,
      texto: e.texto,
      lugar: lugarPorId(e.lugar)?.nombre ?? null,
      senal: senalesUsadas[i]?.id ?? null,
    })),
    ...senalesUsadas
      .filter((s) => s.explicacion)
      .map((s) => ({ hora: s.hora!, tipo: "motor" as const, fuente: "Motor táctico (planTactico)", texto: s.explicacion!, lugar: s.lugar, senal: s.id })),
    ...(plan
      ? [
          {
            hora,
            tipo: "plan" as const,
            fuente: "Motor táctico (planTactico)",
            texto: `Plan a las ${hora}: ${rutas.length} rutas probables, ${propuestas.length === 1 ? "1 propuesta pendiente" : `${propuestas.length} propuestas pendientes`} de aprobación${plan.resumen_zona ? `. ${plan.resumen_zona}` : ""}.`,
            lugar: null,
            senal: null,
          },
        ]
      : []),
  ].sort((a, b) => aMinutos(a.hora) - aMinutos(b.hora));

  const inicio = EVENTOS[0].hora;
  return {
    ...base,
    tool: "estado_caso",
    demo: true,
    hora,
    periodo: {
      fecha: ESCENARIO.fecha,
      desde: inicio,
      hasta: base.escenario.hora,
      texto: `${ESCENARIO.fecha}, de ${inicio} a ${base.escenario.hora} (hora de Chile)`,
    },
    incidente: llamada
      ? {
          tipo: llamada.titulo,
          lugar: origen?.nombre ?? null,
          comuna: origen?.comuna ?? null,
          hora: llamada.hora,
          arma: arma === true ? "si" : arma === false ? "no" : "no_se_sabe",
          huida: direccion,
        }
      : null,
    rutas,
    zona: plan?.zona
      ? {
          resumen: plan.resumen_zona,
          ultimo_avistamiento: plan.zona.ultimo_avistamiento,
          velocidad_kmh: plan.zona.velocidad_estimada,
          /** Polígonos [lon, lat] por minuto desde el último avistamiento. */
          isocronas: plan.zona.isocronas,
          /** La isócrona del tiempo transcurrido: dónde puede estar el auto ahora. */
          area_alcanzable: plan.prediccion.area_alcanzable,
        }
      : null,
    posicion_estimada: plan?.posicion_estimada ?? null,
    patrullas,
    propuestas,
    intercepciones: plan?.intercepciones ?? [],
    tramos_sin_cobertura: plan?.tramos_sin_cobertura ?? [],
    centrales_a_sumar: (plan?.centrales_a_sumar ?? []).map((c) => ({ ...c, nombre: nombreDeCentral(c.central) })),
    senales: senalesUsadas,
    bitacora,
    supuestos: {
      nota: base.escenario.supuestos,
      plan: plan?.supuestos ?? null,
      confianza_por_tipo: CONFIANZA_SENAL,
      arma: "Se deduce del texto de la llamada (menciona pistola o arma). Si no lo dice, se trata como desconocida.",
      notas: plan?.notas ?? ["El caso aún no empieza a esa hora: no hay señales."],
    },
    origen_datos: plan?.origen_datos ?? { calles: "real", limites_comunales: "real", unidades: "demo", avistamientos: "demo" },
    fuentes: {
      escenario: ESCENARIO.fuente,
      tiempos: plan?.fuente_tiempos ?? null,
      limites_comunales: "Límites comunales de la BCN",
      // #30: el período de Ley STOP del plan del turno, para citarlo junto a la fuente.
      plan: { texto: PERIODO_PLAN_TURNO, fuente: FUENTE_PLAN_TURNO, texto_completo: TEXTO_PLAN_TURNO },
    },
    limites: [
      "Escenario SIMULADO de demo: unidades, eventos y textos inventados; esquinas y calles reales.",
      "Sin estado: se recalcula desde el escenario a la hora pedida. No guarda decisiones; las propuestas quedan pendientes de la central dueña de cada unidad.",
      "Las patrullas están en su posición inicial del escenario, no en la ronda del mundo vivo. Para el expediente vivo usa ver_incidente; para las patrullas en ronda, patrullas.",
      "No despacha ni avisa a nadie. Para avisar, el operador confirma y se usa enviar_alerta.",
    ],
    siguiente_paso:
      "Resume en 2 o 3 frases lo nuevo (la ruta más probable y su probabilidad, la zona y qué unidad se propone) " +
      "Para otra hora, vuelve a llamar con `hora`. Nada se despacha sin la aprobación del operador.",
  };
}

export type EstadoCaso = Awaited<ReturnType<typeof estadoCaso>>;

/** Versión corta para el texto del chat: sin geometrías (el panel las lee de structuredContent). */
export function resumenCaso(e: EstadoCaso) {
  return {
    tool: e.tool,
    demo: e.demo,
    escenario: { id: e.escenario.id, nombre: e.escenario.nombre, hora: e.escenario.hora, siguiente: e.escenario.siguiente, horas: e.escenario.horas },
    periodo: e.periodo,
    incidente: e.incidente,
    rutas: e.rutas.map(({ linea: _l, salida: _s, ...r }) => r),
    zona: e.zona ? { resumen: e.zona.resumen, ultimo_avistamiento: e.zona.ultimo_avistamiento, velocidad_kmh: e.zona.velocidad_kmh } : null,
    posicion_estimada: e.posicion_estimada,
    propuestas: e.propuestas.map(({ ruta: _r, evidencia: _e, ...p }) => p),
    patrullas: e.patrullas.map((p) => ({ id: p.id, central: p.central, estado: p.estado, propuesta: p.propuesta })),
    centrales_a_sumar: e.centrales_a_sumar,
    tramos_sin_cobertura: e.tramos_sin_cobertura.map(({ tramo: _t, ...t }) => t),
    bitacora: e.bitacora,
    supuestos: { nota: e.supuestos.nota, notas: e.supuestos.notas, arma: e.supuestos.arma },
    fuente: e.fuente,
    fuentes: e.fuentes,
    limites: e.limites,
    siguiente_paso: e.siguiente_paso,
  };
}
