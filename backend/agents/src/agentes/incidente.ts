// IncidenteAgent: el expediente de un incidente. Nombre = ID del incidente ("inc_...").
// Dueño: incidente. Lógica pura en src/incidente/** (reductor, fusión, reglas, vistas) y
// src/supervisor.ts. Esta clase guarda la bitácora, difunde y llama a las otras piezas.
//
// Un incidente, un expediente: el mismo ID y la misma evidencia, compartidos en vivo con todas
// las centrales sumadas. Nunca hay "traspaso".
//
// Bitácora: cada cambio es un Evento con seq creciente, guardado en SQLite (this.sql, tabla
// `bitacora`). El estado (Expediente) es la suma de la bitácora: el reductor puro
// (src/incidente/reducir.ts) aplica cada evento. Por eso estadoEn(t) sirve para rebobinar y el
// replay usa el mismo camino. Anotar un evento es síncrono (sin await): el seq no se repite.
//
// El front se conecta con useAgent({ agent: "IncidenteAgent", name: id, query: { central } }).
// Ninguna conexión recibe el state del SDK (shouldSendProtocolMessages = false): trae el operador
// de cada decisión (en la web, su correo de Cloudflare Access) y las propuestas y mensajes de
// otras audiencias. Cada una, también la vista general (sin `central`, o central=general),
// recibe su vista (vistaPara) como MensajeWs { tipo: "vista" } al conectarse y después de cada
// evento (#27).
// Todas reciben cada evento nuevo como MensajeWs { tipo: "evento" }, filtrado para su
// audiencia. Al conectarse reciben { tipo: "eventos" }.
//
// Playbook: abrir() lanza PlaybookWorkflow con this.runWorkflow("PLAYBOOK", ...). Este agente
// es el que lo sigue, así que las aprobaciones pasan por aquí (decidir()). Cada propuesta espera
// su propio evento: tipo eventoAprobacion(propuesta.id) (src/ids.ts), payload
// ApprovalEventPayload { approved, reason, metadata } de agents/workflows.
//
// Las llamadas a otras piezas (orquestador, centrales, especialistas, playbook) no rompen el
// incidente si fallan: se registran en el log y el expediente sigue.

import { Agent, callable, type Connection, type ConnectionContext } from "agents";
import type { ApprovalEventPayload } from "agents/workflows";
import type {
  Accion,
  Audiencia,
  CentralId,
  CentralSumada,
  DatosAbrirIncidente,
  Decision,
  EventoCualquiera,
  Expediente,
  Hallazgo,
  Incidente,
  LineaPensamiento,
  MensajeWs,
  PedidoEspecialista,
  Propuesta,
  RazonUnion,
  ResumenIncidente,
  Senal,
  Serie,
  TipoEvento,
  Unidad,
  VeredictoSupervisor,
  VistaIncidente,
} from "../contrato";
import type { Env } from "../env";
import { ACTORES, actorAgente, actorHumano, crearEvento, type DatosEvento, type DatosEventoCualquiera } from "../eventos";
import { centralActiva, CONFIG } from "../config";
import { enRelojReal } from "../copiloto/central";
import { CENTRAL_GENERAL, eventoAprobacion, idDeterminista, nombreEspecialista, nuevoId } from "../ids";
import { avisosAlDecidir } from "../incidente/avisos";
import { crearIncidente } from "../incidente/fusion";
import { SQL_CREAR_HECHOS_CERRADOS, SQL_INSERTAR_HECHO_CERRADO, valoresHechoCerrado } from "../incidente/hechos";
import { aplicarEvento, EXPEDIENTE_VACIO, reducir, reducirHasta } from "../incidente/reducir";
import {
  aplicarCambios,
  debeAnotarUnidad,
  detectarSinCobertura,
  evaluarPropuesta,
  hechoDeCierre,
  propuestaSegunVeredicto,
  sumaPorArma,
  sumaPorLimite,
  sumaPorTramo,
  sumasAlAbrir,
  sumasPorSenal,
  textoAvisoArma,
  validarCierre,
  validarDecision,
  vencidasEnEscenario,
  type DatosCierre,
  type ResultadoPropuesta,
  type SumaSugerida,
} from "../incidente/reglas";
import { pensamientoDelCaso, TIPOS_PENSAMIENTO } from "../incidente/pensamiento";
import { audienciaDeUri, eventoPara, eventoVisible, resumenDe, vistaPara } from "../incidente/vistas";
import { ejecucionAlDecidir } from "../mundo/despacho";
import { central, especialista, orquestador } from "../stubs";
import { esFinalDelMundo } from "../criminal/vistas";
import { evaluarAccion } from "../supervisor";
import { EVENTO_REPLANIFICAR, type PayloadReplanificar } from "../workflows/playbook";
import type { CentralAgent } from "./central";
import { persecucionEnCurso } from "../mundo/final";

export { EXPEDIENTE_VACIO };
export type { DatosCierre, ResultadoPropuesta };

/**
 * Tipos de evento que no se pueden anotar con registrarEvento(): pasan por un método que
 * aplica el supervisor o exige una persona.
 */
/** Una posición más de 1 h adelante de la bitácora de un incidente simulado viene de otro reloj. */
const SALTO_OTRO_RELOJ_MS = 60 * 60 * 1000;

const EVENTOS_RESERVADOS: Partial<Record<TipoEvento, string>> = {
  "incidente.abierto": "abrir()",
  "incidente.cerrado": "cerrar()",
  "decision.tomada": "decidir()",
  "propuesta.creada": "proponer()",
  "aviso.enviado": "ejecutarAccion()",
  "aviso.armado": "decidir()",
};

export class IncidenteAgent extends Agent<Env, Expediente> {
  initialState: Expediente = EXPEDIENTE_VACIO;

  private tablasListas = false;
  /** Propuestas simuladas cuyo vencimiento ya se avisó al playbook (hora del escenario). */
  private vencidasAvisadas = new Set<string>();
  /** Último resumen enviado al orquestador, para no repetirlo. */
  private ultimoResumen: string | null = null;

  async onStart(): Promise<void> {
    this.asegurarTablas();
    // La bitácora manda: si el estado guardado no calza con ella, se reconstruye.
    const ultimo = this.ultimoSeq();
    if (ultimo !== this.state.ultimo_seq) this.setState(reducir(this.leerBitacora()));
  }

  /**
   * Nadie recibe el state del SDK (el expediente completo, con el operador de cada decisión).
   * Cada conexión recibe su vista como MensajeWs { tipo: "vista" }: una central no ve propuestas
   * ni mensajes de otras audiencias, ni el operador de otra central (#27).
   */
  shouldSendProtocolMessages(_connection: Connection, _ctx: ConnectionContext): boolean {
    return false;
  }

  /** Al conectarse, cada conexión recibe la bitácora visible para ella y su vista. */
  async onConnect(connection: Connection, ctx: ConnectionContext): Promise<void> {
    const audiencia = audienciaDeUri(ctx.request.url);
    const eventos = this.leerBitacora()
      .filter((e) => eventoVisible(e, audiencia))
      .map((e) => eventoPara(e, audiencia));
    const msg: MensajeWs = { tipo: "eventos", eventos, desde_seq: 0 };
    connection.send(JSON.stringify(msg));
    const vista: MensajeWs = { tipo: "vista", vista: vistaPara(this.state, audiencia) };
    connection.send(JSON.stringify(vista));
  }

  /**
   * Abre el incidente: guarda las señales, emite incidente.abierto y senal.recibida, suma la
   * central de la comuna de origen (y Carabineros si hay arma), avisa al orquestador
   * (notificarIncidente) y lanza PlaybookWorkflow con { incidente_id, tipo }.
   * Idempotente: si ya está abierto, devuelve el incidente sin cambios.
   */
  async abrir(datos: DatosAbrirIncidente): Promise<Incidente> {
    if (this.state.incidente) return this.state.incidente;
    if (datos.id !== this.name) throw new Error(`El ID ${datos.id} no es el de este incidente (${this.name})`);
    if (datos.senales.length === 0) throw new Error("Abrir un incidente exige al menos una señal");

    const t = datos.t ?? this.ahora();
    const inc = crearIncidente(datos, t);
    const actor = ACTORES.orquestador;

    this.anotar({ tipo: "incidente.abierto", payload: inc, actor, t });
    for (const senal of datos.senales) this.anotar({ tipo: "senal.recibida", payload: senal, actor, t });
    this.anotar({
      tipo: "investigacion.consulta",
      payload: {
        id: nuevoId("con"),
        incidente_id: inc.id,
        especialista: "orquestador",
        herramienta: "regla_apertura",
        consulta: "¿Se abre un incidente?",
        resumen_resultado: datos.motivo,
        hora: t,
      },
      actor,
      t,
    });

    // La central de la comuna de origen se suma siempre: es su territorio.
    for (const suma of sumasAlAbrir(inc, datos.senales)) {
      await this.sumarInterno(suma.central, suma.motivo, inc.origen !== "llamada", t);
    }
    await this.revisarArma(t);
    await this.lanzarPlaybook(t);
    await this.notificarOrquestador();
    return this.incidenteActual();
  }

  /**
   * Une una señal al incidente. La decisión de unir ya la tomó el orquestador; aquí se
   * registra senal.unida con su razón, se actualizan los datos y la procedencia, y se avisa al
   * playbook para que vuelva a planificar. Idempotente por `senal.id`.
   */
  async agregarSenal(senal: Senal, razonUnion: RazonUnion): Promise<Incidente> {
    const inc = this.incidenteActual();
    if (inc.senales.includes(senal.id)) return inc;
    if (inc.estado === "cerrado") throw new Error(`El incidente ${inc.id} está cerrado`);

    const t = senal.recibida_en || this.ahora();
    const comunaAntes = inc.comuna_actual;
    this.anotar({ tipo: "senal.unida", payload: { senal, razon: razonUnion }, actor: ACTORES.orquestador, t });

    // El auto cruzó a otra comuna: se anota el cruce (y la reacción suma esa central).
    if (comunaAntes && senal.comuna && senal.comuna !== comunaAntes && senal.lat !== null && senal.lon !== null) {
      await this.registrar({
        tipo: "limite.cruzado",
        payload: { desde: comunaAntes, hacia: senal.comuna, lat: senal.lat, lon: senal.lon, hora: senal.ocurrio_en ?? t },
        actor: ACTORES.orquestador,
        t,
      });
    }
    for (const suma of sumasPorSenal(this.incidenteActual(), senal)) await this.sumarAutomatico(suma, t);
    await this.revisarArma(t);
    await this.replanificar(`Señal nueva (${senal.fuente})`);
    await this.notificarOrquestador();
    return this.incidenteActual();
  }

  /** Un especialista aporta un hallazgo. Emite hallazgo.agregado. Idempotente por `h.id`. */
  async agregarHallazgo(h: Hallazgo): Promise<void> {
    const inc = this.incidenteActual();
    if (h.incidente_id !== inc.id) throw new Error(`El hallazgo ${h.id} es de otro incidente (${h.incidente_id})`);
    if (this.state.hallazgos.some((x) => x.id === h.id)) return;

    const t = h.creado_en || this.ahora();
    const versionAntes = inc.version;
    this.anotar({ tipo: "hallazgo.agregado", payload: h, actor: actorAgente(`especialista:${h.especialista}`), t });
    await this.revisarArma(t);
    if (this.incidenteActual().version !== versionAntes) await this.replanificar(`Hallazgo de ${h.especialista}`);
    await this.notificarOrquestador();
  }

  /**
   * Una central sumada informa el GPS o el estado de una de sus unidades. Emite
   * unidad.actualizada para que rebobinar muestre dónde estaba cada unidad. Para no llenar la
   * bitácora, se anota solo si la unidad cambió de estado o pasó el intervalo mínimo
   * (CONFIG.unidades_bitacora). Devuelve false si el incidente ya no está abierto: la central
   * deja de enviarle unidades.
   */
  async registrarUnidad(u: Unidad): Promise<boolean> {
    const inc = this.state.incidente;
    if (!inc || inc.estado === "cerrado") return false;
    if (!inc.centrales.some((c) => c.central === u.central)) return true;
    const previa = (this.state.unidades ?? []).find((x) => x.id === u.id);
    if (!debeAnotarUnidad(previa, u, CONFIG.unidades_bitacora.intervalo_min_s)) return true;
    // La hora del evento no retrocede la bitácora: una posición vieja se anota a la hora actual.
    // Tampoco la adelanta si viene de otro reloj: un móvil del mundo vivo (hora real) en un
    // incidente del replay (hora simulada) movería el plan a la hora real.
    const ultima = this.state.t ? Date.parse(this.state.t) : Number.NaN;
    const tu = Date.parse(u.actualizada_en);
    const otroReloj = inc.simulada && tu - ultima > SALTO_OTRO_RELOJ_MS;
    const t = Number.isFinite(ultima) && (tu < ultima || otroReloj) ? (this.state.t as string) : u.actualizada_en;
    this.anotar({
      tipo: "unidad.actualizada",
      payload: u,
      actor: actorAgente("central", "solo", u.central),
      t,
      id: await idDeterminista("evt", `unidad:${inc.id}:${u.id}:${u.actualizada_en}`),
    });
    return true;
  }

  /**
   * Agrega un evento a la bitácora: le da seq, lo guarda en SQLite, lo aplica al expediente
   * (setState) y lo manda por WebSocket. Es el único camino para escribir la bitácora; los
   * demás métodos lo usan. Lo llaman también el playbook (plan táctico, mensajes) y los
   * especialistas (investigacion.consulta).
   *
   * Algunos tipos tienen su método propio, porque pasan por el supervisor o los hace una
   * persona: incidente.abierto, incidente.cerrado, decision.tomada, propuesta.creada y
   * aviso.enviado. Para esos, este método lanza un error que dice cuál usar.
   *
   * Reacciones: plan_tactico.propuesto anota los tramos sin cobertura; tramo.sin_cobertura y
   * limite.cruzado suman la central de esa comuna; central.sumada avisa a esa central.
   */
  async registrarEvento(datos: DatosEventoCualquiera): Promise<EventoCualquiera> {
    const metodo = EVENTOS_RESERVADOS[datos.tipo];
    if (metodo) throw new Error(`${datos.tipo} no se anota directo: usa ${metodo}`);
    const evento = await this.registrar(datos);
    await this.notificarOrquestador();
    return evento;
  }

  /**
   * Recibe las propuestas del playbook. Cada una pasa por el supervisor (evaluarPropuesta):
   * - "aprobacion": se emite propuesta.creada y se envía a CentralAgent.recibirPropuesta() de
   *   la central dueña de la unidad. El playbook espera con waitForApproval.
   * - "ejecutar" / "ejecutar_no_confirmado": se registra y se ejecuta (ej. aviso.enviar).
   * - "bloquear": se registra con estado "bloqueada" y no se envía.
   * Idempotente por `propuesta.id`.
   */
  async proponer(propuestas: Propuesta[]): Promise<ResultadoPropuesta[]> {
    const resultados: ResultadoPropuesta[] = [];
    const actor = ACTORES.playbook;

    for (const p of propuestas) {
      const veredicto = evaluarPropuesta(p, this.state.incidente, this.name, actor);
      resultados.push({ propuesta_id: p.id, veredicto });
      if (this.state.propuestas.some((x) => x.id === p.id)) continue;

      let t = p.creada_en || this.ahora();
      let final = propuestaSegunVeredicto(p, veredicto);
      // Con la ventana de veto (D32), la propuesta vence al terminar la ventana: el sistema la
      // ejecuta sola (o el operador frena o cambia). Sin veto, vence al plazo normal.
      if (veredicto.resultado === "ejecutar_con_veto") {
        // En el reloj real (lo real y el mundo vivo) la ventana cuenta desde que la propuesta entra
        // al expediente: lo que tardó el plan no se descuenta de los segundos del operador.
        // Date.now() y no this.ahora(): en MODO replay this.ahora() es la hora del expediente.
        const ahoraMs = Date.now();
        if (enRelojReal(final.creada_en || t, ahoraMs) && ahoraMs > Date.parse(final.creada_en || t)) {
          t = new Date(ahoraMs).toISOString();
          final = { ...final, creada_en: t };
        }
        final = { ...final, vence_en: new Date(Date.parse(final.creada_en || t) + CONFIG.autonomia.veto_s * 1000).toISOString() };
      }

      if (veredicto.resultado === "bloquear") {
        this.auditar(p.accion, actor.rol, veredicto, { propuesta_id: p.id, incidente_id: p.incidente_id }, t);
        // Una propuesta sobre otro incidente no entra a este expediente.
        if (p.incidente_id === this.name && this.state.incidente) {
          this.anotar({ tipo: "propuesta.creada", payload: final, actor, t });
        }
        continue;
      }

      this.anotar({ tipo: "propuesta.creada", payload: final, actor, t });

      if (veredicto.resultado === "aprobacion" || veredicto.resultado === "ejecutar_con_veto") {
        const destino = veredicto.central_aprueba ?? p.central;
        await this.sumarInterno(destino, "Tiene una propuesta sobre sus unidades", true, t);
        await this.llamarCentral(destino, async (c) => {
          if (this.state.incidente?.estado === "abierto") await c.recibirPropuesta(final);
        });
        // D32: en el reloj real (lo real y el mundo vivo) la ventana cierra sola aunque nadie la
        // espere (la patrulla más cercana y el re-objetivo no pasan por el playbook). En replay
        // (otro reloj) cierra con la hora del escenario (revisarPlazosSimulados y el playbook).
        if (veredicto.resultado === "ejecutar_con_veto" && final.vence_en && enRelojReal(final.creada_en || t, Date.now())) {
          const quedan = Math.max(1, Math.ceil((Date.parse(final.vence_en) - Date.now()) / 1000));
          await this.schedule(quedan, "cerrarVentana", { propuesta_id: final.id });
        }
      } else {
        await this.ejecutarPropuesta(final, veredicto, t);
      }
    }

    await this.notificarOrquestador();
    return resultados;
  }

  /**
   * Ejecuta una acción de un agente si el supervisor la permite. `incidenteDelAgente` es el
   * incidente del agente que la pide (null si no tiene). Toda acción queda en la tabla de
   * auditoría; las bloqueadas, además, en el log.
   * - aviso.enviar → aviso.enviado y CentralAgent.recibirAviso().
   * - central.sumar → sumarCentral().
   * - incidente.actualizar → incidente.actualizado (solo campos editables).
   * - investigacion.* → investigacion.consulta.
   * - "aprobacion": no se ejecuta; para mover unidades usa proponer(), para cerrar, cerrar().
   */
  async ejecutarAccion(accion: Accion, incidenteDelAgente: string | null): Promise<VeredictoSupervisor> {
    const veredicto = evaluarAccion(accion, { incidente_del_agente: incidenteDelAgente, incidente: this.state.incidente });
    const t = this.ahora();
    this.auditar(accion.tipo, accion.actor?.rol ?? "desconocido", veredicto, { incidente_id: accion.incidente_id }, t);
    if (veredicto.resultado === "bloquear" || veredicto.resultado === "aprobacion" || veredicto.resultado === "ejecutar_con_veto") return veredicto;

    const noConfirmado = veredicto.resultado === "ejecutar_no_confirmado";
    const inc = this.incidenteActual();
    if (accion.tipo === "aviso.enviar") {
      await this.enviarAviso(accion.destino, accion.texto, accion.motivo, noConfirmado, t);
    } else if (accion.tipo === "central.sumar") {
      await this.sumarInterno(accion.central, accion.motivo, noConfirmado, t);
    } else if (accion.tipo === "incidente.actualizar") {
      const nuevo = aplicarCambios(inc, accion.cambios, t);
      if (nuevo !== inc) this.anotar({ tipo: "incidente.actualizado", payload: nuevo, actor: accion.actor, t });
    } else if (accion.tipo.startsWith("investigacion.")) {
      this.anotar({
        tipo: "investigacion.consulta",
        payload: {
          id: nuevoId("con"),
          incidente_id: inc.id,
          especialista: accion.actor.rol,
          herramienta: accion.tipo,
          consulta: accion.motivo,
          resumen_resultado: null,
          hora: t,
        },
        actor: accion.actor,
        t,
      });
    }
    await this.notificarOrquestador();
    return veredicto;
  }

  /**
   * Suma una central al incidente compartido (D19 decide cuándo; ver CONFIG.sumar_central).
   * Emite central.sumada y avisa a esa CentralAgent (incidenteSumado). Sumar es informar: la
   * central ve todo el expediente y recibe propuestas solo sobre sus unidades.
   * Idempotente por central. La vista general no se suma: ya ve todo.
   */
  async sumarCentral(central: CentralId, motivo: string, noConfirmado = true): Promise<CentralSumada> {
    const t = this.ahora();
    this.incidenteActual();
    const sumada = await this.sumarInterno(central, motivo, noConfirmado, t);
    await this.notificarOrquestador();
    return sumada;
  }

  /**
   * Fin de la ventana de veto en el reloj real (D32, programado en proponer): si nadie frenó ni
   * cambió la propuesta, el sistema la ejecuta. Si el playbook también la espera, el que llega
   * segundo no hace nada (ejecutarAutomatico es idempotente).
   */
  async cerrarVentana(datos: { propuesta_id: string }): Promise<void> {
    if (this.state.incidente?.estado !== "abierto") return;
    const p = this.state.propuestas.find((x) => x.id === datos.propuesta_id);
    if (!p || p.estado !== "pendiente" || p.autonomia !== "veto") return;
    await this.ejecutarAutomatico(p);
  }

  /**
   * El sistema ejecuta una propuesta de despacho o corte tras la ventana de veto (D32):
   * registra la decisión (decidido_por "sistema"), arma el aviso a las otras centrales sumadas
   * (#25, simulado, no enviado), saca la propuesta de la bandeja de la central y mueve la
   * unidad. Lo llama el playbook tras el timeout de la ventana. Si el operador ya frenó o cambió
   * la propuesta (o ya se ejecutó), no hace nada: un solo camino de decisión.
   */
  async ejecutarAutomatico(propuesta: Propuesta): Promise<void> {
    if (this.state.incidente?.estado !== "abierto") return;
    const p = this.state.propuestas.find((x) => x.id === propuesta.id) ?? propuesta;
    if (p.estado !== "pendiente" || this.state.decisiones.some((d) => d.propuesta_id === p.id)) return;
    // Con el caso cerrado o la persecución terminada (atrapado o escapado), no sale nadie.
    if (!persecucionEnCurso(this.state)) return;
    // La hora es el fin de la ventana (en la hora del escenario si es simulado).
    const t = p.vence_en ?? p.creada_en ?? this.ahora();
    const decision: Decision = {
      propuesta_id: p.id,
      incidente_id: p.incidente_id,
      central: p.central,
      operador: "sistema",
      resultado: "confirmada",
      cambio: null,
      hora: t,
      version_plan: p.version_plan,
      decidido_por: "sistema",
    };
    const actor = actorAgente("sistema");
    this.anotar({ tipo: "decision.tomada", payload: decision, actor, t });
    for (const aviso of avisosAlDecidir(this.state, decision, p)) {
      this.anotar({ tipo: "aviso.armado", payload: aviso, actor, t });
    }
    const ejecutada = this.state.propuestas.find((x) => x.id === p.id);
    if (ejecutada) await this.llamarCentral(p.central, (c) => c.recibirPropuesta(ejecutada));
    const sale = ejecucionAlDecidir(p, decision);
    if (sale) {
      await this.llamarCentral(p.central, async (c) => {
        if (this.state.incidente?.estado !== "abierto") return;
        await c.despacharMovil(sale.unidad, sale.mision.destino, p.incidente_id ?? null, p.id, sale.mision.quedarse === true);
      });
    }
    await this.notificarOrquestador();
  }

  /**
   * Una central decidió sobre una propuesta (la llama CentralAgent.decidirPropuesta).
   * Valida que la central sea la dueña, emite decision.tomada (quién, cuándo y sobre qué
   * versión del plan) y envía el evento de aprobación al playbook:
   * sendWorkflowEvent("PLAYBOOK", playbook_id, { type: eventoAprobacion(id),
   * payload: { approved, reason, metadata: { decision } } }). "cambiada" = approved: false.
   * Una decisión repetida e igual no hace nada.
   */
  async decidir(decision: Decision): Promise<void> {
    const v = validarDecision(this.state, decision);
    if (!v.ok) throw new Error(v.motivo);
    if (v.valor.repetida) return;

    const d = v.valor.decision;
    const t = d.hora || this.ahora();
    const actor = d.decidido_por === "sistema" ? actorAgente("sistema") : actorHumano(d.central);
    this.anotar({ tipo: "decision.tomada", payload: d, actor, t });
    // Cerrar el ciclo (#25): si la decisión ejecuta la acción (confirmar o cambiar; frenar o
    // rechazar no), se arma el aviso a las otras centrales sumadas. Queda en la bitácora como
    // simulado y no se entrega a nadie.
    for (const aviso of avisosAlDecidir(this.state, d, v.valor.propuesta)) {
      this.anotar({ tipo: "aviso.armado", payload: aviso, actor, t });
    }

    const playbook = this.state.incidente?.playbook_id;
    if (playbook) {
      const payload: ApprovalEventPayload = {
        approved: d.resultado === "confirmada",
        reason:
          d.resultado === "confirmada"
            ? `Confirmada por ${d.central}`
            : d.resultado === "frenada"
              ? (d.cambio ?? `Frenada por ${d.central}`)
              : (d.cambio ?? (d.rechazada ? `Rechazada por ${d.central}` : `Cambiada por ${d.central}`)),
        metadata: { decision: d },
      };
      try {
        await this.sendWorkflowEvent("PLAYBOOK", playbook, { type: eventoAprobacion(d.propuesta_id), payload });
      } catch (err) {
        console.error(`incidente ${this.name}: no se pudo avisar la decisión al playbook`, err);
      }
    }
    await this.notificarOrquestador();
  }

  /**
   * Cierra el incidente. Pasa por el supervisor y exige un operador de una central sumada,
   * o de una central de seguridad si todavía no se ha sumado ninguna.
   * Emite incidente.cerrado, guarda lo corroborado como hecho en D1 (hechos_cerrados), avisa
   * al orquestador, detiene los especialistas y termina el playbook.
   */
  async cerrar(datos: DatosCierre): Promise<Incidente> {
    const inc = this.incidenteActual();
    if (inc.estado === "cerrado") return inc;

    const actor = actorHumano(datos.central);
    const t = datos.t ?? this.ahora();
    const v = validarCierre(this.state, datos, actor);
    if (!v.ok) {
      this.auditar("incidente.cerrar", actor.rol, { resultado: "bloquear", motivo: v.motivo, central_aprueba: null }, { central: datos.central }, t);
      throw new Error(v.motivo);
    }

    const propuestas = this.state.propuestas;
    this.anotar({
      tipo: "incidente.cerrado",
      payload: { incidente_id: inc.id, operador: datos.operador, motivo: datos.motivo, corroborado: datos.corroborado },
      actor,
      t,
    });

    const hecho = hechoDeCierre(this.state, datos, t);
    if (hecho) {
      try {
        await this.env.DB.prepare(SQL_CREAR_HECHOS_CERRADOS).run();
        await this.env.DB.prepare(SQL_INSERTAR_HECHO_CERRADO).bind(...valoresHechoCerrado(hecho)).run();
      } catch (err) {
        console.error(`incidente ${this.name}: no se pudo guardar el hecho en D1`, err);
      }
    }
    await this.notificarOrquestador();
    await this.detenerTrabajo("Incidente cerrado", propuestas);
    return this.incidenteActual();
  }

  /**
   * Cierre del sistema: llegó al lugar la patrulla que se mandó a resolver (asignar_patrulla) y
   * CONFIG.autonomia.cerrar_al_llegar_patrulla está encendido. Anota incidente.cerrado con actor
   * agente (en la bitácora queda que lo cerró el sistema y por qué), no corroborado (no va a
   * hechos_cerrados: eso lo dice una persona), avisa al orquestador y detiene el trabajo.
   * Sin incidente o ya cerrado: no hace nada.
   */
  async cerrarPorLlegada(datos: { unidad_id: string; central: CentralId; llego_en: string }): Promise<Incidente | null> {
    const inc = this.state.incidente;
    if (!inc || inc.estado === "cerrado" || !CONFIG.autonomia.cerrar_al_llegar_patrulla) return inc;
    const propuestas = this.state.propuestas;
    this.anotar({
      tipo: "incidente.cerrado",
      payload: {
        incidente_id: inc.id,
        operador: "sistema",
        motivo: `Llegó ${datos.unidad_id} al lugar: incidente resuelto`,
        corroborado: false,
      },
      actor: actorAgente("tactico", "solo", datos.central),
      t: datos.llego_en,
    });
    await this.notificarOrquestador();
    await this.detenerTrabajo("Llegó la patrulla", propuestas);
    return this.incidenteActual();
  }

  /**
   * Archiva un incidente SIMULADO cuando el replay empieza de nuevo: anota incidente.cerrado
   * (operador "replay", no corroborado: no va a hechos_cerrados), detiene a los especialistas y
   * termina el playbook. Un incidente real no se toca: se cierra solo con cerrar().
   */
  async archivarSimulado(motivo: string): Promise<Incidente | null> {
    const inc = this.state.incidente;
    if (!inc || !inc.simulada || inc.estado === "cerrado") return inc;
    const t = this.ahora();
    const propuestas = this.state.propuestas;
    this.anotar({
      tipo: "incidente.cerrado",
      payload: { incidente_id: inc.id, operador: "replay", motivo, corroborado: false },
      actor: ACTORES.replay,
      t,
    });
    await this.detenerTrabajo("Replay reiniciado", propuestas);
    return this.incidenteActual();
  }

  /** Actualiza las bandejas, detiene a los especialistas y termina el playbook. */
  private async detenerTrabajo(motivo: string, propuestasAlCerrar: readonly Propuesta[]): Promise<void> {
    const inc = this.incidenteActual();
    for (const pendiente of propuestasAlCerrar.filter((p) => p.estado === "pendiente")) {
      await this.llamarCentral(pendiente.central, (c) => c.recibirPropuesta({ ...pendiente, estado: "vencida" }));
    }
    for (const esp of this.state.especialistas.filter((e) => e.estado === "trabajando")) {
      try {
        await (await especialista(this.env, inc.id, esp.rol)).detener(motivo);
      } catch (err) {
        console.error(`incidente ${this.name}: no se pudo detener ${esp.id}`, err);
      }
    }
    const playbook = inc.playbook_id;
    if (playbook) {
      try {
        await this.terminateWorkflow(playbook);
      } catch (err) {
        console.error(`incidente ${this.name}: no se pudo terminar el playbook`, err);
      }
    }
  }

  /** Eventos con seq mayor que `seq`, en orden. Para una central que se reconecta. */
  @callable({ description: "Eventos de la bitácora desde un seq" })
  async eventosDesde(seq: number): Promise<EventoCualquiera[]> {
    this.asegurarTablas();
    const desde = Number.isFinite(seq) ? seq : 0;
    return this.sql<{ evento: string }>`SELECT evento FROM bitacora WHERE seq > ${desde} ORDER BY seq`.map(
      (f) => JSON.parse(f.evento) as EventoCualquiera,
    );
  }

  /** Rebobinar: el expediente tal como estaba a la hora `t` (reduce la bitácora hasta t). */
  @callable({ description: "Expediente del incidente a una hora dada" })
  async estadoEn(t: string): Promise<Expediente> {
    if (Number.isNaN(Date.parse(t))) throw new Error(`Hora inválida: ${t}`);
    return reducirHasta(this.leerBitacora(), t);
  }

  /**
   * Lo que piensa y decide Argos en el caso, para una audiencia (VistaCaso.pensamiento). Lee solo
   * los tipos de evento que cuentan la historia (sin posiciones ni consultas) y devuelve líneas
   * cortas, no eventos: la respuesta queda acotada. Con `t`, hasta esa hora.
   */
  @callable({ description: "Lo que piensa y decide Argos en el caso, por audiencia" })
  async pensamientoPara(audiencia: Audiencia, t: string | null = null): Promise<LineaPensamiento[]> {
    this.asegurarTablas();
    const tipos = new Set<string>(TIPOS_PENSAMIENTO);
    const eventos = this.sql<{ tipo: string; evento: string }>`SELECT tipo, evento FROM bitacora WHERE tipo != 'unidad.actualizada' AND tipo != 'investigacion.consulta' ORDER BY seq`
      .filter((f) => tipos.has(f.tipo))
      .map((f) => JSON.parse(f.evento) as EventoCualquiera)
      .filter((e) => eventoVisible(e, audiencia))
      .map((e) => eventoPara(e, audiencia));
    return pensamientoDelCaso(eventos, t);
  }

  /** El expediente como lo ve una audiencia (una central, "carabineros" o "general"). */
  @callable({ description: "Expediente filtrado para una central" })
  async vistaPara(central: Audiencia): Promise<VistaIncidente> {
    return vistaPara(this.state, central);
  }

  /** Expediente completo actual. */
  @callable({ description: "Expediente completo del incidente" })
  async expediente(): Promise<Expediente> {
    return this.state;
  }

  /** Fila para el índice del orquestador. Null si aún no se abrió. */
  async resumen(): Promise<ResumenIncidente | null> {
    return resumenDe(this.state);
  }

  /**
   * Un especialista pide otro especialista con una pregunta y un plazo (pregunta que el
   * playbook no cubre). Emite especialista.lanzado y llama a EspecialistaAgent.iniciar().
   * Si ya hay uno trabajando con ese rol, devuelve su ID.
   */
  async pedirEspecialista(pedido: PedidoEspecialista): Promise<string> {
    const inc = this.incidenteActual();
    if (pedido.incidente_id !== inc.id) throw new Error(`El pedido es de otro incidente (${pedido.incidente_id})`);
    if (inc.estado === "cerrado") throw new Error(`El incidente ${inc.id} está cerrado`);

    const id = nombreEspecialista(inc.id, pedido.rol);
    if (this.state.especialistas.some((e) => e.id === id && e.estado === "trabajando")) return id;

    this.anotar({
      tipo: "especialista.lanzado",
      payload: { especialista_id: id, rol: pedido.rol, pregunta: pedido.pregunta, plazo: pedido.plazo },
      actor: ACTORES.playbook,
      t: this.ahora(),
    });
    try {
      await (await especialista(this.env, inc.id, pedido.rol)).iniciar(pedido);
    } catch (err) {
      console.error(`incidente ${this.name}: no se pudo iniciar ${id}`, err);
    }
    return id;
  }

  // ─── Bitácora ──────────────────────────────────────────────────────────────

  private asegurarTablas(): void {
    if (this.tablasListas) return;
    this.sql`CREATE TABLE IF NOT EXISTS bitacora (
      seq INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      t TEXT NOT NULL,
      tipo TEXT NOT NULL,
      evento TEXT NOT NULL
    )`;
    this.sql`CREATE TABLE IF NOT EXISTS auditoria (
      n INTEGER PRIMARY KEY AUTOINCREMENT,
      t TEXT NOT NULL,
      accion TEXT NOT NULL,
      actor TEXT NOT NULL,
      resultado TEXT NOT NULL,
      motivo TEXT NOT NULL,
      detalle TEXT NOT NULL
    )`;
    this.tablasListas = true;
  }

  private ultimoSeq(): number {
    this.asegurarTablas();
    return this.sql<{ ultimo: number | null }>`SELECT MAX(seq) AS ultimo FROM bitacora`[0]?.ultimo ?? 0;
  }

  private leerBitacora(): EventoCualquiera[] {
    this.asegurarTablas();
    return this.sql<{ evento: string }>`SELECT evento FROM bitacora ORDER BY seq`.map(
      (f) => JSON.parse(f.evento) as EventoCualquiera,
    );
  }

  /**
   * Anota un evento: seq, SQLite, setState y WebSocket. Síncrono a propósito: entre leer el
   * último seq y guardar no hay await, así dos llamadas no comparten seq.
   * Idempotente por `datos.id` (el replay usa IDs deterministas).
   */
  private anotar<T extends TipoEvento>(datos: DatosEvento<T>): EventoCualquiera {
    return this.anotarNuevo(datos).evento;
  }

  /** Como anotar(), pero dice si el evento es nuevo (false: ya estaba por su `id`). */
  private anotarNuevo<T extends TipoEvento>(datos: DatosEvento<T>): { evento: EventoCualquiera; nuevo: boolean } {
    this.asegurarTablas();
    if (datos.id) {
      const previo = this.sql<{ evento: string }>`SELECT evento FROM bitacora WHERE id = ${datos.id}`[0];
      if (previo) return { evento: JSON.parse(previo.evento) as EventoCualquiera, nuevo: false };
    }
    const seq = this.ultimoSeq() + 1;
    const evento = crearEvento({ ...datos, incidente_id: this.name, t: datos.t ?? this.ahora() }, seq) as EventoCualquiera;
    this.sql`INSERT INTO bitacora (seq, id, t, tipo, evento)
      VALUES (${seq}, ${evento.id}, ${evento.t}, ${evento.tipo}, ${JSON.stringify(evento)})`;
    this.setState(aplicarEvento(this.state, evento));
    this.difundir(evento);
    if (this.state.incidente?.simulada) {
      this.revisarPlazosSimulados(evento.t).catch((err) =>
        console.error(`incidente ${this.name}: no se pudieron revisar los plazos simulados`, err),
      );
    }
    return { evento, nuevo: true };
  }

  /**
   * D22: el replay no tiene reloj. En un incidente simulado, el plazo de cada aprobación
   * cuenta en la hora del escenario: cuando un evento llega con una hora posterior a
   * `vence_en`, se avisa al playbook que la propuesta venció (metadata.vencida). El playbook
   * la registra como aprobacion.vencida y propone escalar, igual que con el plazo real.
   */
  private async revisarPlazosSimulados(t: string): Promise<void> {
    const playbook = this.state.incidente?.playbook_id;
    if (!playbook) return;
    for (const p of vencidasEnEscenario(this.state, t)) {
      if (this.vencidasAvisadas.has(p.id)) continue;
      this.vencidasAvisadas.add(p.id);
      const payload: ApprovalEventPayload = {
        approved: false,
        reason: `Venció el plazo para decidir (hora del escenario ${p.vence_en})`,
        metadata: { vencida: true },
      };
      try {
        await this.sendWorkflowEvent("PLAYBOOK", playbook, { type: eventoAprobacion(p.id), payload });
      } catch (err) {
        console.error(`incidente ${this.name}: no se pudo avisar el vencimiento de ${p.id}`, err);
      }
    }
  }

  /**
   * Anota y reacciona (tramos, límites, centrales sumadas). Un evento repetido (mismo `id`,
   * por ejemplo un reintento del playbook) no vuelve a reaccionar.
   */
  private async registrar(datos: DatosEventoCualquiera): Promise<EventoCualquiera> {
    const { evento, nuevo } = this.anotarNuevo(datos as DatosEvento<TipoEvento>);
    if (nuevo) await this.reaccionar(evento);
    return evento;
  }

  /**
   * Manda el evento a cada conexión que lo puede ver y, a todas, su vista: ninguna recibe el
   * state del SDK.
   */
  private difundir(evento: EventoCualquiera): void {
    const vistas = new Map<Audiencia, string>();
    for (const conexion of this.getConnections()) {
      try {
        const audiencia = audienciaDeUri(conexion.uri);
        if (eventoVisible(evento, audiencia)) {
          conexion.send(JSON.stringify({ tipo: "evento", evento: eventoPara(evento, audiencia) } satisfies MensajeWs));
        }
        let vista = vistas.get(audiencia);
        if (!vista) {
          vista = JSON.stringify({ tipo: "vista", vista: vistaPara(this.state, audiencia) } satisfies MensajeWs);
          vistas.set(audiencia, vista);
        }
        conexion.send(vista);
      } catch (err) {
        console.error(`incidente ${this.name}: no se pudo enviar a ${conexion.id}`, err);
      }
    }
  }

  private async reaccionar(e: EventoCualquiera): Promise<void> {
    const inc = this.state.incidente;
    if (!inc) return;
    switch (e.tipo) {
      case "central.sumada":
        await this.llamarCentral(e.payload.central, (c) => c.incidenteSumado(inc.id, e.payload));
        return;
      case "plan_tactico.propuesto":
        // ID determinista derivado del plan: un reintento no duplica tramos.
        for (const tramo of detectarSinCobertura(e.payload)) {
          const id = await idDeterminista("evt", `${e.id}:tramo:${tramo.ruta}:${tramo.comuna}`);
          await this.registrar({ tipo: "tramo.sin_cobertura", payload: tramo, actor: ACTORES.tactico, t: e.t, id });
        }
        return;
      case "tramo.sin_cobertura": {
        const suma = sumaPorTramo(inc, e.payload);
        if (suma) await this.sumarAutomatico(suma, e.t);
        return;
      }
      case "limite.cruzado": {
        const suma = sumaPorLimite(inc, e.payload.hacia);
        if (suma) await this.sumarAutomatico(suma, e.t);
        return;
      }
      case "hallazgo.agregado":
      case "incidente.actualizado":
        await this.revisarArma(e.t);
        return;
      case "aprobacion.vencida": {
        // La bandeja de la central saca la propuesta de las pendientes (recibirPropuesta reemplaza por id).
        const p = this.state.propuestas.find((x) => x.id === e.payload.propuesta_id);
        if (p) await this.llamarCentral(p.central, (c) => c.recibirPropuesta(p));
        return;
      }
      default:
        return;
    }
  }

  // ─── Centrales y avisos ────────────────────────────────────────────────────

  /** Suma sin pasar por el supervisor (la central de origen, o una acción ya aprobada). */
  private async sumarInterno(centralId: CentralId, motivo: string, noConfirmado: boolean, t: string): Promise<CentralSumada> {
    const inc = this.incidenteActual();
    const previa = inc.centrales.find((c) => c.central === centralId);
    if (previa) return previa;
    if (centralId === CENTRAL_GENERAL || !centralActiva(centralId)) {
      // La vista general ya ve todo: no se suma. Una central fuera de la etapa no opera.
      return { central: centralId, motivo, sumada_en: t, no_confirmado: noConfirmado, unidades: [] };
    }
    const sumada: CentralSumada = { central: centralId, motivo, sumada_en: t, no_confirmado: noConfirmado, unidades: [] };
    await this.registrar({ tipo: "central.sumada", payload: sumada, actor: ACTORES.orquestador, t });
    return sumada;
  }

  /**
   * Suma que propone el sistema: pasa por el supervisor. Si falta respaldo (sin llamada ni 2
   * fuentes) o Jev da menos de 0,8 (D16), no suma: avisa a la central que aprueba para que
   * decida una persona.
   */
  private async sumarAutomatico(suma: SumaSugerida, t: string): Promise<void> {
    const inc = this.incidenteActual();
    const accion: Accion = {
      tipo: "central.sumar",
      incidente_id: inc.id,
      actor: ACTORES.orquestador,
      motivo: suma.motivo,
      central: suma.central,
    };
    const veredicto = evaluarAccion(accion, { incidente_del_agente: inc.id, incidente: inc });
    this.auditar(accion.tipo, accion.actor.rol, veredicto, { central: suma.central }, t);

    if (veredicto.resultado === "ejecutar" || veredicto.resultado === "ejecutar_no_confirmado") {
      await this.sumarInterno(suma.central, suma.motivo, true, t);
    } else if (veredicto.resultado === "aprobacion" && veredicto.central_aprueba && veredicto.central_aprueba !== suma.central) {
      await this.enviarAviso(
        veredicto.central_aprueba,
        `Sugerencia: sumar a ${suma.central}. ${suma.motivo}. ${veredicto.motivo}.`,
        veredicto.motivo,
        false,
        t,
      );
    }
  }

  /** Si hay un arma: suma a Carabineros y le avisa (no confirmado). Pasa por el supervisor. */
  private async revisarArma(t: string): Promise<void> {
    const inc = this.state.incidente;
    if (!inc || inc.estado === "cerrado") return;
    const suma = sumaPorArma(inc);
    if (!suma) return;
    await this.sumarAutomatico(suma, t);
    if (!this.incidenteActual().centrales.some((c) => c.central === suma.central)) return;

    const accion: Accion = {
      tipo: "aviso.enviar",
      incidente_id: inc.id,
      actor: ACTORES.orquestador,
      motivo: suma.motivo,
      destino: suma.central,
      texto: textoAvisoArma(this.incidenteActual()),
    };
    const veredicto = evaluarAccion(accion, { incidente_del_agente: inc.id, incidente: this.incidenteActual() });
    this.auditar(accion.tipo, accion.actor.rol, veredicto, { destino: suma.central }, t);
    if (veredicto.resultado === "ejecutar" || veredicto.resultado === "ejecutar_no_confirmado") {
      await this.enviarAviso(accion.destino, accion.texto, accion.motivo, true, t);
    }
  }

  private async enviarAviso(destino: CentralId, texto: string, motivo: string, noConfirmado: boolean, t: string): Promise<void> {
    const aviso = { incidente_id: this.name, destino, texto, motivo, no_confirmado: noConfirmado, enviado_en: t };
    this.anotar({ tipo: "aviso.enviado", payload: aviso, actor: ACTORES.orquestador, t });
    await this.llamarCentral(destino, (c) => c.recibirAviso(aviso));
  }

  /** Ejecuta una propuesta que el supervisor dejó pasar sin aprobación. */
  private async ejecutarPropuesta(p: Propuesta, veredicto: VeredictoSupervisor, t: string): Promise<void> {
    const noConfirmado = veredicto.resultado === "ejecutar_no_confirmado";
    if (p.accion === "aviso.enviar") await this.enviarAviso(p.central, p.motivo, veredicto.motivo, noConfirmado, t);
    else if (p.accion === "central.sumar") await this.sumarInterno(p.central, p.motivo, noConfirmado, t);
  }

  private async llamarCentral(id: CentralId, llamar: (c: DurableObjectStub<CentralAgent>) => Promise<unknown>): Promise<void> {
    try {
      await llamar(await central(this.env, id));
    } catch (err) {
      console.error(`incidente ${this.name}: no se pudo avisar a la central ${id}`, err);
    }
  }

  // ─── Playbook y orquestador ────────────────────────────────────────────────

  private async lanzarPlaybook(t: string): Promise<void> {
    const inc = this.incidenteActual();
    if (inc.playbook_id || !inc.tipo) return;
    try {
      const id = await this.runWorkflow("PLAYBOOK", { incidente_id: inc.id, tipo: inc.tipo }, { metadata: { incidente_id: inc.id } });
      const actual = this.incidenteActual();
      this.anotar({
        tipo: "incidente.actualizado",
        payload: { ...actual, playbook_id: id, version: actual.version + 1, actualizado_en: t },
        actor: ACTORES.playbook,
        t,
      });
    } catch (err) {
      console.error(`incidente ${this.name}: no se pudo lanzar el playbook`, err);
    }
  }

  /**
   * Lanza el playbook "banda" para una serie (lo pide el orquestador). Usa este incidente como
   * expediente: el playbook banda no tiene plan de despacho, solo especialistas (Serie, Patrón)
   * y mensajes. ID de workflow fijo por serie: un segundo pedido no lanza otro.
   */
  async lanzarPlaybookBanda(serie: Serie): Promise<string | null> {
    const inc = this.state.incidente;
    if (!inc || inc.estado === "cerrado" || !serie.incidentes.includes(inc.id)) return null;
    const id = `banda-${serie.id}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64);
    try {
      await this.runWorkflow("PLAYBOOK", { incidente_id: inc.id, tipo: "banda" }, { id, metadata: { incidente_id: inc.id, serie: serie.id } });
    } catch (err) {
      console.error(`incidente ${this.name}: no se pudo lanzar el playbook banda de ${serie.id}`, err);
      return null;
    }
    this.anotar({
      tipo: "investigacion.consulta",
      payload: {
        id: await idDeterminista("con", `banda:${serie.id}`),
        incidente_id: inc.id,
        especialista: "orquestador",
        herramienta: "playbook_banda",
        consulta: `Serie de ${serie.incidentes.length} incidentes en ${serie.comunas.length} comunas`,
        resumen_resultado: "Se lanzó el playbook Banda (serie)",
        hora: this.ahora(),
      },
      actor: ACTORES.orquestador,
      id: await idDeterminista("evt", `banda:${inc.id}:${serie.id}`),
    });
    return id;
  }

  private async replanificar(motivo: string): Promise<void> {
    const inc = this.state.incidente;
    if (!inc?.playbook_id || inc.estado === "cerrado") return;
    // Con el final del mundo (atrapado o escapó) no hay a quién perseguir: un plan nuevo
    // despacharía otra unidad tras la ventana de veto (D32) con el caso ya resuelto.
    if (this.state.hallazgos.some(esFinalDelMundo)) return;
    const payload: PayloadReplanificar = { version: inc.version, motivo };
    try {
      await this.sendWorkflowEvent("PLAYBOOK", inc.playbook_id, { type: EVENTO_REPLANIFICAR, payload });
    } catch (err) {
      console.error(`incidente ${this.name}: no se pudo pedir un plan nuevo`, err);
    }
  }

  /** Manda el resumen al orquestador si cambió desde el último envío. */
  private async notificarOrquestador(): Promise<void> {
    const resumen = resumenDe(this.state);
    if (!resumen) return;
    const clave = JSON.stringify(resumen);
    if (clave === this.ultimoResumen) return;
    this.ultimoResumen = clave;
    try {
      await (await orquestador(this.env)).notificarIncidente(resumen);
    } catch (err) {
      this.ultimoResumen = null;
      console.error(`incidente ${this.name}: no se pudo avisar al orquestador`, err);
    }
  }

  // ─── Auxiliares ────────────────────────────────────────────────────────────

  private incidenteActual(): Incidente {
    const inc = this.state.incidente;
    if (!inc) throw new Error(`El incidente ${this.name} no está abierto`);
    return inc;
  }

  /** Hora para los eventos. En replay, la última hora simulada de la bitácora. */
  private ahora(): string {
    if (this.env.MODO === "replay" && this.state.t) return this.state.t;
    return new Date().toISOString();
  }

  /** Registra cada acción revisada por el supervisor. Las bloqueadas van también al log. */
  private auditar(accion: string, actor: string, v: VeredictoSupervisor, detalle: Record<string, unknown>, t: string): void {
    this.asegurarTablas();
    this.sql`INSERT INTO auditoria (t, accion, actor, resultado, motivo, detalle)
      VALUES (${t}, ${accion}, ${actor}, ${v.resultado}, ${v.motivo}, ${JSON.stringify(detalle)})`;
    if (v.resultado === "bloquear") console.warn(`incidente ${this.name}: bloqueada ${accion} de ${actor}: ${v.motivo}`);
  }
}
