// EspecialistaAgent: un agente especialista de un incidente (Patente, Huida, Intercepción,
// Serie, Ubicación, Contradictor...). Nombre = nombreEspecialista(incidente_id, rol)
// ("inc_abc--patente", ver src/ids.ts).
// Dueño: playbook. Lógica pura en src/especialistas/** (prompts, herramientas, reglas).
//
// Usa LLM (src/clientes/llm.ts, bucleHerramientas con Presupuesto) y Jev. Herramientas:
// búsqueda dirigida (crea un IngestaWorkflow con ronda "dirigida"), Jev, matriz de tiempos.
// Todo lo que hace queda en su hilo (state) y en la bitácora del incidente:
// - cada consulta → IncidenteAgent.registrarEvento({ tipo: "investigacion.consulta", ... })
// - cada hallazgo → IncidenteAgent.agregarHallazgo()
// Solo actúa sobre su incidente: el supervisor bloquea lo demás.
// Si vence el plazo, entrega lo que tenga y queda "vencido".

import { Agent, callable } from "agents";
import type {
  Accion,
  ConsultaDirigida,
  EstadoEspecialista,
  Expediente,
  Hallazgo,
  PasoHilo,
  PedidoEspecialista,
} from "../contrato";
import type { Env } from "../env";
import { duracionASegundos } from "../especialistas/expediente";
import { hallazgosPorReglas } from "../especialistas/reglas";
import { esRol, normalizarRol, rolActor } from "../especialistas/roles";
import { aHallazgo, trabajar, type DependenciasTrabajo } from "../especialistas/trabajo";
import { idsEvidencia } from "../especialistas/expediente";
import { actorAgente } from "../eventos";
import { idDeterminista } from "../ids";
import { incidente } from "../stubs";
import { evaluarAccion } from "../supervisor";

/** Pasos máximos del hilo que se guardan en el state. */
const MAX_HILO = 120;
/** Segundos extra del respaldo del plazo (por si el DO se reinicia en medio del trabajo). */
const MARGEN_VENCIMIENTO_S = 15;

export class EspecialistaAgent extends Agent<Env, EstadoEspecialista> {
  initialState: EstadoEspecialista = {
    id: "",
    incidente_id: "",
    rol: "",
    pregunta: "",
    plazo: "",
    estado: "trabajando",
    hilo: [],
    hallazgos: [],
    turnos: 0,
    tokens: 0,
    iniciado_en: null,
    terminado_en: null,
  };

  /**
   * Empieza a trabajar. Vuelve enseguida: el trabajo corre aparte (this.queue) para no
   * bloquear al playbook. Agenda el vencimiento del plazo. Idempotente: si ya inició con el
   * mismo pedido, devuelve el estado actual.
   */
  async iniciar(pedido: PedidoEspecialista): Promise<EstadoEspecialista> {
    const s = this.state;
    if (s.iniciado_en && s.incidente_id === pedido.incidente_id && s.rol === pedido.rol) return s;

    const ahora = new Date().toISOString();
    this.setState({
      ...this.initialState,
      id: this.name,
      incidente_id: pedido.incidente_id,
      rol: pedido.rol,
      pregunta: pedido.pregunta,
      plazo: pedido.plazo,
      estado: "trabajando",
      iniciado_en: ahora,
      hilo: [{ tipo: "nota", texto: `Empiezo. Pregunta: ${pedido.pregunta}. Plazo: ${pedido.plazo}.`, ref: null, t: ahora }],
    });
    await this.schedule(duracionASegundos(pedido.plazo) + MARGEN_VENCIMIENTO_S, "vencer", { iniciado_en: ahora });
    await this.queue("trabajar", pedido);
    return this.state;
  }

  /** Estado y hilo del especialista (consultas, resultados, hallazgos). */
  @callable({ description: "Estado e hilo del especialista" })
  async estado(): Promise<EstadoEspecialista> {
    return this.state;
  }

  /** Detiene el trabajo (incidente cerrado o playbook terminado). */
  async detener(motivo: string): Promise<void> {
    if (this.state.estado !== "trabajando") return;
    const ahora = new Date().toISOString();
    this.setState({
      ...this.state,
      estado: "detenido",
      terminado_en: ahora,
      hilo: this.recortarHilo([...this.state.hilo, { tipo: "nota", texto: `Detenido: ${motivo}`, ref: null, t: ahora }]),
    });
    await this.dequeueAllByCallback("trabajar");
  }

  /** Callback de this.queue: corre el trabajo con el plazo como tope. */
  async trabajar(pedido: PedidoEspecialista): Promise<void> {
    if (this.state.estado !== "trabajando") return;
    const inicio = Date.parse(this.state.iniciado_en ?? new Date().toISOString());
    const limite = inicio + duracionASegundos(pedido.plazo) * 1000;

    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const vence = new Promise<"vencido">((resolver) => {
      temporizador = setTimeout(() => resolver("vencido"), Math.max(0, limite - Date.now()));
    });
    try {
      const resultado = await this.keepAliveWhile(() => Promise.race([trabajar(pedido, this.dependencias(pedido)), vence]));
      if (resultado === "vencido") {
        await this.vencer();
        return;
      }
      if (this.state.estado !== "trabajando") return;
      const ahora = new Date().toISOString();
      this.setState({
        ...this.state,
        estado: "terminado",
        turnos: resultado.turnos,
        tokens: resultado.tokens,
        terminado_en: ahora,
        hilo: this.recortarHilo([
          ...this.state.hilo,
          {
            tipo: "nota",
            texto: `Terminé con ${resultado.hallazgos.length} hallazgo(s) (${resultado.origen}).${resultado.error ? ` ${resultado.error}` : ""}`,
            ref: null,
            t: ahora,
          },
        ]),
      });
    } catch (e) {
      const ahora = new Date().toISOString();
      this.setState({
        ...this.state,
        estado: "error",
        terminado_en: ahora,
        hilo: this.recortarHilo([
          ...this.state.hilo,
          { tipo: "nota", texto: `Error: ${e instanceof Error ? e.message : String(e)}`, ref: null, t: ahora },
        ]),
      });
    } finally {
      if (temporizador) clearTimeout(temporizador);
    }
  }

  /**
   * Vence el plazo: si sigue trabajando, entrega lo que tenga (si no entregó nada, los
   * hallazgos por reglas) y queda "vencido". Lo llama el temporizador o el schedule de respaldo.
   */
  async vencer(_datos?: unknown): Promise<void> {
    if (this.state.estado !== "trabajando") return;
    const ahora = new Date().toISOString();
    this.setState({ ...this.state, estado: "vencido", terminado_en: ahora });
    this.agregarHilo({ tipo: "nota", texto: "Venció el plazo: entrego lo que tengo.", ref: null, t: ahora });
    if (this.state.hallazgos.length) return;

    const rol = esRol(this.state.rol) ? this.state.rol : normalizarRol(this.state.rol);
    if (!rol) return;
    try {
      const stub = await incidente(this.env, this.state.incidente_id);
      const expediente = (await stub.expediente()) as Expediente;
      const conocidos = idsEvidencia(expediente);
      const borradores = hallazgosPorReglas(rol, expediente, this.state.pregunta);
      for (const [i, b] of borradores.entries()) {
        const h = await aHallazgo(b, {
          incidente_id: this.state.incidente_id,
          rol: this.state.rol,
          indice: 100 + i,
          conocidos,
          ahora: horaDe(expediente),
          simulada: expediente.incidente?.simulada ?? false,
        });
        await stub.agregarHallazgo(h);
        this.anotarHallazgo(h);
      }
    } catch (e) {
      this.agregarHilo({ tipo: "nota", texto: `No pude entregar al vencer: ${e instanceof Error ? e.message : String(e)}`, ref: null, t: ahora });
    }
  }

  // ─── Internos ──────────────────────────────────────────────────────────────

  private dependencias(pedido: PedidoEspecialista): DependenciasTrabajo {
    let ultimo: Expediente | null = null;
    const actor = actorAgente(rolActor(pedido.rol), "solo");
    const stubIncidente = () => incidente(this.env, pedido.incidente_id);
    const leer = async (): Promise<Expediente> => {
      ultimo = (await (await stubIncidente()).expediente()) as Expediente;
      return ultimo;
    };
    const ahora = () => (ultimo ? horaDe(ultimo) : new Date().toISOString());

    /** El supervisor revisa cada acción: solo puede actuar sobre su incidente. */
    const supervisar = (accion: Accion) => {
      const inc = ultimo?.incidente ?? null;
      const veredicto = evaluarAccion(accion, { incidente_del_agente: this.state.incidente_id, incidente: inc });
      if (veredicto.resultado === "bloquear") throw new Error(`Bloqueado por el supervisor: ${veredicto.motivo}`);
    };

    return {
      env: this.env,
      expediente: leer,
      registrarConsulta: async (c) => {
        await (await stubIncidente()).registrarEvento({
          tipo: "investigacion.consulta",
          payload: c,
          actor,
          incidente_id: pedido.incidente_id,
          t: c.hora,
          id: await idDeterminista("evt", `consulta:${c.id}`),
        });
      },
      entregarHallazgo: async (h: Hallazgo) => {
        await (await stubIncidente()).agregarHallazgo(h);
        this.anotarHallazgo(h);
      },
      pedirEspecialista: async (p) => {
        supervisar({ tipo: "investigacion.pedir_especialista", incidente_id: p.incidente_id, actor, motivo: p.pregunta, datos: { rol: p.rol } });
        return (await stubIncidente()).pedirEspecialista(p);
      },
      busquedaDirigida: async (c: ConsultaDirigida) => {
        supervisar({ tipo: "investigacion.busqueda_dirigida", incidente_id: c.incidente_id, actor, motivo: c.texto, datos: { comuna: c.comuna } });
        const id = await idDeterminista("ing", `${c.incidente_id}:${c.especialista}:${c.comuna}:${c.texto}`);
        try {
          const instancia = await this.env.INGESTA.create({ id, params: { ronda: "dirigida", dirigida: c, t: ahora() } });
          return instancia.id;
        } catch {
          // Ya existe una búsqueda igual: no se repite (y no se cobra dos veces).
          return id;
        }
      },
      alHilo: (paso) => this.agregarHilo(paso),
      debeParar: () => this.state.estado !== "trabajando",
      ahora,
      simulada: false, // trabajar() usa el del incidente si lo conoce
    };
  }

  private anotarHallazgo(h: Hallazgo): void {
    if (this.state.hallazgos.includes(h.id)) return;
    this.setState({ ...this.state, hallazgos: [...this.state.hallazgos, h.id] });
  }

  private agregarHilo(paso: PasoHilo): void {
    this.setState({ ...this.state, hilo: this.recortarHilo([...this.state.hilo, paso]) });
  }

  private recortarHilo(hilo: PasoHilo[]): PasoHilo[] {
    return hilo.length > MAX_HILO ? hilo.slice(-MAX_HILO) : hilo;
  }
}

/** Hora para los registros: en un incidente simulado, la del último evento (hora simulada). */
function horaDe(expediente: Expediente): string {
  return expediente.incidente?.simulada && expediente.t ? expediente.t : new Date().toISOString();
}
