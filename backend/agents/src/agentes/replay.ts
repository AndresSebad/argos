// ReplayRunner: inyecta un escenario guardado. Nombre = NOMBRE_REPLAY ("demo").
// Dueño: replay. Lógica pura en src/replay/** (validación, carga, línea de tiempo y hora).
//
// D22 (cerrada): sin reloj, sin velocidad y sin schedule. El caso avanza evento a evento:
// avanzar(hasta?) inyecta todos los pasos pendientes hasta esa hora del escenario ("HH:MM:SS"),
// o el siguiente evento si no viene hora. Desde el chat, el modelo llama a la tool con la hora
// del evento; en el panel, un botón. estado() dice el último evento inyectado y el siguiente.
//
// Lee el escenario (data/escenarios o R2 en CONFIG.replay.prefijo_escenarios) y lo inyecta por
// las MISMAS entradas que en vivo:
// - "senal"    → Queue SENALES ({ origen: "replay" })
// - "llamada"  → CentralAgent.iniciarLlamada / agregarTranscripcion / terminarLlamada
// - "gps"      → CentralAgent.actualizarUnidad
// - "decision" → CentralAgent.decidirPropuesta (la propuesta SIMULADA pendiente con ese rol)
// Con MODO "vivo" no corre, salvo CONFIG.replay.permitir_en_vivo: no debe tocar lo real.
// iniciar y avanzar van en fila (una cadena de promesas): dos clics no cruzan corridas.
// Con MODO "replay", Jev, el LLM, hack-api y ElevenLabs responden desde la caché por hash
// (src/clientes/cache.ts): sin red y siempre igual.

import { Agent, callable } from "agents";
import { CONFIG } from "../config";
import type { AvanceReplay, DatosDecision, Escenario, EstadoReplay, EventoReplay } from "../contrato";
import type { Env } from "../env";
import { cargarEscenario } from "../replay/cargar";
import {
  conCorrida,
  ESPERA_REINTENTO_MS,
  eventoReplay,
  expandir,
  finDelAvance,
  horaSimulada,
  INTERNO_INICIAL,
  replayBloqueado,
  segundoDeHora,
  senalDeCorrida,
  trasDecisionFallida,
  unidadEnHora,
  type AccionReplay,
  type Interno,
} from "../replay/linea";
import { COMUNAS_ETAPA } from "../config";
import { CENTRAL_CARABINEROS, CENTRAL_GENERAL, CENTRAL_PDI, idCentralMunicipal } from "../ids";
import { central, orquestador, vigia } from "../stubs";

const CLAVE_INTERNO = "replay:interno";
const CLAVE_GUION = "replay:guion";

/** Lo que el runner guarda del escenario en curso. */
interface Guion {
  inicio: string;
  acciones: AccionReplay[];
}

/** Resultado de inyectar una acción. */
type Resultado = "hecho" | "reintentar";

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

export class ReplayRunner extends Agent<Env, EstadoReplay> {
  initialState: EstadoReplay = {
    escenario: null,
    estado: "detenido",
    paso: 0,
    total_pasos: 0,
    t: null,
    ultimo: null,
    siguiente: null,
    iniciado_en: null,
  };

  /**
   * Carga el escenario y deja el caso listo en su hora de inicio, con las unidades en su lugar.
   * No inyecta ningún evento: eso lo hace avanzar(). Si ya había otro, empieza de nuevo.
   */
  @callable({ description: "Iniciar un escenario de replay" })
  async iniciar(escenario: string): Promise<EstadoReplay> {
    return this.enFila(() => this.iniciarEnFila(escenario));
  }

  /**
   * Avanza el caso: inyecta los eventos pendientes hasta `hasta` ("HH:MM:SS" del escenario) o,
   * sin hora, el siguiente evento. No retrocede. No despacha nada: las decisiones del guion
   * solo confirman propuestas simuladas.
   */
  @callable({ description: "Avanzar el replay al siguiente evento o hasta una hora" })
  async avanzar(hasta?: string): Promise<AvanceReplay> {
    return this.enFila(() => this.avanzarEnFila(hasta));
  }

  /** Estado del replay: escenario, paso, hora simulada, último evento y el siguiente. */
  @callable({ description: "Estado del replay" })
  async estado(): Promise<EstadoReplay> {
    return this.state;
  }

  /** Cola en memoria: iniciar y avanzar se hacen de a uno. */
  private cadena: Promise<unknown> = Promise.resolve();

  private enFila<T>(tarea: () => Promise<T>): Promise<T> {
    const turno = this.cadena.then(tarea);
    this.cadena = turno.catch(() => undefined);
    return turno;
  }

  private async iniciarEnFila(escenario: string): Promise<EstadoReplay> {
    const bloqueo = replayBloqueado(this.env.MODO, CONFIG.replay.permitir_en_vivo);
    if (bloqueo) throw new Error(bloqueo);
    const datos: Escenario = await cargarEscenario(this.env, escenario);
    const anterior = await this.leerInterno();
    await this.cancelarSchedulesViejos();

    // La corrida nueva cambia los IDs de señales y llamadas: no chocan con la anterior.
    const interno: Interno = { corrida: anterior.corrida + 1 };
    await this.guardarInterno(interno);
    this.setState({ ...this.initialState });

    // Una corrida nueva usa las mismas horas simuladas: lo simulado de antes se borra.
    await this.reiniciarSimulados(datos);

    const guion: Guion = { inicio: datos.inicio, acciones: expandir(datos) };
    await this.ctx.storage.put(CLAVE_GUION, guion);

    // Unidades al empezar: cada central recibe las suyas, como un GPS real.
    for (const u of datos.unidades) {
      try {
        await (await central(this.env, u.central)).actualizarUnidad(unidadEnHora(u, datos.inicio));
      } catch (e) {
        console.error(`ReplayRunner: no se pudo cargar la unidad ${u.id}`, e);
      }
    }

    this.setState({
      escenario: datos.id,
      estado: guion.acciones.length > 0 ? "en_curso" : "terminado",
      paso: 0,
      total_pasos: guion.acciones.length,
      t: datos.inicio,
      ultimo: null,
      siguiente: eventoReplay(guion.acciones, 0, guion.inicio),
      iniciado_en: new Date().toISOString(),
    });
    return this.state;
  }

  private async avanzarEnFila(hasta?: string): Promise<AvanceReplay> {
    const guion = await this.leerGuion();
    if (this.state.estado === "detenido" || !guion) {
      throw new Error("No hay replay iniciado: primero inicia un escenario");
    }
    const notas: string[] = [];
    const inyectados: EventoReplay[] = [];
    if (this.state.estado === "terminado") {
      notas.push("El escenario ya terminó: no quedan eventos");
      return { ...this.state, inyectados, notas };
    }

    let objetivo: number | null = null;
    const texto = hasta?.trim();
    if (texto) {
      objetivo = segundoDeHora(guion.inicio, texto);
      if (objetivo === null) throw new Error(`Hora no válida: "${texto}". Usa HH:MM:SS, por ejemplo 21:06:30`);
    }

    const desde = this.state.paso;
    const fin = finDelAvance(guion.acciones, desde, objetivo);
    if (fin === desde) {
      const actual = guion.acciones[desde - 1]?.segundo ?? 0;
      notas.push(
        objetivo !== null && objetivo < actual
          ? "Esa hora ya pasó: el replay no retrocede. Para ver el caso a esa hora, rebobina el incidente."
          : `No hay eventos hasta ${texto}. El siguiente es a las ${this.state.siguiente?.hora ?? "?"}`,
      );
      return { ...this.state, inyectados, notas };
    }

    const { corrida } = await this.leerInterno();
    for (let paso = desde; paso < fin; paso++) {
      const accion = guion.acciones[paso];
      const t = horaSimulada(guion.inicio, accion.segundo);
      try {
        const resultado = await this.inyectarConReintentos(accion, t, corrida);
        if (resultado === "reintentar") {
          notas.push(`La decisión de ${accion.tipo === "decision" ? accion.central : "?"} no encontró su propuesta: se salta`);
        }
      } catch (e) {
        // Un paso que falla no detiene la demo: se registra y se sigue.
        console.error(`ReplayRunner: falló el paso ${paso} (${accion.tipo})`, e);
        notas.push(`Falló el paso ${paso} (${accion.tipo}); el replay sigue`);
      }
      const evento = eventoReplay(guion.acciones, paso, guion.inicio);
      if (evento) inyectados.push(evento);
      const siguiente = eventoReplay(guion.acciones, paso + 1, guion.inicio);
      this.setState({
        ...this.state,
        estado: siguiente ? "en_curso" : "terminado",
        paso: paso + 1,
        t,
        ultimo: evento,
        siguiente,
      });
    }
    if (fin >= guion.acciones.length) notas.push("Fin del escenario");
    return { ...this.state, inyectados, notas };
  }

  /** Borra lo simulado en el orquestador, los vigías y las centrales. Un fallo no detiene. */
  private async reiniciarSimulados(datos: Escenario): Promise<void> {
    let archivados: string[] = [];
    try {
      archivados = await (await orquestador(this.env)).reiniciarSimulados();
    } catch (e) {
      console.error("ReplayRunner: el orquestador no pudo borrar lo simulado", e);
    }
    const centrales = new Set<string>([CENTRAL_GENERAL, CENTRAL_CARABINEROS, CENTRAL_PDI, ...COMUNAS_ETAPA.map(idCentralMunicipal)]);
    for (const u of datos.unidades) centrales.add(u.central);
    for (const p of datos.pasos) if (p.tipo === "llamada" || p.tipo === "decision") centrales.add(p.central);
    for (const c of centrales) {
      try {
        await (await central(this.env, c)).reiniciarSimulados(archivados);
      } catch (e) {
        console.error(`ReplayRunner: la central ${c} no pudo borrar lo simulado`, e);
      }
    }
    for (const comuna of COMUNAS_ETAPA) {
      try {
        await (await vigia(this.env, comuna)).reiniciarSimulados();
      } catch (e) {
        console.error(`ReplayRunner: el vigía ${comuna} no pudo borrar lo simulado`, e);
      }
    }
  }

  // ─── Inyección por las mismas entradas que en vivo ─────────────────────────

  /**
   * Inyecta una acción. Una decisión puede llegar antes que su propuesta (el playbook la está
   * armando): se reintenta unas veces con una espera corta. Si no llega, se salta.
   */
  private async inyectarConReintentos(accion: AccionReplay, t: string, corrida: number): Promise<Resultado> {
    for (let intentos = 0; ; intentos++) {
      const r = await this.inyectar(accion, t, corrida);
      if (r === "hecho" || trasDecisionFallida(intentos) === "saltar") return r;
      await dormir(ESPERA_REINTENTO_MS);
    }
  }

  private async inyectar(accion: AccionReplay, t: string, corrida: number): Promise<Resultado> {
    switch (accion.tipo) {
      case "senal":
        await this.env.SENALES.send({ senal: senalDeCorrida(accion.senal, corrida), origen: "replay" });
        return "hecho";
      case "llamada.iniciar":
        await (await central(this.env, accion.central)).iniciarLlamada({
          id: conCorrida(accion.llamada, corrida),
          t,
          simulada: true,
        });
        return "hecho";
      case "llamada.texto":
        await (await central(this.env, accion.central)).agregarTranscripcion(accion.texto, t);
        return "hecho";
      case "llamada.terminar":
        await (await central(this.env, accion.central)).terminarLlamada();
        return "hecho";
      case "gps":
        await (await central(this.env, accion.unidad.central)).actualizarUnidad(unidadEnHora(accion.unidad, t));
        return "hecho";
      case "decision": {
        const stub = await central(this.env, accion.central);
        // El plan puede cambiar el rol al replanificar (ej. "observar" pasa a "seguir" cuando el
        // auto entra a la comuna): si no hay una con ese rol, se decide la pendiente de esa central.
        // Solo propuestas simuladas: el replay nunca decide una propuesta real.
        const propuesta =
          (await stub.propuestaPendiente(accion.rol, null, true)) ?? (await stub.propuestaPendiente(null, null, true));
        if (!propuesta) return "reintentar";
        // `t` lleva la hora simulada (CentralAgent la acepta en replay).
        const decision: DatosDecision & { t: string } = { ...accion.decision, t };
        await stub.decidirPropuesta(propuesta.id, decision);
        return "hecho";
      }
    }
  }

  // ─── Storage ───────────────────────────────────────────────────────────────

  /** El replay ya no usa schedule (D22). Borra los que dejó una versión anterior. */
  private async cancelarSchedulesViejos(): Promise<void> {
    try {
      for (const s of await this.listSchedules()) await this.cancelSchedule(s.id);
    } catch (e) {
      console.error("ReplayRunner: no se pudieron borrar schedules viejos", e);
    }
  }

  private async leerInterno(): Promise<Interno> {
    const guardado = await this.ctx.storage.get<Interno>(CLAVE_INTERNO);
    return { corrida: guardado?.corrida ?? INTERNO_INICIAL.corrida };
  }

  private async guardarInterno(interno: Interno): Promise<void> {
    await this.ctx.storage.put(CLAVE_INTERNO, interno);
  }

  private async leerGuion(): Promise<Guion | null> {
    return (await this.ctx.storage.get<Guion>(CLAVE_GUION)) ?? null;
  }
}
