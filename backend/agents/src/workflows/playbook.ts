// PlaybookWorkflow: el playbook de un incidente, durable. Uno por incidente.
// Dueño: playbook. Lógica pura en src/playbooks/** (qué lanza cada tipo, política, mensajes),
// src/especialistas/** y src/tactico/** (plan táctico, dueño: tactico).
//
// Lo lanza IncidenteAgent.abrir() con this.runWorkflow("PLAYBOOK", { incidente_id, tipo }).
// this.agent es el stub de ese IncidenteAgent.
//
// clasificar ─► lanzar especialistas en paralelo ─► esperar hallazgos ─► plan táctico ─►
// propuestas ─► (aprobación) ─► volver a planificar con cada señal
//
// 1. Especialistas: un EspecialistaAgent por rol del playbook, más el Contradictor siempre.
//    Se registran con this.agent.registrarEvento({ tipo: "especialista.lanzado", ... }).
// 2. Plan táctico (código, no LLM): rutas, zona, puntos de intercepción y asignación con el
//    GPS de cada CentralAgent. Se registra con prediccion/zona/plan_tactico.
// 3. Propuestas: una por unidad, cada una a la central dueña. this.agent.proponer() las pasa
//    por el supervisor (evaluarAccion). El LLM redacta el mensaje de cada audiencia.
// 4. Aprobación: cada propuesta "aprobacion" espera su propio evento,
//    eventoAprobacion(propuesta.id), con el payload de waitForApproval
//    ({ approved, reason, metadata }). Se espera con step.waitForEvent y no con
//    this.waitForApproval porque "cambiada" (approved: false) no es un error: waitForApproval
//    llamaría a reportError y el agente marcaría el workflow como fallido.
//    Si vence: aprobacion.vencida y se propone escalar a Carabineros.
// 5. Señal nueva: IncidenteAgent manda un evento de tipo EVENTO_REPLANIFICAR y el workflow
//    vuelve al paso 2 (step.waitForEvent). La espera corre en paralelo con las decisiones
//    (Promise.race): una señal nueva no espera a que se decidan las propuestas. El plan nuevo
//    reemplaza al anterior: sus propuestas pendientes vencen (aprobacion.vencida sin escalar).
//    Si el incidente está cerrado, termina.

import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from "agents/workflows";
import type { IncidenteAgent, ResultadoPropuesta } from "../agentes/incidente";
import { esPropuestaDelMundo } from "../mundo/reobjetivo";
import { COMUNAS_ETAPA, CONFIG } from "../config";
import { enRelojReal } from "../copiloto/central";
import type { CentralId, Expediente, PlanTactico, Propuesta, TipoPlaybook, Unidad } from "../contrato";
import { duracionASegundos } from "../especialistas/expediente";
import { ROLES } from "../especialistas/roles";
import { ACTORES } from "../eventos";
import { eventoAprobacion, idDeterminista, nombreEspecialista } from "../ids";
import { especialistasDe, PARAMS_PLAYBOOK, playbookDe, type DefinicionPlaybook } from "../playbooks/definiciones";
import { redactarMensaje } from "../playbooks/mensajes";
import { ajusteRutasDelAgente, ajustesAsignacion } from "../playbooks/agentes-ia";
import { historialDelPlan } from "../historial/contexto";
import { armarPlan } from "../playbooks/plan";
import { depurarPlan } from "../playbooks/replan";
import {
  ajustarPropuesta,
  audienciasDe,
  avisosDelPlaybook,
  centralesAlInicio,
  centralesDelPlan,
  conVencimiento,
  hayArma,
  propuestaEscalar,
  type CentralASumar,
} from "../playbooks/politica";
import { central, especialista } from "../stubs";
import { clienteRutas, configurarRutas } from "../tactico";
import { llamadaDeDemo } from "../tactico/corte-demo";

/**
 * Parámetros que pasa IncidenteAgent a runWorkflow. El SDK les suma sus campos internos
 * (agente de origen); no crees el workflow con env.PLAYBOOK.create, usa runWorkflow.
 */
export interface ParamsPlaybook {
  incidente_id: string;
  tipo: TipoPlaybook;
}

/** Tipo del evento que manda IncidenteAgent cuando hay una señal nueva o un hallazgo clave. */
export const EVENTO_REPLANIFICAR = "replanificar";

/** Payload del evento EVENTO_REPLANIFICAR. */
export interface PayloadReplanificar {
  /** Versión del incidente que gatilla el nuevo plan. */
  version: number;
  motivo: string;
}

/** Lo que devuelve el workflow al terminar (incidente cerrado). */
export interface ResultadoPlaybook {
  incidente_id: string;
  planes: number;
  propuestas: number;
  aprobadas: number;
  cambiadas: number;
  vencidas: number;
  /** Ejecutadas por el sistema tras la ventana de veto (D32). */
  automaticas: number;
  /** Frenadas por el operador dentro de la ventana de veto (D32). */
  frenadas: number;
}

type ResultadoEspera = "confirmada" | "cambiada" | "frenada" | "vencida";

/**
 * Lo que se lee del evento de aprobación. Es parte de ApprovalEventPayload de agents/workflows
 * ({ approved, reason, metadata }); metadata no se lee aquí: la decisión ya está en la bitácora.
 */
interface PayloadAprobacion {
  approved: boolean;
  reason?: string;
  /** IncidenteAgent la marca así cuando vence el plazo en la hora del escenario (simulado). */
  metadata?: { vencida?: boolean; decision?: { resultado?: string } };
}

/** Lo que deja el paso de plan de un ciclo. Serializable (lo guarda Workflows). */
interface SalidaCiclo {
  propuestas: Propuesta[];
  version: number;
  /** Propuestas del plan anterior que siguen igual en su ventana de veto: no se esperan otra vez. */
  heredadas?: string[];
}

/** Hora del registro: en un incidente simulado, la del último evento (hora simulada). */
function horaDe(e: Expediente): string {
  return e.incidente?.simulada && e.t ? e.t : new Date().toISOString();
}

export class PlaybookWorkflow extends AgentWorkflow<IncidenteAgent, ParamsPlaybook> {
  async run(event: AgentWorkflowEvent<ParamsPlaybook>, step: AgentWorkflowStep): Promise<ResultadoPlaybook> {
    const { incidente_id } = event.payload;
    configurarRutas(this.env);
    const cuenta: ResultadoPlaybook = { incidente_id, planes: 0, propuestas: 0, aprobadas: 0, cambiadas: 0, vencidas: 0, automaticas: 0, frenadas: 0 };

    // 1. Clasificar: el tipo lo decidió Jev al abrir. Si el incidente cambió de tipo, manda el incidente.
    const tipo = await step.do("clasificar", async () => {
      const e = await this.expediente();
      if (event.payload.tipo !== "banda" && e.incidente?.tipo && e.incidente.tipo !== event.payload.tipo) return e.incidente.tipo;
      return event.payload.tipo;
    });
    const def = playbookDe(tipo);

    // Centrales que el playbook suma desde el inicio (origen, fuerzas, Carabineros con arma).
    await step.do("sumar-centrales", async () => {
      const e = await this.expediente();
      for (const c of centralesAlInicio(def, e, COMUNAS_ETAPA)) await this.sumar(c);
    });

    // 2. Lanzar especialistas en paralelo. El Contradictor va siempre.
    const roles = especialistasDe(def);
    await Promise.all(roles.map((rol) => step.do(`lanzar-${rol}`, () => this.lanzar(incidente_id, rol))));

    // 3. Esperar hallazgos, con plazo. En el ensayo el auto ya está en marcha:
    // los especialistas trabajan mientras el plan usa los datos de la llamada.
    const planInmediato = def.plan === "huida" && this.env.MODO === "replay" && await step.do("plan-inmediato-ensayo", async () => {
      const llamada = llamadaDeDemo(await this.expediente());
      return !!llamada && enRelojReal(llamada.recibida_en, Date.now());
    });
    const intervalo = duracionASegundos(PARAMS_PLAYBOOK.intervalo_revision, 15);
    const revisiones = planInmediato ? 0 : Math.max(1, Math.ceil(PARAMS_PLAYBOOK.espera_hallazgos_s / intervalo));
    for (let i = 0; i < revisiones; i++) {
      const listos = await step.do(`revisar-hallazgos-${i}`, async () => {
        const e = await this.expediente();
        return this.especialistasListos(e);
      });
      if (listos) break;
      await step.sleep(`pausa-hallazgos-${i}`, PARAMS_PLAYBOOK.intervalo_revision);
    }

    // 4 a 6. Plan, propuestas, mensajes y aprobaciones. Vuelve a planificar con cada señal:
    // una señal nueva no espera a que se decidan las propuestas del plan anterior.
    for (let ciclo = 0; ciclo < PARAMS_PLAYBOOK.max_ciclos; ciclo++) {
      const cerrado = await this.ciclo(step, ciclo, def, cuenta);
      if (cerrado) break;
      const abierto = await step.do(`estado-${ciclo}`, async () => (await this.expediente()).incidente?.estado === "abierto");
      if (!abierto) break;
    }

    // Fin: detener a los especialistas que sigan trabajando.
    await step.do("detener-especialistas", async () => {
      const e = await this.expediente();
      await Promise.all(
        e.especialistas
          .filter((x) => x.estado === "trabajando")
          .map(async (x) => (await especialista(this.env, incidente_id, x.rol)).detener("El playbook terminó")),
      );
    });
    return cuenta;
  }

  // ─── Un ciclo de plan ──────────────────────────────────────────────────────

  /** Plan táctico, propuestas, mensajes y aprobaciones. Devuelve true si el playbook debe terminar
   *  (incidente cerrado o sin señales nuevas en la espera). */
  private async ciclo(step: AgentWorkflowStep, ciclo: number, def: DefinicionPlaybook, cuenta: ResultadoPlaybook): Promise<boolean> {
    const plazo_s = duracionASegundos(CONFIG.aprobacion.plazo, 180);

    // Plan táctico (código) y propuestas ajustadas a cada fuerza.
    const salida = await step.do(`plan-${ciclo}`, async (): Promise<SalidaCiclo | null> => {
      const e = await this.expediente();
      const inc = e.incidente;
      if (!inc || inc.estado === "cerrado") return null;
      const ahora = horaDe(e);
      const ctx = { ahora, plazo_s };
      const arma = hayArma(e);

      let plan: PlanTactico | null = null;
      let propuestas: Propuesta[] = [];
      let heredadas: string[] = [];
      const sumar: CentralASumar[] = [];
      if (def.plan !== "ninguno") {
        const unidades = await this.unidades(e);
        // #26: hechos recientes con punto propio cerca del origen (D1), para el término historial.
        const historial = await historialDelPlan(this.env.DB, e);
        if (historial.nota) console.info(`${inc.id} ciclo ${ciclo}: ${historial.nota}`);
        const r = await armarPlan({
          expediente: e,
          unidades,
          ahora,
          ahora_demo: this.env.MODO === "replay" && inc.simulada && enRelojReal(inc.abierto_en, Date.now())
            ? () => new Date().toISOString()
            : undefined,
          tipo_plan: def.plan,
          // D20: fixtures, o Mapbox si falta la fixture (mixto). En replay, siempre fixtures.
          cliente: clienteRutas(),
          // T28 (CONFIG.agentes_ia.rutas): el agente ajusta la distribución, no elige una ruta.
          ajustarRutas: CONFIG.agentes_ia.rutas ? ajusteRutasDelAgente(this.env, e) : undefined,
          hechos: historial.hechos,
          nota_historial: historial.nota,
        });
        if (r) {
          // Confirmadas, frenadas, del mundo vivo y la misma acción que sigue en su ventana de
          // veto: ver playbooks/replan.ts.
          const depurado = depurarPlan(
            r.propuestas
              .map((p) => ajustarPropuesta(p, def, arma))
              .filter((p): p is Propuesta => p !== null)
              .map((p) => conVencimiento(p, ctx)),
            e.propuestas,
            e.decisiones,
            Date.now(),
          );
          propuestas = depurado.propuestas;
          heredadas = depurado.heredadas;
          // T31 (CONFIG.agentes_ia.asignacion): los ajustes del agente entran como propuestas
          // extra con aprobación, por el mismo camino. La heurística no se toca.
          if (CONFIG.agentes_ia.asignacion && propuestas.length) {
            propuestas = [...propuestas, ...(await ajustesAsignacion(this.env, propuestas, e))];
          }
          plan = { ...r.plan, propuestas: propuestas.map((p) => p.id) };
          await this.registrarPlan(plan, ciclo, ahora);
          if (r.limite_cruzado) {
            await this.agent.registrarEvento({
              tipo: "limite.cruzado",
              payload: r.limite_cruzado,
              actor: ACTORES.tactico,
              incidente_id: inc.id,
              t: ahora,
              id: await idDeterminista("evt", `limite:${inc.id}:${r.limite_cruzado.desde}:${r.limite_cruzado.hacia}`),
            });
          }
          // D19 (CONFIG.sumar_central): la ruta probable entra a la comuna o está cerca del límite.
          sumar.push(...r.centrales_a_sumar);
        }
      }
      const ya = new Set(inc.centrales.map((c) => c.central));
      for (const c of [...sumar, ...centralesDelPlan(plan ?? { sin_cobertura: [] }, propuestas, inc)]) {
        if (ya.has(c.central)) continue;
        ya.add(c.central);
        await this.sumar(c);
      }

      // Un plan nuevo reemplaza al anterior: sus propuestas que siguen pendientes vencen
      // (aprobacion.vencida sin escalar). La central las saca de su bandeja. Un playbook sin
      // plan (por ejemplo "banda", que corre junto al playbook del incidente) no reemplaza nada.
      // La patrulla más cercana y el re-objetivo no son del plan: no vencen con él.
      const nuevas = new Set(propuestas.map((p) => p.id));
      const reemplazadas = def.plan === "ninguno" ? [] : e.propuestas.filter((x) => x.estado === "pendiente" && !nuevas.has(x.id) && !esPropuestaDelMundo(x));
      for (const p of reemplazadas) {
        await this.agent.registrarEvento({
          tipo: "aprobacion.vencida",
          payload: { propuesta_id: p.id, central: p.central, propuesta_escalar: null },
          actor: ACTORES.playbook,
          incidente_id: inc.id,
          t: ahora,
          id: await idDeterminista("evt", `reemplazada:${p.id}`),
        });
      }

      const avisos = ciclo === 0 ? await avisosDelPlaybook(def, e, COMUNAS_ETAPA, ctx) : [];
      return { propuestas: [...avisos, ...propuestas], version: inc.version, heredadas };
    });
    if (!salida) return true;
    cuenta.planes += 1;

    // Cada propuesta pasa por el supervisor en IncidenteAgent.proponer().
    const resultados: ResultadoPropuesta[] = salida.propuestas.length
      ? await step.do(`proponer-${ciclo}`, async () => (await this.agent.proponer(salida.propuestas)) as ResultadoPropuesta[])
      : [];
    cuenta.propuestas += salida.propuestas.length;

    // Mensajes por audiencia: el LLM redacta, el auditor marca, la limpieza protege.
    const audiencias = await step.do(`audiencias-${ciclo}`, async () => {
      const e = await this.expediente();
      return audienciasDe(def, e.incidente, salida.propuestas);
    });
    for (const audiencia of audiencias) {
      await step.do(`mensaje-${ciclo}-${audiencia}`, async () => {
        const e = await this.expediente();
        const ahora = horaDe(e);
        const r = await redactarMensaje(this.env, audiencia, def, e, e.plan, salida.propuestas, ahora);
        // Sin cambios para esa audiencia (mismo texto y mismas propuestas): no se repite.
        const previo = e.mensajes.filter((m) => m.audiencia === audiencia).at(-1);
        if (previo && previo.texto === r.mensaje.texto && previo.propuestas.join() === r.mensaje.propuestas.join()) return;
        await this.agent.registrarEvento({
          tipo: "mensaje.emitido",
          payload: r.mensaje,
          actor: ACTORES.playbook,
          incidente_id: e.incidente?.id ?? null,
          t: ahora,
          // El playbook banda corre junto al del incidente: sus mensajes llevan otro ID.
          id: await idDeterminista("evt", `mensaje:${def.tipo === "banda" ? "banda:" : ""}${e.incidente?.id}:${ciclo}:${audiencia}`),
        });
      });
    }

    // Aprobaciones y ventanas de veto: cada propuesta que espera a una persona o al sistema
    // (D32), en paralelo. Una propuesta igual a una de un ciclo anterior (mismo ID) que ya se
    // decidió no se vuelve a esperar.
    const porId = new Map(salida.propuestas.map((p) => [p.id, p]));
    const veredictos = new Map(resultados.map((r) => [r.propuesta_id, r.veredicto]));
    // Las heredadas ya se esperaron en un ciclo anterior; las cierra IncidenteAgent.cerrarVentana.
    const heredadas = new Set(salida.heredadas ?? []);
    const esperan = resultados
      .filter((r) => r.veredicto.resultado === "aprobacion" || r.veredicto.resultado === "ejecutar_con_veto")
      .map((r) => r.propuesta_id)
      .filter((id) => !heredadas.has(id));
    const veto = new Set(
      resultados.filter((r) => r.veredicto.resultado === "ejecutar_con_veto").map((r) => r.propuesta_id),
    );
    const vigentes = esperan.length
      ? await step.do(`pendientes-${ciclo}`, async () => {
          const e = await this.expediente();
          const estado = new Map(e.propuestas.map((p) => [p.id, p.estado]));
          return esperan.filter((id) => (estado.get(id) ?? "pendiente") === "pendiente");
        })
      : [];
    const pendientes = vigentes.map((id) => porId.get(id)).filter((p): p is Propuesta => !!p);

    // Señal nueva: el incidente manda EVENTO_REPLANIFICAR. Se espera UNA vez por ciclo, en
    // paralelo con las decisiones: la que llegue primero manda. El ganador se fija en un paso
    // para que la re-ejecución del workflow tome siempre el mismo camino.
    const replan = this.esperarReplan(step, ciclo, salida.version);
    const decisiones = this.esperarDecisiones(step, pendientes, veto);
    const primero = await Promise.race([decisiones.then(() => "decididas" as const), replan]);
    const ganador = await step.do(`espera-${ciclo}`, async () => primero);
    // Sin señal nueva en toda la espera: el playbook termina (ver fin de ciclo()).
    if (ganador === "sin_senal") return true;
    // El plan siguiente reemplaza a este: sus propuestas pendientes vencen en plan-(n+1).
    if (ganador !== "decididas") return false;
    const resultadosEspera = await decisiones;

    // Si vence el plazo, se propone escalar a Carabineros (una vez por propuesta). Con la ventana
    // de veto (D32), vencer no escala: el sistema ejecuta la acción sola.
    const vencidas: Propuesta[] = [];
    for (const { p, resultado } of resultadosEspera) {
      if (resultado === "confirmada") cuenta.aprobadas += 1;
      else if (resultado === "cambiada") cuenta.cambiadas += 1;
      else if (resultado === "frenada") cuenta.frenadas += 1;
      else if (veredictos.get(p.id)?.resultado === "ejecutar_con_veto") {
        await step.do(`sistema-${p.id}`, async () => {
          await this.agent.ejecutarAutomatico(p);
        });
        cuenta.automaticas += 1;
      } else {
        cuenta.vencidas += 1;
        vencidas.push(p);
      }
    }

    // Si vence el plazo, se propone escalar a Carabineros (una vez por propuesta).
    const escalar: Propuesta[] = [];
    for (const p of vencidas.slice(0, PARAMS_PLAYBOOK.max_escalamientos)) {
      const nueva = await step.do(`vencida-${p.id}`, async () => {
        const e = await this.expediente();
        const ahora = horaDe(e);
        const propuesta = await propuestaEscalar(p, { ahora, plazo_s });
        await this.agent.registrarEvento({
          tipo: "aprobacion.vencida",
          payload: { propuesta_id: p.id, central: p.central, propuesta_escalar: propuesta?.id ?? null },
          actor: ACTORES.playbook,
          incidente_id: p.incidente_id,
          t: ahora,
          id: await idDeterminista("evt", `vencida:${p.id}`),
        });
        if (propuesta) await this.sumar({ central: propuesta.central, motivo: `Venció el plazo de ${p.central}: se escala a Carabineros` });
        return propuesta;
      });
      if (nueva) escalar.push(nueva);
    }
    if (escalar.length) {
      const r = await step.do(`escalar-${ciclo}`, async () => (await this.agent.proponer(escalar)) as ResultadoPropuesta[]);
      cuenta.propuestas += escalar.length;
      const ids = new Set(r.filter((x) => x.veredicto.resultado === "aprobacion").map((x) => x.propuesta_id));
      const escalamiento = this.esperarDecisiones(step, escalar.filter((p) => ids.has(p.id)), new Set());
      const otra = await Promise.race([escalamiento.then(() => "decididas" as const), replan]);
      const tras = await step.do(`espera-escalar-${ciclo}`, async () => otra);
      if (tras === "sin_senal") return true;
      if (tras !== "decididas") return false;
    }
    // Sin señal nueva en PARAMS_PLAYBOOK.espera_replanificar, el playbook termina en vez de
    // replanificar en vacío hasta max_ciclos (eran 12 h por incidente olvidado). El incidente
    // sigue abierto: cerrarlo es del operador (D32). Una señal posterior no reabre el playbook.
    return (await replan) === "sin_senal";
  }

  /**
   * Espera un EVENTO_REPLANIFICAR más nuevo que el plan (versión mayor). Los eventos viejos
   * (llegaron antes de este plan y ya están en él) se descartan. "sin_senal" si vence la espera:
   * se revisa si sigue abierto y se replanifica igual.
   */
  private async esperarReplan(step: AgentWorkflowStep, ciclo: number, version: number): Promise<"replanificar" | "sin_senal"> {
    for (let k = 0; k < PARAMS_PLAYBOOK.max_ciclos; k++) {
      try {
        const evento = await step.waitForEvent<PayloadReplanificar>(`replanificar-${ciclo}-${k}`, {
          type: EVENTO_REPLANIFICAR,
          timeout: PARAMS_PLAYBOOK.espera_replanificar,
        });
        if (!(evento.payload.version <= version)) return "replanificar";
      } catch {
        return "sin_senal";
      }
    }
    return "replanificar";
  }

  /** Espera la decisión de cada propuesta. Devuelve cada propuesta con su resultado. */
  private async esperarDecisiones(
    step: AgentWorkflowStep,
    propuestas: Propuesta[],
    veto: Set<string>,
  ): Promise<{ p: Propuesta; resultado: ResultadoEspera }[]> {
    return Promise.all(propuestas.map(async (p) => ({ p, resultado: await this.esperarDecision(step, p, veto.has(p.id)) })));
  }

  /**
   * Espera la decisión de la central dueña: el evento eventoAprobacion(id) que manda
   * IncidenteAgent.decidir() con { approved, reason, metadata }. Ver el comentario del archivo.
   * En un incidente simulado el plazo cuenta en la hora del escenario (el replay no tiene
   * reloj, D22): IncidenteAgent manda el evento con metadata.vencida cuando la hora del
   * escenario pasa `vence_en`. El timeout real es solo un tope.
   * Con la ventana de veto (D32), el timeout es lo que le queda a la ventana (hasta `vence_en`,
   * CONFIG.autonomia.veto_s) en el reloj real: lo real y el mundo vivo (simulado, pero con la hora
   * de ahora). En replay (otro reloj) vence con la hora del escenario, como el plazo normal.
   * Workflows lee un número como milisegundos: la ventana va como "N seconds".
   */
  private async esperarDecision(step: AgentWorkflowStep, p: Propuesta, veto: boolean): Promise<ResultadoEspera> {
    const ventana = veto
      ? await step.do(`ventana-${p.id}`, async () => {
          const ahora = Date.now();
          if (p.simulada && !enRelojReal(p.creada_en, ahora)) return null;
          // El fin que dejó IncidenteAgent.proponer en el expediente (en el reloj real cuenta desde
          // que la propuesta entra, no desde la hora del plan). Sin él, el mismo cálculo.
          const guardada = (await this.expediente()).propuestas.find((x) => x.id === p.id);
          const fin = guardada?.vence_en ? Date.parse(guardada.vence_en) : Date.parse(p.creada_en) + CONFIG.autonomia.veto_s * 1000;
          return Math.max(1, Math.ceil((fin - ahora) / 1000));
        })
      : null;
    const timeout =
      ventana !== null ? (`${ventana} seconds` as const) : p.simulada ? CONFIG.replay.plazo_real_simulado : CONFIG.aprobacion.plazo;
    try {
      const evento = await step.waitForEvent<PayloadAprobacion>(`aprobacion-${p.id}`, {
        type: eventoAprobacion(p.id),
        timeout,
      });
      if (evento.payload.metadata?.vencida === true) return "vencida";
      const resultado = evento.payload.metadata?.decision?.resultado;
      if (resultado === "confirmada" || resultado === "cambiada" || resultado === "frenada") return resultado;
      return evento.payload.approved ? "confirmada" : "cambiada";
    } catch {
      return "vencida";
    }
  }

  // ─── Ayudas (corren dentro de step.do) ─────────────────────────────────────

  private async expediente(): Promise<Expediente> {
    return (await this.agent.expediente()) as Expediente;
  }

  /** Suma una central al incidente compartido. Sumar es informar ("no confirmado"). */
  private async sumar(c: CentralASumar): Promise<void> {
    await this.agent.sumarCentral(c.central, c.motivo, true);
  }

  /** Lanza un especialista: lo registra en la bitácora y lo inicia. Idempotente. */
  private async lanzar(incidenteId: string, rol: keyof typeof ROLES): Promise<string> {
    const e = await this.expediente();
    const id = nombreEspecialista(incidenteId, rol);
    const def = ROLES[rol];
    const pedido = { incidente_id: incidenteId, rol, pregunta: def.pregunta(e.incidente), plazo: def.plazo };
    if (!e.especialistas.some((x) => x.id === id || x.rol === rol)) {
      await this.agent.registrarEvento({
        tipo: "especialista.lanzado",
        payload: { especialista_id: id, rol, pregunta: pedido.pregunta, plazo: pedido.plazo },
        actor: ACTORES.playbook,
        incidente_id: incidenteId,
        t: horaDe(e),
        id: await idDeterminista("evt", `lanzado:${id}`),
      });
    }
    await (await especialista(this.env, incidenteId, rol)).iniciar(pedido);
    return id;
  }

  /** true si ningún especialista del incidente sigue trabajando. */
  private async especialistasListos(e: Expediente): Promise<boolean> {
    if (!e.incidente) return true;
    const estados = await Promise.all(
      e.especialistas.map(async (x) => (await (await especialista(this.env, e.incidente!.id, x.rol)).estado()).estado),
    );
    return estados.every((s) => s !== "trabajando");
  }

  /** Unidades con GPS de las centrales sumadas (y de Carabineros, que no tiene límite comunal). */
  private async unidades(e: Expediente): Promise<Unidad[]> {
    const ids = new Set<CentralId>([...(e.incidente?.centrales.map((c) => c.central) ?? []), "carabineros"]);
    const listas = await Promise.all(
      [...ids].map(async (id) => {
        try {
          return (await (await central(this.env, id)).unidades()) as Unidad[];
        } catch {
          return [];
        }
      }),
    );
    return listas.flat();
  }

  /** Registra el plan táctico en la bitácora: predicción, zona y plan. */
  private async registrarPlan(plan: PlanTactico, ciclo: number, t: string): Promise<void> {
    const base = { actor: ACTORES.tactico, incidente_id: plan.incidente_id, t };
    const id = (clave: string) => idDeterminista("evt", `${plan.incidente_id}:${ciclo}:${clave}`);
    await this.agent.registrarEvento({ ...base, tipo: "prediccion.actualizada", payload: plan.prediccion, id: await id("prediccion") });
    if (plan.zona) await this.agent.registrarEvento({ ...base, tipo: "zona.actualizada", payload: plan.zona, id: await id("zona") });
    // Los tramos sin cobertura los anota IncidenteAgent al recibir plan_tactico.propuesto.
    await this.agent.registrarEvento({ ...base, tipo: "plan_tactico.propuesto", payload: plan, id: await id("plan") });
  }
}
