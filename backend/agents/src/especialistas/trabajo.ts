// El trabajo de un especialista: arma las herramientas, corre el bucle del LLM (salida JSON,
// con límite de turnos y tokens) y entrega hallazgos con evidencia.
// Dueño: playbook. Sin bindings: lo que toca otros agentes entra por `DependenciasTrabajo`.
// Así se prueba en Node con el LLM y Jev simulados por la caché.
//
// Reglas:
// - Cada uso de herramienta queda como consulta (investigacion.consulta) en la bitácora.
// - Cada hallazgo cita evidencia que existe en el expediente o en sus consultas. Sin evidencia,
//   un "dato" baja a "pregunta": no se inventa.
// - Sin LLM, o si falla, entrega los hallazgos por reglas (src/especialistas/reglas.ts).
// - Textos sin RUT, teléfonos ni nombres (src/especialistas/privacidad.ts).

import { z } from "zod";
import { choice, noul, type EnvJev } from "../clientes/jev";
import { bucleHerramientas, Presupuesto, type EnvLLM, type Herramienta } from "../clientes/llm";
import { COMUNAS_SANTIAGO, CONFIG } from "../config";
import type {
  ConsultaDirigida,
  ConsultaInvestigacion,
  Expediente,
  Hallazgo,
  OrigenRespuesta,
  PasoHilo,
  PedidoEspecialista,
} from "../contrato";
import { idDeterminista } from "../ids";
import { distanciaM, estadoJev, idsEvidencia, resumirExpediente } from "./expediente";
import { limpiarDatos, limpiarTexto } from "./privacidad";
import { hallazgosPorReglas, type BorradorHallazgo } from "./reglas";
import { esRol, normalizarRol, promptSistema, ROLES, type NombreHerramienta, type RolEspecialista } from "./roles";

/** Lo que el especialista necesita del mundo. El EspecialistaAgent lo arma con stubs. */
export interface DependenciasTrabajo {
  env: EnvLLM & EnvJev;
  /** Expediente actual del incidente. */
  expediente: () => Promise<Expediente>;
  /** Registra una consulta en la bitácora (investigacion.consulta). */
  registrarConsulta: (c: ConsultaInvestigacion) => Promise<void>;
  /** Entrega un hallazgo al incidente (hallazgo.agregado). Idempotente por ID. */
  entregarHallazgo: (h: Hallazgo) => Promise<void>;
  /** Pide otro especialista al incidente. Devuelve su ID. */
  pedirEspecialista: (p: PedidoEspecialista) => Promise<string>;
  /** Crea una búsqueda dirigida (IngestaWorkflow). Devuelve el ID de la instancia. */
  busquedaDirigida: (c: ConsultaDirigida) => Promise<string>;
  /** Tiempo de viaje en segundos entre dos puntos. Por defecto, estimación por distancia. */
  tiempoViaje?: (desde: PuntoSimple, hasta: PuntoSimple) => Promise<{ segundos: number; fuente: string }>;
  /** Cada paso del hilo (para el state del agente). */
  alHilo: (paso: PasoHilo) => void;
  /** true si el trabajo debe parar (detenido o vencido). */
  debeParar: () => boolean;
  /** Hora actual (en replay, la simulada). */
  ahora: () => string;
  /** El incidente es simulado (replay). Si el expediente lo dice, manda el expediente. */
  simulada: boolean;
}

export interface PuntoSimple {
  lat: number;
  lon: number;
}

export interface ResultadoTrabajo {
  hallazgos: Hallazgo[];
  turnos: number;
  tokens: number;
  origen: OrigenRespuesta;
  /** Por qué se usaron las reglas, si se usaron. */
  error: string | null;
  pedidos: string[];
}

/** Límite de especialistas que un especialista puede pedir. */
export const MAX_PEDIDOS_POR_ESPECIALISTA = 2;

// ─── Esquemas de la salida del LLM ───────────────────────────────────────────

const borradorSchema = z.object({
  tipo: z.enum(["dato", "senal", "contradiccion", "pregunta", "descarte"]),
  texto: z.string().min(1).max(600),
  datos: z.record(z.string(), z.unknown()).default({}),
  evidencia: z.array(z.string()).default([]),
  confianza: z.number().min(0).max(1),
});

const finalSchema = z.object({
  hallazgos: z.array(borradorSchema).max(6),
});

// ─── Construcción de hallazgos ───────────────────────────────────────────────

/**
 * Pasa un borrador a Hallazgo: limpia el texto, deja solo la evidencia conocida y baja a
 * "pregunta" un dato sin evidencia. El ID es determinista (replay).
 */
export async function aHallazgo(
  borrador: BorradorHallazgo,
  ctx: { incidente_id: string; rol: string; indice: number; conocidos: Set<string>; ahora: string; simulada: boolean },
): Promise<Hallazgo> {
  const evidencia = [...new Set(borrador.evidencia.filter((id) => ctx.conocidos.has(id)))];
  const sinEvidencia = evidencia.length === 0 && borrador.tipo !== "pregunta";
  const texto = limpiarTexto(sinEvidencia ? `Sin evidencia: ${borrador.texto}` : borrador.texto);
  return {
    id: await idDeterminista("hal", `${ctx.incidente_id}:${ctx.rol}:${ctx.indice}:${borrador.texto}`),
    incidente_id: ctx.incidente_id,
    especialista: ctx.rol,
    tipo: sinEvidencia ? "pregunta" : borrador.tipo,
    texto,
    datos: limpiarDatos(borrador.datos),
    evidencia,
    confianza: sinEvidencia ? Math.min(borrador.confianza, 0.2) : borrador.confianza,
    creado_en: ctx.ahora,
    simulada: ctx.simulada,
  };
}

/** Comuna a partir de un código o de un nombre parcial sin tildes ("las condes"). */
export function resolverComuna(valor: string): string | null {
  const limpio = valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const porCodigo = COMUNAS_SANTIAGO.find((c) => c.codigo === limpio);
  if (porCodigo) return porCodigo.codigo;
  const candidatas = COMUNAS_SANTIAGO.filter((c) =>
    c.nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(limpio),
  );
  return candidatas.length === 1 ? candidatas[0].codigo : null;
}

/** Tiempo de viaje por distancia en línea recta, con un factor de calles (provisional, D20). */
export function tiempoPorDistancia(desde: PuntoSimple, hasta: PuntoSimple): { segundos: number; fuente: string } {
  const FACTOR_CALLES = 1.3;
  const metros = distanciaM(desde, hasta) * FACTOR_CALLES;
  const segundos = Math.round(metros / ((CONFIG.tactico.velocidad_auto_kmh * 1000) / 3600));
  return { segundos, fuente: `estimación por distancia a ${CONFIG.tactico.velocidad_auto_kmh} km/h (provisional, D20)` };
}

// ─── Trabajo ─────────────────────────────────────────────────────────────────

/** Corre el trabajo completo de un especialista. Nunca lanza: ante un error, reglas. */
export async function trabajar(pedido: PedidoEspecialista, deps: DependenciasTrabajo): Promise<ResultadoTrabajo> {
  const rol: RolEspecialista | null = esRol(pedido.rol) ? pedido.rol : normalizarRol(pedido.rol);
  const rolTexto = rol ?? pedido.rol;
  const presupuesto = new Presupuesto(CONFIG.llm.max_turnos, CONFIG.llm.max_tokens_total);
  const consultasHechas: string[] = [];
  const entregados: Hallazgo[] = [];
  const pedidos: string[] = [];
  let nConsulta = 0;

  let expediente = await deps.expediente();
  const conocidos = () => new Set([...idsEvidencia(expediente), ...consultasHechas, ...entregados.map((h) => h.id)]);

  const entregar = async (borrador: BorradorHallazgo): Promise<Hallazgo> => {
    const h = await aHallazgo(borrador, {
      incidente_id: pedido.incidente_id,
      rol: rolTexto,
      indice: entregados.length,
      conocidos: conocidos(),
      ahora: deps.ahora(),
      simulada: expediente.incidente?.simulada ?? deps.simulada,
    });
    await deps.entregarHallazgo(h);
    entregados.push(h);
    deps.alHilo({ tipo: "hallazgo", texto: h.texto, ref: h.id, t: h.creado_en });
    return h;
  };

  const consultar = async (herramienta: string, consulta: string, resumen: string | null): Promise<string> => {
    const c: ConsultaInvestigacion = {
      id: await idDeterminista("con", `${pedido.incidente_id}:${rolTexto}:${nConsulta++}:${herramienta}:${consulta}`),
      incidente_id: pedido.incidente_id,
      especialista: rolTexto,
      herramienta,
      consulta: limpiarTexto(consulta),
      resumen_resultado: resumen === null ? null : limpiarTexto(resumen),
      hora: deps.ahora(),
    };
    await deps.registrarConsulta(c);
    consultasHechas.push(c.id);
    deps.alHilo({ tipo: "consulta", texto: `${herramienta}: ${c.consulta}`, ref: c.id, t: c.hora });
    if (c.resumen_resultado) deps.alHilo({ tipo: "resultado", texto: c.resumen_resultado, ref: c.id, t: c.hora });
    return c.id;
  };

  const porReglas = async (error: string | null): Promise<ResultadoTrabajo> => {
    try {
      expediente = await deps.expediente();
    } catch {
      // Se usa el expediente que ya tenemos.
    }
    const borradores = rol ? hallazgosPorReglas(rol, expediente, pedido.pregunta) : [
      { tipo: "pregunta" as const, texto: pedido.pregunta, datos: {}, evidencia: [], confianza: 0 },
    ];
    if (!entregados.length) for (const b of borradores) await entregar(b);
    deps.alHilo({ tipo: "nota", texto: `Entregué hallazgos por reglas${error ? `: ${error}` : ""}.`, ref: null, t: deps.ahora() });
    return { hallazgos: entregados, turnos: presupuesto.turnos, tokens: presupuesto.tokens, origen: "fallback", error, pedidos };
  };

  if (!rol) return porReglas(`Rol desconocido: ${pedido.rol}`);

  const parar = () => {
    if (deps.debeParar()) throw new Error("El especialista se detuvo");
  };

  const todas: Record<NombreHerramienta, Herramienta<any>> = {
    busqueda_dirigida: {
      descripcion:
        'Busca en X un texto sin lugar ("auto gris") con los hitos de una comuna, desde la hora del incidente. ' +
        "Los resultados llegan después como señales nuevas del incidente",
      argumentos: z.object({ texto: z.string().min(2).max(120), comuna: z.string().min(2) }),
      ejecutar: async (a: { texto: string; comuna: string }) => {
        parar();
        const comuna = resolverComuna(a.comuna);
        if (!comuna) return { error: `No reconozco la comuna "${a.comuna}". Usa el código o el nombre completo.` };
        const desde = expediente.incidente?.abierto_en ?? deps.ahora();
        const instancia = await deps.busquedaDirigida({
          incidente_id: pedido.incidente_id,
          especialista: rolTexto,
          texto: limpiarTexto(a.texto),
          comuna,
          desde,
        });
        const id = await consultar("busqueda_dirigida", `"${a.texto}" en ${comuna} desde ${desde}`, `Búsqueda creada (${instancia})`);
        return { consulta: id, nota: "Los resultados llegan como señales nuevas al incidente" };
      },
    },
    jev_noul: {
      descripcion: "Pregunta a Jev la probabilidad de que una afirmación sobre el caso sea verdad",
      argumentos: z.object({ afirmacion: z.string().min(5).max(300) }),
      ejecutar: async (a: { afirmacion: string }) => {
        parar();
        const r = await noul(deps.env, estadoJev(expediente), {
          instructions: a.afirmacion,
          criteria: { true: "El caso respalda la afirmación", false: "El caso no la respalda" },
        });
        const id = await consultar("jev.noul", a.afirmacion, `p = ${r.p.toFixed(2)} (${r.origen})`);
        // Sin `origen`: lo que vuelve al LLM debe ser igual en vivo y en replay (caché por hash).
        return { consulta: id, p: r.p };
      },
    },
    jev_choice: {
      descripcion: "Pide a Jev elegir una opción de una lista, con su probabilidad",
      argumentos: z.object({
        pregunta: z.string().min(5).max(300),
        opciones: z.record(z.string(), z.string()),
      }),
      ejecutar: async (a: { pregunta: string; opciones: Record<string, string> }) => {
        parar();
        if (Object.keys(a.opciones).length < 2) return { error: "Hacen falta 2 o más opciones" };
        const r = await choice(deps.env, estadoJev(expediente), { instructions: a.pregunta, criteria: a.opciones });
        const id = await consultar("jev.choice", a.pregunta, `${r.valor} (p = ${r.p.toFixed(2)}, ${r.origen})`);
        return { consulta: id, valor: r.valor, p: r.p };
      },
    },
    tiempo_viaje: {
      descripcion: "Tiempo de viaje en auto entre dos puntos, en segundos",
      argumentos: z.object({
        desde: z.object({ lat: z.number(), lon: z.number() }),
        hasta: z.object({ lat: z.number(), lon: z.number() }),
      }),
      ejecutar: async (a: { desde: PuntoSimple; hasta: PuntoSimple }) => {
        parar();
        const r = await (deps.tiempoViaje ?? (async (d: PuntoSimple, h: PuntoSimple) => tiempoPorDistancia(d, h)))(a.desde, a.hasta);
        const id = await consultar("tiempo_viaje", JSON.stringify(a), `${r.segundos} s (${r.fuente})`);
        return { consulta: id, ...r };
      },
    },
    registrar_hallazgo: {
      descripcion:
        "Entrega un hallazgo apenas lo tengas (no esperes al final). tipo: dato, senal, contradiccion, pregunta o descarte. " +
        "evidencia: IDs de señales, consultas u hallazgos",
      argumentos: borradorSchema,
      ejecutar: async (a: BorradorHallazgo) => {
        parar();
        const h = await entregar(a);
        return { hallazgo: h.id, tipo: h.tipo };
      },
    },
    pedir_especialista: {
      descripcion:
        `Pide otro especialista para una pregunta que nadie cubre. Roles: ${Object.keys(ROLES).join(", ")}. ` +
        'plazo: duración, ej. "2 minutes"',
      argumentos: z.object({ rol: z.string(), pregunta: z.string().min(5).max(300), plazo: z.string().default("2 minutes") }),
      ejecutar: async (a: { rol: string; pregunta: string; plazo: string }) => {
        parar();
        const otro = normalizarRol(a.rol);
        if (!otro) return { error: `Rol desconocido: ${a.rol}` };
        if (otro === rol) return { error: "No puedes pedir tu propio rol" };
        if (pedidos.length >= MAX_PEDIDOS_POR_ESPECIALISTA) return { error: "Ya pediste el máximo de especialistas" };
        if (expediente.especialistas.some((e) => e.rol === otro)) return { error: `Ya hay un especialista ${otro} en el caso` };
        const id = await deps.pedirEspecialista({
          incidente_id: pedido.incidente_id,
          rol: otro,
          pregunta: limpiarTexto(a.pregunta),
          plazo: a.plazo,
        });
        pedidos.push(id);
        deps.alHilo({ tipo: "pedido", texto: `Pedí ${ROLES[otro].nombre}: ${a.pregunta}`, ref: id, t: deps.ahora() });
        return { especialista: id };
      },
    },
  };

  const herramientas: Record<string, Herramienta<any>> = {};
  for (const nombre of ROLES[rol].herramientas) herramientas[nombre] = todas[nombre];

  let resultado;
  try {
    resultado = await bucleHerramientas(deps.env, {
      sistema: promptSistema(rol, pedido.pregunta),
      usuario: `Expediente:\n${resumirExpediente(expediente)}\n\nResponde la pregunta con hallazgos. Cita la evidencia por ID.`,
      herramientas,
      esquemaFinal: finalSchema,
      fallback: () => ({ hallazgos: [] }),
      presupuesto,
      debeParar: () => deps.debeParar(),
    });
  } catch (e) {
    return porReglas(e instanceof Error ? e.message : String(e));
  }

  if (deps.debeParar()) {
    return { hallazgos: entregados, turnos: presupuesto.turnos, tokens: presupuesto.tokens, origen: resultado.origen, error: "detenido", pedidos };
  }
  if (resultado.origen === "fallback" && !entregados.length) return porReglas(resultado.error);

  try {
    expediente = await deps.expediente();
  } catch {
    // Sigue con el expediente anterior.
  }
  for (const b of resultado.valor.hallazgos) await entregar(b);
  if (!entregados.length) return porReglas("El LLM no entregó hallazgos");
  return {
    hallazgos: entregados,
    turnos: presupuesto.turnos,
    tokens: presupuesto.tokens,
    origen: resultado.origen,
    error: resultado.error,
    pedidos,
  };
}
