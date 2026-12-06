// ReplayRunner: inyecta un escenario guardado. Nombre = NOMBRE_REPLAY ("demo").
// Dueño: replay. Lógica pura en src/replay/** (validación, carga, línea de tiempo y hora).
//
// Lee el escenario (data/escenarios o R2 en CONFIG.replay.prefijo_escenarios) y lo inyecta por
// las MISMAS entradas que en vivo, con un factor de velocidad (POR DEFINIR D22):
// - "senal"    → Queue SENALES ({ origen: "replay" })
// - "llamada"  → CentralAgent.iniciarLlamada / agregarTranscripcion / terminarLlamada
// - "gps"      → CentralAgent.actualizarUnidad
// - "decision" → CentralAgent.decidirPropuesta (la propuesta SIMULADA pendiente con ese rol)
// Con MODO "vivo" no corre, salvo CONFIG.replay.permitir_en_vivo: no debe tocar lo real.
// iniciar, pausar y reanudar van en fila (una cadena de promesas): dos clics no cruzan corridas.
// Así la demo recorre el pipeline real. Con MODO "replay", Jev, el LLM, hack-api y ElevenLabs
// responden desde la caché por hash (src/clientes/cache.ts): sin red y siempre igual.
// Usa this.schedule() para cada paso: sobrevive a que el DO se duerma.

import { Agent, callable } from "agents";
import { CONFIG } from "../config";
import type { DatosDecision, Escenario, EstadoReplay } from "../contrato";
import type { Env } from "../env";
import { cargarEscenario } from "../replay/cargar";
import {
  conCorrida,
  ESPERA_REINTENTO_MS,
  expandir,
  horaSimulada,
  INTERNO_INICIAL,
  pasoVigente,
  replayBloqueado,
  retrasoMs,
  senalDeCorrida,
  trasDecisionFallida,
  trasInyectar,
  unidadEnHora,
  velocidadValida,
  type AccionReplay,
  type Interno,
  type PayloadPaso,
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

export class ReplayRunner extends Agent<Env, EstadoReplay> {
  initialState: EstadoReplay = {
    escenario: null,
    estado: "detenido",
    velocidad: 1,
    paso: 0,
    total_pasos: 0,
    t: null,
    iniciado_en: null,
  };

  /**
   * Carga el escenario y empieza a inyectarlo. `velocidad` por defecto CONFIG.replay.velocidad
   * (POR DEFINIR D22). Si ya corre otro, lo detiene y empieza de nuevo.
   */
  @callable({ description: "Iniciar un escenario de replay" })
  async iniciar(escenario: string, velocidad?: number): Promise<EstadoReplay> {
    return this.enFila(() => this.iniciarEnFila(escenario, velocidad));
  }

  /** Cola en memoria: iniciar, pausar y reanudar se hacen de a uno. */
  private cadena: Promise<unknown> = Promise.resolve();

  private enFila<T>(tarea: () => Promise<T>): Promise<T> {
    const turno = this.cadena.then(tarea);
    this.cadena = turno.catch(() => undefined);
    return turno;
  }

  private async iniciarEnFila(escenario: string, velocidad?: number): Promise<EstadoReplay> {
    const bloqueo = replayBloqueado(this.env.MODO, CONFIG.replay.permitir_en_vivo);
    if (bloqueo) throw new Error(bloqueo);
    const datos: Escenario = await cargarEscenario(this.env, escenario);
    const anterior = await this.leerInterno();
    await this.cancelarPendiente(anterior);

    // La corrida nueva se guarda antes de cualquier espera larga: los pasos de la corrida
    // anterior que aún estén corriendo quedan viejos (pasoVigente) desde ya.
    const interno: Interno = { corrida: anterior.corrida + 1, segundo: 0, schedule: null, intentos: 0 };
    await this.guardarInterno(interno);
    this.setState({ ...this.state, estado: "detenido", paso: 0 });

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
      estado: "corriendo",
      velocidad: velocidadValida(velocidad, CONFIG.replay.velocidad),
      paso: 0,
      total_pasos: guion.acciones.length,
      t: datos.inicio,
      iniciado_en: new Date().toISOString(),
    });
    await this.programar(guion, interno);
    return this.state;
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

  /** Pausa el replay. reanudar() sigue desde el mismo paso. */
  @callable({ description: "Pausar el replay" })
  async pausar(): Promise<EstadoReplay> {
    return this.enFila(() => this.pausarEnFila());
  }

  private async pausarEnFila(): Promise<EstadoReplay> {
    if (this.state.estado !== "corriendo") return this.state;
    const interno = await this.leerInterno();
    await this.cancelarPendiente(interno);
    await this.guardarInterno({ ...interno, schedule: null });
    this.setState({ ...this.state, estado: "pausado" });
    return this.state;
  }

  /** Sigue un replay pausado. */
  @callable({ description: "Reanudar el replay" })
  async reanudar(): Promise<EstadoReplay> {
    return this.enFila(() => this.reanudarEnFila());
  }

  private async reanudarEnFila(): Promise<EstadoReplay> {
    if (this.state.estado !== "pausado") return this.state;
    const guion = await this.leerGuion();
    if (!guion) {
      this.setState({ ...this.state, estado: "detenido" });
      return this.state;
    }
    this.setState({ ...this.state, estado: "corriendo" });
    await this.programar(guion, await this.leerInterno());
    return this.state;
  }

  /** Estado del replay: escenario, paso, hora simulada y velocidad. */
  @callable({ description: "Estado del replay" })
  async estado(): Promise<EstadoReplay> {
    return this.state;
  }

  /**
   * Callback de this.schedule(): inyecta la acción `payload.paso`. No es @callable.
   * Un schedule viejo (otra corrida, o de antes de pausar) se ignora.
   */
  async ejecutarPaso(payload: PayloadPaso): Promise<void> {
    const interno = await this.leerInterno();
    if (!pasoVigente(payload, this.state, interno)) return;
    const guion = await this.leerGuion();
    const accion = guion?.acciones[payload.paso];
    if (!guion || !accion) {
      this.setState({ ...this.state, estado: "terminado" });
      return;
    }

    const t = horaSimulada(guion.inicio, accion.segundo);
    let resultado: Resultado = "hecho";
    try {
      resultado = await this.inyectar(accion, t, interno.corrida);
    } catch (e) {
      // Un paso que falla no detiene la demo: se registra y se sigue.
      console.error(`ReplayRunner: falló el paso ${payload.paso} (${accion.tipo})`, e);
    }

    // Mientras se inyectaba pudo pausarse o empezar otra corrida.
    const despues = await this.leerInterno();
    const que = trasInyectar(payload, this.state, despues, resultado === "hecho");
    if (que === "ignorar") return;
    if (que === "avanzar_sin_programar") {
      // El paso ya se hizo: reanudar sigue con el próximo y no lo repite.
      await this.guardarInterno({ ...despues, segundo: accion.segundo, intentos: 0, schedule: null });
      this.setState({ ...this.state, paso: payload.paso + 1, t });
      return;
    }

    if (resultado === "reintentar" && trasDecisionFallida(despues.intentos) === "reintentar") {
      const siguiente = { ...despues, intentos: despues.intentos + 1 };
      const s = await this.schedule(new Date(Date.now() + ESPERA_REINTENTO_MS), "ejecutarPaso", payload);
      await this.guardarInterno({ ...siguiente, schedule: s.id });
      return;
    }
    if (resultado === "reintentar") {
      console.warn(`ReplayRunner: la decisión del paso ${payload.paso} no encontró su propuesta; se salta`);
    }

    const avanzado: Interno = { ...despues, segundo: accion.segundo, intentos: 0, schedule: null };
    await this.guardarInterno(avanzado);
    this.setState({ ...this.state, paso: payload.paso + 1, t });
    await this.programar(guion, avanzado);
  }

  // ─── Inyección por las mismas entradas que en vivo ─────────────────────────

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

  // ─── Programación y storage ────────────────────────────────────────────────

  /** Programa la acción `state.paso`. Si no quedan, marca el replay como terminado. */
  private async programar(guion: Guion, interno: Interno): Promise<void> {
    const paso = this.state.paso;
    const accion = guion.acciones[paso];
    if (!accion) {
      await this.guardarInterno({ ...interno, schedule: null });
      this.setState({ ...this.state, estado: "terminado" });
      return;
    }
    const espera = retrasoMs(interno.segundo, accion.segundo, this.state.velocidad);
    const payload: PayloadPaso = { corrida: interno.corrida, paso };
    const s = await this.schedule(new Date(Date.now() + espera), "ejecutarPaso", payload);
    await this.guardarInterno({ ...interno, schedule: s.id });
  }

  private async cancelarPendiente(interno: Interno): Promise<void> {
    if (!interno.schedule) return;
    try {
      await this.cancelSchedule(interno.schedule);
    } catch {
      // Si ya corrió, no hay nada que cancelar. pasoVigente() descarta lo viejo igual.
    }
  }

  private async leerInterno(): Promise<Interno> {
    return (await this.ctx.storage.get<Interno>(CLAVE_INTERNO)) ?? INTERNO_INICIAL;
  }

  private async guardarInterno(interno: Interno): Promise<void> {
    await this.ctx.storage.put(CLAVE_INTERNO, interno);
  }

  private async leerGuion(): Promise<Guion | null> {
    return (await this.ctx.storage.get<Guion>(CLAVE_GUION)) ?? null;
  }
}
