// CentralAgent: la central de monitoreo de una fuerza. Nombre = CentralId
// ("municipal-13114", "carabineros", "pdi", "general"; ver src/ids.ts).
// Dueño: central. Lógica pura en src/copiloto/** (central.ts, reglas.ts, extraer.ts,
// preguntas.ts, llamada.ts). Esta clase es delgada: llama a esa lógica y guarda el estado.
//
// Guarda las unidades con su GPS, la bandeja de propuestas sobre SUS unidades, sus decisiones,
// los incidentes compartidos en los que está sumada, los avisos y las alertas de su vigía.
// Cada operador decide solo sobre sus propias unidades. "general" ve todo y no confirma nada.
//
// Copiloto de voz: vive aquí porque el incidente todavía no existe cuando entra la llamada.
// El operador atiende; el copiloto transcribe (ElevenLabs, el front manda cada segmento final),
// extrae datos con el LLM, sugiere la pregunta que falta y, con lugar y tipo, emite una Señal
// { puerta: "llamada" } a la Queue SENALES. El copiloto no atiende ni contesta la llamada.
//
// El front se conecta con useAgent({ agent: "CentralAgent", name: centralId }).
//
// Mundo vivo (#37, src/mundo): sus móviles simulados están siempre en ronda por su sector. No
// se guardan posiciones: unidades() las calcula a la hora actual. En el storage del DO quedan
// solo los eventos (misión confirmada, liberación); una alarma avisa cada cambio de fase.

import { Agent, callable } from "agents";
import { Presupuesto } from "../clientes/llm";
import type {
  AlertaVigia,
  Aviso,
  CambioEjecutado,
  CentralSumada,
  DatosDecision,
  Decision,
  EstadoCentral,
  EstadoLlamada,
  Propuesta,
  RolUnidad,
  Senal,
  SugerenciaCopiloto,
  Unidad,
  VistaIncidente,
} from "../contrato";
import {
  aceptaAlerta,
  actualizarUnidades,
  agregarAlerta,
  agregarAviso,
  agregarPropuesta,
  aplicarDecision,
  buscarPendiente,
  describirCentral,
  liberarUnidad,
  pendientes,
  horaDecision,
  prepararDecision,
  sumarIncidente,
} from "../copiloto/central";
import { extraerDatos } from "../copiloto/extraer";
import {
  agregarSegmento,
  construirSenal,
  enCurso,
  firmaDatos,
  LIMITES_COPILOTO,
  nuevaLlamada,
  terminar,
  textos,
  turnoSenal,
  type MemoriaSenal,
} from "../copiloto/llamada";
import { armarSugerencia, listaParaSenal } from "../copiloto/preguntas";
import { datosVacios, extraerPorReglas } from "../copiloto/reglas";
import type { Env } from "../env";
import { nuevoId } from "../ids";
import { alternativasPropuesta, elegirAlternativa, propuestaParaCambiar } from "../incidente/alternativas";
import { ejecucionAlDecidir } from "../mundo/despacho";
import { armarMoviles, unidadDeMovil } from "../mundo/flota";
import {
  asentar,
  asignarMision,
  liberar,
  liberarAutomatico,
  llegada,
  posicionMovil,
  proximoCambio,
  puntoDeRetoma,
  quedarseEnEscena,
  seguirAuto,
  type CaminoCalle,
  type Movil,
  type Trayecto,
} from "../mundo/rondas";
import { CLAVE_RECIBIDAS, unidadesVigentes, type Recibidas } from "../mundo/vigencia";
import { incidente, orquestador, mundo } from "../stubs";
import { cargarGrafo, clienteRutas, clienteRutasGrabadas, configurarRutas, parametrosMotor } from "../tactico";
import type { CentralId, Coordenada } from "../contrato";

/** Lo que se guarda de cada móvil: la ronda se vuelve a armar desde la flota. */
export type EventosMovil = Pick<Movil, "ronda_desde_ms" | "desfase_m" | "mision">;
const CLAVE_MUNDO = "mundo:moviles";
/** Incidentes resueltos al llegar una unidad (asignar_patrulla): incidente → quién y cuándo. */
const CLAVE_LLEGADAS = "mundo:llegadas";
/** Cuántas llegadas se guardan (las más recientes). */
const MAX_LLEGADAS = 200;
/** Lo más que se espera a Mapbox por una ruta; si no, la red de la demo. */
const ESPERA_RUTA_MS = 4000;

/** Estado de una central para el mundo (resumenMundo). */
export interface ResumenCentral {
  activa: boolean;
  eventos: Record<string, EventosMovil>;
}

/** Un incidente resuelto porque llegó la unidad asignada. */
export interface Llegada {
  incidente_id: string;
  /** La llamada que quedó resuelta, si la misión la nombró. */
  llamada_id: string | null;
  unidad_id: string;
  llego_en: string;
}

/**
 * Memoria del copiloto para una llamada: presupuesto del LLM y Señales emitidas.
 * Vive en memoria: si el DO se duerme a mitad de llamada, se reinicia. Es seguro porque los
 * IDs de las Señales son deterministas y el orquestador descarta los repetidos.
 */
interface MemoriaCopiloto extends MemoriaSenal {
  presupuesto: Presupuesto;
  /** Segmentos sobre los que se calculó la sugerencia guardada (descarta respuestas viejas). */
  base: number;
  emitiendo: boolean;
}

export class CentralAgent extends Agent<Env, EstadoCentral> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    configurarRutas(env);
  }

  initialState: EstadoCentral = {
    central: null,
    unidades: [],
    bandeja: [],
    decisiones: [],
    incidentes: [],
    avisos: [],
    alertas: [],
    llamada: null,
    actualizado_en: new Date(0).toISOString(),
  };

  private memorias = new Map<string, MemoriaCopiloto>();
  private moviles: Movil[] | null = null;
  private decidiendo = new Set<string>();

  async onStart(): Promise<void> {
    if (!this.state.central) this.guardar({ central: describirCentral(this.name) });
  }

  /** setState con la hora de actualización. useAgent recibe cada cambio. */
  private guardar(cambios: Partial<EstadoCentral>): void {
    this.setState({ ...this.state, ...cambios, actualizado_en: new Date().toISOString() });
  }

  /** Avisa al orquestador para el mapa de la ciudad. Si falla, la central sigue. */
  private async avisarUnidad(u: Unidad): Promise<void> {
    try {
      await (await orquestador(this.env)).notificarUnidad(u);
    } catch (e) {
      console.error(`CentralAgent ${this.name}: no se pudo avisar la unidad ${u.id}`, e);
    }
  }

  // ─── Propuestas y decisiones ──────────────────────────────────────────────

  /**
   * Recibe una propuesta del IncidenteAgent. Solo acepta propuestas sobre sus unidades
   * (p.central === this.name). Idempotente por `p.id`: si llega de nuevo, se reemplaza (así
   * llega también un cambio de estado, como "vencida").
   */
  async recibirPropuesta(p: Propuesta): Promise<void> {
    const r = agregarPropuesta(this.name, this.state.bandeja, p);
    if (!r.aceptada) {
      console.warn(`CentralAgent ${this.name}: propuesta rechazada. ${r.motivo}`);
      return;
    }
    this.guardar({ bandeja: r.bandeja });
  }

  /**
   * El operador confirma o cambia una propuesta desde su bandeja. Arma la Decision (con quién,
   * cuándo y la versión del plan) y llama a IncidenteAgent.decidir(): este registra
   * decision.tomada en la bitácora y avisa al playbook (aprobada o rechazada, con el motivo).
   * "general" no puede decidir, ni nadie sobre unidades de otra central: lanza error.
   * En replay, `decision.t` (opcional) lleva la hora simulada.
   */
  @callable({ description: "Confirmar o cambiar una propuesta de la bandeja" })
  async decidirPropuesta(id: string, decision: DatosDecision): Promise<Decision> {
    if (this.decidiendo.has(id)) throw new Error(`La propuesta ${id} ya se está decidiendo`);
    // Se marca antes del primer await: dos «Cambiar» a la vez (con otra alternativa) no pasan
    // los dos mientras se recalcula la opción con el motor.
    this.decidiendo.add(id);
    let propuesta: Propuesta | undefined;
    let r: Extract<ReturnType<typeof prepararDecision>, { ok: true }>;
    try {
      // Una propuesta simulada de replay sin `t` se decide en su hora simulada; la del mundo vivo
      // (reloj real), a la hora del clic (horaDecision).
      propuesta = this.state.bandeja.find((x) => x.id === id);
      const ahora = horaDecision(propuesta ?? null, new Date().toISOString());
      // «Cambiar» con otra unidad u otro punto: se recalcula la opción con el motor y esa versión
      // es la que se ejecuta (#25 dentro de la ventana de veto, D32).
      const cambioA = propuesta && decision?.alternativa ? await this.recalcularAlternativa(propuesta, decision.alternativa) : null;
      const preparada = prepararDecision(this.name, this.state, id, decision, ahora, cambioA);
      if (!preparada.ok) throw new Error(preparada.error);
      r = preparada;
      await (await incidente(this.env, r.decision.incidente_id)).decidir(r.decision);
    } finally {
      this.decidiendo.delete(id);
    }

    const aplicado = aplicarDecision(this.state, r.decision);
    this.guardar({ bandeja: aplicado.bandeja, unidades: aplicado.unidades, decisiones: aplicado.decisiones });
    await this.avisarMundo();
    if (aplicado.unidad) await this.avisarUnidad(aplicado.unidad);
    // Solo una decisión que ejecuta mueve el móvil: confirmar, o cambiar (la versión cambiada).
    // Frenar o rechazar no mueve a nadie. La interceptora queda en la escena (#42).
    const sale = propuesta ? ejecucionAlDecidir(propuesta, r.decision) : null;
    if (sale) {
      const { mision } = sale;
      await this.despacharMovil(sale.unidad, mision.destino, mision.incidente_id ?? null, mision.propuesta_id ?? null, mision.quedarse === true);
    }
    return r.decision;
  }

  /** La alternativa elegida, recalculada con el motor ahora (la misma cuenta que GET .../alternativas). */
  private async recalcularAlternativa(p: Propuesta, elegida: { unidad: string; punto: string }): Promise<CambioEjecutado> {
    const v = (await (await incidente(this.env, p.incidente_id)).vistaPara(this.name)) as VistaIncidente;
    const r = propuestaParaCambiar(v, this.name, p.id);
    if (!r.ok) throw new Error(r.error);
    const alt = await alternativasPropuesta(v, r.propuesta, await this.unidades(), clienteRutas(), parametrosMotor(), new Date().toISOString());
    const e = elegirAlternativa(alt, elegida);
    if (!e.ok) throw new Error(e.error);
    return e.cambio;
  }

  /** La llamada en curso o la última, con la sugerencia del copiloto y la Señal emitida. */
  @callable({ description: "Llamada en curso o la última" })
  async llamada(): Promise<EstadoLlamada | null> {
    return this.state.llamada;
  }

  /** Propuestas pendientes de esta central. */
  @callable({ description: "Propuestas pendientes de la bandeja" })
  async bandeja(): Promise<Propuesta[]> {
    return pendientes(this.state.bandeja);
  }

  /**
   * La propuesta pendiente más reciente con ese rol (y de ese incidente, si se da). La usa el
   * replay para decidir "la propuesta de seguir" sin conocer su ID.
   */
  @callable({ description: "Buscar una propuesta pendiente por rol" })
  async propuestaPendiente(rol?: RolUnidad | null, incidenteId?: string | null, soloSimuladas = false): Promise<Propuesta | null> {
    return buscarPendiente(this.state.bandeja, rol ?? null, incidenteId ?? null, soloSimuladas);
  }

  /**
   * Replay de nuevo: borra lo simulado (propuestas, unidades, la llamada en curso) y lo que
   * toca a los incidentes archivados (decisiones, avisos). Lo real no se toca.
   */
  async reiniciarSimulados(incidentes: string[]): Promise<void> {
    const archivados = new Set(incidentes);
    const deIncidente = (id: string) => archivados.has(id);
    const fuera = new Set(this.state.bandeja.filter((p) => p.simulada || deIncidente(p.incidente_id)).map((p) => p.id));
    const llamada = this.state.llamada?.simulada ? null : this.state.llamada;
    if (!llamada) this.memorias.clear();
    this.guardar({
      bandeja: this.state.bandeja.filter((p) => !fuera.has(p.id)),
      decisiones: this.state.decisiones.filter((d) => !fuera.has(d.propuesta_id) && !deIncidente(d.incidente_id)),
      unidades: this.state.unidades.filter((u) => !u.simulada),
      incidentes: this.state.incidentes.filter((id) => !deIncidente(id)),
      avisos: this.state.avisos.filter((a) => !deIncidente(a.incidente_id)),
      alertas: this.state.alertas.filter((a) => !a.simulada),
      llamada,
    });
  }

  // ─── Unidades ─────────────────────────────────────────────────────────────

  /**
   * Actualiza una unidad (GPS o estado). La llama el front, el replay o un GPS real.
   * Solo acepta unidades de esta central. Avisa al OrquestadorAgent (notificarUnidad) para el
   * mapa de la ciudad.
   */
  @callable({ description: "Actualizar la posición o el estado de una unidad" })
  async actualizarUnidad(u: Unidad): Promise<void> {
    const r = actualizarUnidades(this.name, this.state.unidades, u);
    if (!r.ok) throw new Error(r.error);
    const recibidas = (await this.ctx.storage.get<Recibidas>(CLAVE_RECIBIDAS)) ?? {};
    await this.ctx.storage.put(CLAVE_RECIBIDAS, { ...recibidas, [u.id]: Date.now() });
    if (!r.cambio) return;
    this.guardar({ unidades: r.unidades });
    await this.avisarMundo();
    await this.avisarUnidad(u);
    await this.avisarIncidentes([u], this.state.incidentes);
  }

  /**
   * Anota la unidad en la bitácora de cada incidente donde esta central está sumada
   * (unidad.actualizada): así rebobinar un caso muestra dónde estaba cada unidad. Un incidente
   * cerrado responde false y sale de la lista. Si falla, la central sigue.
   */
  private async avisarIncidentes(unidades: Unidad[], incidentes: readonly string[]): Promise<void> {
    const cerrados: string[] = [];
    for (const id of incidentes) {
      try {
        const stub = await incidente(this.env, id);
        for (const u of unidades) {
          if (!(await stub.registrarUnidad(u))) {
            cerrados.push(id);
            break;
          }
        }
      } catch (e) {
        console.error(`CentralAgent ${this.name}: no se pudo anotar unidades en ${id}`, e);
      }
    }
    if (cerrados.length) this.guardar({ incidentes: this.state.incidentes.filter((id) => !cerrados.includes(id)) });
  }

  /** Unidades de esta central con su último GPS, más sus móviles en ronda a la hora actual. */
  @callable({ description: "Unidades de la central" })
  async unidades(): Promise<Unidad[]> {
    const moviles = await this.cargarMoviles();
    const ahora = Date.now();
    await this.anotarLlegadas(moviles, ahora);
    const ids = new Set(moviles.map((m) => m.unidad_id));
    const enRonda = moviles.map((m) => unidadDeMovil(m, ahora)).filter((u): u is Unidad => u !== null);
    const recibidas = (await this.ctx.storage.get<Recibidas>(CLAVE_RECIBIDAS)) ?? {};
    const otras = unidadesVigentes(this.state.unidades, recibidas, ahora).filter((u) => !ids.has(u.id));
    return [...otras, ...enRonda];
  }

  /** Incidentes que quedaron resueltos al llegar una unidad de esta central, el más reciente primero. */
  @callable({ description: "Incidentes resueltos al llegar la unidad" })
  async llegadas(): Promise<Llegada[]> {
    const moviles = await this.cargarMoviles();
    await this.anotarLlegadas(moviles, Date.now());
    return Object.values(await this.cargarLlegadas()).sort((a, b) => b.llego_en.localeCompare(a.llego_en));
  }

  // ─── Mundo vivo ──────────────────────────────────────────────────────────

  private llegadasCache: Record<string, Llegada> | null = null;

  private async cargarLlegadas(): Promise<Record<string, Llegada>> {
    return (this.llegadasCache ??= (await this.ctx.storage.get<Record<string, Llegada>>(CLAVE_LLEGADAS)) ?? {});
  }

  /** Anota los incidentes cuya unidad ya llegó (misiones que resuelven al llegar). */
  private async anotarLlegadas(moviles: Movil[], ahora: number): Promise<void> {
    const actuales = await this.cargarLlegadas();
    const nuevas: Llegada[] = [];
    for (const m of moviles) {
      const l = llegada(m, ahora);
      if (l && !actuales[l.incidente_id]) {
        nuevas.push({ incidente_id: l.incidente_id, llamada_id: l.llamada_id, unidad_id: m.unidad_id, llego_en: new Date(l.llego_ms).toISOString() });
      }
    }
    if (!nuevas.length) return;
    // El incidente del orquestador de esa llamada se cierra solo (CONFIG.autonomia.cerrar_al_llegar_patrulla).
    for (const l of nuevas) {
      if (!l.incidente_id.startsWith("inc_")) continue; // misión a una llamada o a SoSafe sin incidente abierto
      try {
        await (await incidente(this.env, l.incidente_id)).cerrarPorLlegada({ unidad_id: l.unidad_id, central: this.name as CentralId, llego_en: l.llego_en });
      } catch (err) {
        console.error(`central ${this.name}: no se pudo cerrar ${l.incidente_id} al llegar ${l.unidad_id}`, err);
      }
    }
    const todas = [...Object.values(actuales), ...nuevas]
      .sort((a, b) => b.llego_en.localeCompare(a.llego_en))
      .slice(0, MAX_LLEGADAS);
    this.llegadasCache = Object.fromEntries(todas.map((l) => [l.incidente_id, l]));
    await this.ctx.storage.put(CLAVE_LLEGADAS, this.llegadasCache);
  }

  /**
   * Camino por calle de `desde` a `hasta`, si hay uno grabado. Null si no: la misión usa entonces
   * la red de avenidas.
   */
  private async caminoCalle(desde: Coordenada, hasta: Coordenada): Promise<CaminoCalle | null> {
    if (distanciaCorta(desde, hasta)) return null;
    try {
      const r = await Promise.race([
        clienteRutasGrabadas().ruta(desde, hasta),
        new Promise<null>((ok) => setTimeout(() => ok(null), ESPERA_RUTA_MS)),
      ]);
      if (!r || !r.ok || r.linea.length < 2) {
        return null;
      }
      return { geometria: r.linea, tiempo_s: r.segundos };
    } catch (e) {
      console.warn(`CentralAgent ${this.name}: no se pudo leer la ruta grabada, se usa la red`, e);
      return null;
    }
  }

  /** Camino de vuelta por calle desde `aqui` al punto de la ronda donde la retoma. */
  private caminoDeVuelta(m: Movil, aqui: Coordenada): Promise<CaminoCalle | null> {
    return this.caminoCalle(aqui, puntoDeRetoma(m, aqui).punto);
  }

  private async cargarMoviles(): Promise<Movil[]> {
    if (this.moviles) return this.moviles;
    const base = armarMoviles(await cargarGrafo(), this.name, undefined, this.env.MODO === "replay");
    const guardados = (await this.ctx.storage.get<Record<string, EventosMovil>>(CLAVE_MUNDO)) ?? {};
    this.moviles = base.map((m) => ({ ...m, ...(guardados[m.unidad_id] ?? {}) }));
    return this.moviles;
  }

  private async guardarMoviles(moviles: Movil[]): Promise<void> {
    this.moviles = moviles;
    const eventos: Record<string, EventosMovil> = {};
    for (const m of moviles) eventos[m.unidad_id] = { ronda_desde_ms: m.ronda_desde_ms, desfase_m: m.desfase_m, mision: m.mision };
    await this.ctx.storage.put(CLAVE_MUNDO, eventos);
    await this.agendarMundo();
    await this.avisarMundo();
  }

  /**
   * Lo que el mundo necesita para dibujar esta central: los eventos de sus móviles y si tiene algo
   * en curso (una misión o unidades reportadas). Sin nada en curso, el tablero no le pregunta.
   */
  async resumenMundo(): Promise<ResumenCentral> {
    const eventos = (await this.ctx.storage.get<Record<string, EventosMovil>>(CLAVE_MUNDO)) ?? {};
    const activa = this.state.unidades.length > 0 || Object.values(eventos).some((e) => e.mision != null);
    return { activa, eventos };
  }

  /** Avisa al mundo que algo cambió. Si falla, la central sigue (el mundo la verá en el próximo aviso). */
  private async avisarMundo(): Promise<void> {
    try {
      await (await mundo(this.env)).anotarCentral(this.name, await this.resumenMundo());
    } catch (e) {
      console.error(`CentralAgent ${this.name}: no se pudo avisar al mundo`, e);
    }
  }

  /** Agenda la próxima alarma: el primer cambio de fase de cualquier móvil. */
  private async agendarMundo(): Promise<void> {
    const ahora = Date.now();
    const horas = (this.moviles ?? []).map((m) => proximoCambio(m, ahora)).filter((h): h is number => h !== null);
    if (!horas.length) return;
    // Una alarma por hora de cambio (dedup por payload): una más temprana no pisa a otra.
    const hora = Math.min(...horas) + 1000;
    await this.schedule(new Date(hora), "avanzarMundo", { hora }, { idempotent: true });
  }

  /** Callback de la alarma: avisa el nuevo estado de los móviles con misión y agenda el siguiente. */
  async avanzarMundo(): Promise<void> {
    const ahora = Date.now();
    const antes = await this.cargarMoviles();
    await this.anotarLlegadas(antes, ahora);
    const conMision = antes.filter((m) => m.mision);
    await this.guardarMoviles(antes.map((m) => asentar(m, ahora)));
    const avisadas = conMision.map((m) => unidadDeMovil(m, ahora)).filter((u): u is Unidad => u !== null);
    for (const u of avisadas) await this.avisarUnidad(u);
    if (avisadas.length) await this.avisarIncidentes(avisadas, this.state.incidentes);
  }

  /**
   * Saca un móvil de su ronda hacia `destino` por calles: atiende y vuelve a su ronda. Con
   * `quedarse` (la interceptora), atiende sin fin hasta que el operador la libera. `atencionMin`:
   * cuánto se queda (la búsqueda tras perder el auto); sin él, la atención normal.
   * Solo tras la confirmación del operador (decidirPropuesta o una orden suya explícita).
   * Devuelve la unidad actualizada, o null si no es un móvil de esta central.
   */
  @callable({ description: "Mover un móvil en ronda a un punto (solo con la confirmación del operador)" })
  async despacharMovil(
    unidadId: string,
    destino: { lat: number; lon: number },
    incidenteId: string | null = null,
    propuestaId: string | null = null,
    quedarse = false,
    resuelve = false,
    llamadaId: string | null = null,
    atencionMin: number | null = null,
  ): Promise<Unidad | null> {
    const moviles = await this.cargarMoviles();
    if (!moviles.some((x) => x.unidad_id === unidadId)) return null;
    // Rutas reales por calle (Mapbox): ida al destino y vuelta al punto de la ronda más cercano.
    const t0 = Date.now();
    const base0 = asentar(moviles.find((x) => x.unidad_id === unidadId)!, t0);
    const desdeAqui = posicionMovil(base0, t0);
    const meta: Coordenada = [destino.lon, destino.lat];
    const [ida, vuelta] = await Promise.all([
      this.caminoCalle([desdeAqui.lon, desdeAqui.lat], meta),
      quedarse ? Promise.resolve(null) : this.caminoDeVuelta(base0, meta),
    ]);
    // Se vuelve a leer tras esperar a Mapbox: otra llamada pudo cambiar los móviles.
    const actuales = await this.cargarMoviles();
    const m = actuales.find((x) => x.unidad_id === unidadId)!;
    const ahora = Date.now();
    await this.anotarLlegadas(actuales, ahora);
    const nuevo = asignarMision(await cargarGrafo(), m, ahora, {
      destino,
      incidente_id: incidenteId,
      propuesta_id: propuestaId,
      quedarse,
      resuelve,
      llamada_id: llamadaId,
      calles: { ida, vuelta },
      ...(atencionMin != null ? { atencion_min: atencionMin } : {}),
    });
    await this.guardarMoviles(actuales.map((x) => (x === m ? nuevo : x)));
    const u = unidadDeMovil(nuevo, ahora);
    if (u) await this.avisarUnidad(u);
    return u;
  }

  /**
   * La unidad de contacto pasa a ir detrás del auto (src/mundo/contacto.ts): su ida es el trayecto
   * que arma MundoAgent. La llama MundoAgent tras ejecutarse la propuesta de seguir. Devuelve false
   * si el móvil no es de esta central.
   */
  async seguirAuto(unidadId: string, incidenteId: string, propuestaId: string | null, ida: Trayecto): Promise<boolean> {
    const moviles = await this.cargarMoviles();
    const m = moviles.find((x) => x.unidad_id === unidadId);
    if (!m) return false;
    const ahora = Date.now();
    await this.anotarLlegadas(moviles, ahora);
    const nuevo = seguirAuto(m, ahora, { ...ida, desde_ms: ahora, hasta_ms: ahora + (ida.hasta_ms - ida.desde_ms) }, { incidente_id: incidenteId, propuesta_id: propuestaId });
    await this.guardarMoviles(moviles.map((x) => (x === m ? nuevo : x)));
    const u = unidadDeMovil(nuevo, ahora);
    if (u) await this.avisarUnidad(u);
    return true;
  }

  /**
   * La unidad que capturó el auto queda en la escena (#42): no vuelve sola. La llama
   * MundoAgent. Solo liberarMovil (el operador) la saca.
   */
  async quedarseEnEscena(unidadId: string): Promise<Unidad | null> {
    const moviles = await this.cargarMoviles();
    const m = moviles.find((x) => x.unidad_id === unidadId);
    if (!m) return null;
    const ahora = Date.now();
    const nuevo = quedarseEnEscena(m, ahora);
    if (nuevo !== m) await this.guardarMoviles(moviles.map((x) => (x === m ? nuevo : x)));
    return unidadDeMovil(nuevo, ahora);
  }

  /**
   * Regreso automático (sin aprobación, #42): al capturar o al escapar, la unidad con misión en
   * ese incidente vuelve a su ronda desde donde está. Una en escena no vuelve, salvo con
   * `incluyeEscena` (escape). La llama MundoAgent. Devuelve true si la unidad volvió (para el
   * aviso «volvió a su ronda» en la bitácora).
   */
  async volverARonda(unidadId: string, incidenteId: string | null, incluyeEscena = false): Promise<boolean> {
    const moviles = await this.cargarMoviles();
    const m = moviles.find((x) => x.unidad_id === unidadId);
    if (!m) return false;
    const ahora = Date.now();
    const grafo = await cargarGrafo();
    const prueba = liberarAutomatico(grafo, m, ahora, { incidente_id: incidenteId, incluye_escena: incluyeEscena });
    if (!prueba.volvio) return false;
    const aqui = posicionMovil(m, ahora);
    const calle = await this.caminoDeVuelta(m, [aqui.lon, aqui.lat]);
    const actuales = await this.cargarMoviles();
    const m2 = actuales.find((x) => x.unidad_id === unidadId)!;
    const t = Date.now();
    await this.anotarLlegadas(actuales, t);
    const r = liberarAutomatico(grafo, m2, t, { incidente_id: incidenteId, incluye_escena: incluyeEscena }, calle);
    if (!r.volvio) return false;
    await this.guardarMoviles(actuales.map((x) => (x === m2 ? r.movil : x)));
    const u = unidadDeMovil(r.movil, ahora);
    if (u) await this.avisarUnidad(u);
    return true;
  }

  /**
   * El operador libera un móvil: vuelve a su ronda desde donde está (también desde la escena).
   * Una unidad que no es del mundo vivo (replay o GPS) queda disponible donde está. Null si la
   * central no la tiene.
   */
  @callable({ description: "Liberar un móvil: vuelve a su ronda" })
  async liberarMovil(unidadId: string): Promise<Unidad | null> {
    const moviles = await this.cargarMoviles();
    const m = moviles.find((x) => x.unidad_id === unidadId);
    if (!m) {
      const suelta = liberarUnidad(this.state.unidades, unidadId, new Date().toISOString());
      if (!suelta) return null;
      this.guardar({ unidades: suelta.unidades });
      await this.avisarMundo();
      await this.avisarUnidad(suelta.unidad);
      return suelta.unidad;
    }
    const t0 = Date.now();
    const aqui = posicionMovil(m, t0);
    const calle = m.mision && aqui.fase !== "ronda" && aqui.fase !== "vuelta" ? await this.caminoDeVuelta(m, [aqui.lon, aqui.lat]) : null;
    const actuales = await this.cargarMoviles();
    const m2 = actuales.find((x) => x.unidad_id === unidadId)!;
    const ahora = Date.now();
    await this.anotarLlegadas(actuales, ahora);
    const nuevo = liberar(await cargarGrafo(), m2, ahora, calle);
    await this.guardarMoviles(actuales.map((x) => (x === m2 ? nuevo : x)));
    const u = unidadDeMovil(nuevo, ahora);
    if (u) await this.avisarUnidad(u);
    return u;
  }

  // ─── Incidentes compartidos, avisos y alertas ────────────────────────────

  /** El IncidenteAgent avisa que esta central se sumó a un incidente compartido. */
  async incidenteSumado(incidenteId: string, sumada: CentralSumada): Promise<void> {
    if (sumada.central !== this.name) {
      console.warn(`CentralAgent ${this.name}: aviso de suma para ${sumada.central}, se ignora`);
      return;
    }
    const incidentes = sumarIncidente(this.state.incidentes, incidenteId);
    if (incidentes.length === this.state.incidentes.length) return;
    this.guardar({ incidentes });
    // Agendado (no en línea): el incidente está esperando esta llamada.
    if (this.state.unidades.length || (await this.cargarMoviles()).length) {
      try {
        await this.schedule(0, "anotarUnidadesEn", { incidente_id: incidenteId });
      } catch (e) {
        console.error(`CentralAgent ${this.name}: no se pudo agendar las unidades para ${incidenteId}`, e);
      }
    }
  }

  /** Callback agendado: la posición actual de cada unidad entra a la bitácora del incidente. */
  async anotarUnidadesEn(encargo: { incidente_id: string }): Promise<void> {
    await this.avisarIncidentes(await this.unidades(), [encargo.incidente_id]);
  }

  /** Recibe un aviso automático (informar, no ordenar), con la marca "no confirmado". */
  async recibirAviso(aviso: Aviso): Promise<void> {
    this.guardar({ avisos: agregarAviso(this.state.avisos, aviso) });
  }

  /** Recibe una alerta del vigía de su comuna. */
  async recibirAlertaVigia(alerta: AlertaVigia): Promise<void> {
    if (!aceptaAlerta(this.state.central ?? describirCentral(this.name), alerta)) {
      console.warn(`CentralAgent ${this.name}: alerta ${alerta.id} de otra comuna, se ignora`);
      return;
    }
    this.guardar({ alertas: agregarAlerta(this.state.alertas, alerta) });
  }

  // ─── Copiloto de voz ─────────────────────────────────────────────────────

  private memoria(llamadaId: string): MemoriaCopiloto {
    let m = this.memorias.get(llamadaId);
    if (!m) {
      m = {
        presupuesto: new Presupuesto(LIMITES_COPILOTO.max_llamadas_llm, LIMITES_COPILOTO.max_tokens),
        base: 0,
        emitiendo: false,
        ultima_firma: null,
        actualizaciones: 0,
      };
      this.memorias.set(llamadaId, m);
    }
    return m;
  }

  /**
   * El operador atiende una llamada. Crea la llamada en curso. Si ya hay una, la devuelve.
   * `simulada` por defecto es true en modo replay.
   */
  @callable({ description: "Empezar una llamada con el copiloto" })
  async iniciarLlamada(opciones?: { id?: string; t?: string; simulada?: boolean }): Promise<EstadoLlamada> {
    const actual = this.state.llamada;
    if (actual && enCurso(actual)) return actual;
    if (actual) this.memorias.delete(actual.id);
    const llamada = nuevaLlamada({
      id: opciones?.id ?? nuevoId("lla"),
      central: this.name,
      t: opciones?.t ?? new Date().toISOString(),
      simulada: opciones?.simulada ?? this.env.MODO === "replay",
    });
    this.guardar({ llamada });
    return llamada;
  }

  /**
   * Agrega un segmento final de la transcripción. El copiloto extrae datos (LLM, salida JSON
   * validada; reglas si no hay LLM), sugiere la pregunta que falta y, cuando hay lugar y tipo,
   * emite la Señal (una vez; luego, actualizaciones si cambian los datos).
   * Si no hay llamada en curso, la inicia.
   */
  @callable({ description: "Agregar texto transcrito a la llamada en curso" })
  async agregarTranscripcion(texto: string, t?: string): Promise<SugerenciaCopiloto> {
    const hora = t ?? new Date().toISOString();
    const vigente = this.state.llamada;
    const llamada = vigente && enCurso(vigente) ? vigente : await this.iniciarLlamada({ t: hora });

    const conSegmento = agregarSegmento(llamada, typeof texto === "string" ? texto : "", hora);
    if (conSegmento === llamada) return llamada.sugerencia ?? armarSugerencia(datosVacios(), "fallback");
    this.guardar({ llamada: conSegmento });

    const id = conSegmento.id;
    const base = conSegmento.transcripcion.length;
    const memoria = this.memoria(id);
    const extraccion = await extraerDatos(this.env, textos(conSegmento), {
      presupuesto: memoria.presupuesto,
      max_tokens: LIMITES_COPILOTO.max_tokens_salida,
    });
    const sugerencia = armarSugerencia(extraccion.datos, extraccion.origen);

    // Mientras esperaba al LLM pudo llegar otro segmento o terminar la llamada.
    const ahora = this.state.llamada;
    if (!ahora || ahora.id !== id || base < memoria.base) return sugerencia;
    memoria.base = base;
    this.guardar({ llamada: { ...ahora, sugerencia } });

    if (enCurso(ahora)) await this.emitirSiCorresponde(id, extraccion.datos, hora);
    return sugerencia;
  }

  /**
   * Termina la llamada. Si aún no se emitió la Señal y hay datos suficientes, la emite; si ya
   * se emitió y los datos cambiaron, emite la actualización. Devuelve la Señal emitida ahora
   * (o null). El ID de la primera Señal queda en `llamada.senal_id`.
   */
  @callable({ description: "Terminar la llamada en curso" })
  async terminarLlamada(): Promise<Senal | null> {
    const actual = this.state.llamada;
    if (!actual || !enCurso(actual)) return null;
    const ultimo = actual.transcripcion[actual.transcripcion.length - 1];
    const hora = actual.simulada && ultimo ? ultimo.t : new Date().toISOString();
    const datos = actual.sugerencia?.datos ?? extraerPorReglas(textos(actual));

    const senal = await this.emitirSiCorresponde(actual.id, datos, hora);
    const despues = this.state.llamada;
    if (despues && despues.id === actual.id) this.guardar({ llamada: terminar(despues, hora) });
    this.memorias.delete(actual.id);
    return senal;
  }

  /**
   * Emite la Señal de la llamada a la Queue si toca (ver turnoSenal). Marca el estado antes de
   * enviar para no emitir dos veces; si el envío falla, deshace la marca.
   */
  private async emitirSiCorresponde(llamadaId: string, datos: Senal["datos"], t: string): Promise<Senal | null> {
    const llamada = this.state.llamada;
    if (!llamada || llamada.id !== llamadaId || !datos) return null;
    const memoria = this.memoria(llamadaId);
    if (memoria.emitiendo) return null;
    const turno = turnoSenal(llamada, datos, memoria, listaParaSenal(datos));
    if (!turno.emitir) return null;

    memoria.emitiendo = true;
    const antes = { ultima_firma: memoria.ultima_firma, actualizaciones: memoria.actualizaciones };
    try {
      const senal = await construirSenal({ llamada, datos, n: turno.n, t });
      memoria.ultima_firma = firmaDatos(datos);
      if (turno.n === 0) {
        const vigente = this.state.llamada;
        if (vigente && vigente.id === llamadaId) this.guardar({ llamada: { ...vigente, senal_id: senal.id } });
      } else {
        memoria.actualizaciones = turno.n;
      }
      try {
        await this.env.SENALES.send({ senal, origen: "copiloto" });
      } catch (e) {
        memoria.ultima_firma = antes.ultima_firma;
        memoria.actualizaciones = antes.actualizaciones;
        const vigente = this.state.llamada;
        if (turno.n === 0 && vigente && vigente.id === llamadaId) this.guardar({ llamada: { ...vigente, senal_id: null } });
        console.error(`CentralAgent ${this.name}: no se pudo emitir la Señal ${senal.id}`, e);
        return null;
      }
      return senal;
    } finally {
      memoria.emitiendo = false;
    }
  }
}

/** Menos de 30 m: no vale pedir ruta (la red resuelve el tramo). */
function distanciaCorta(a: Coordenada, b: Coordenada): boolean {
  const dy = (a[1] - b[1]) * 111_320;
  const dx = (a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot(dx, dy) < 30;
}
