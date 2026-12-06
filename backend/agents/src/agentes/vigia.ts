// VigiaAgent: el monitor de una comuna. Nombre = código de la comuna (ej. "13114").
// Dueño: orquestador. Lógica pura en src/vigia/** (reglas locales).
//
// Mira las Señales de su comuna (de la Queue, vía src/cola.ts) y aplica reglas locales que el
// orquestador no ve: concentración, fuera de lo normal, señal sin incidente (CONFIG.vigia).
// Cuando una regla se cumple, emite vigia.alerta al OrquestadorAgent y a la CentralAgent de su
// comuna. No consulta fuentes. La línea base de "fuera de lo normal" sale de su propia historia
// o, si no tiene, de los casos de Carabineros en D1.
// Con CONFIG.agentes_ia.vigia, el agente de IA (T29) da una segunda opinión en texto cuando la P
// de Jev de las señales de la alerta queda entre 0,5 y 0,8 (D16). La alerta sale igual.

import { Agent, callable } from "agents";
import { COMUNAS_SANTIAGO, CONFIG } from "../config";
import type { AlertaVigia, EstadoVigia, Senal, TipoIncidente } from "../contrato";
import type { Env } from "../env";
import { idCentralMunicipal } from "../ids";
import { esDescartable } from "../orquestador/recepcion";
import { central, orquestador } from "../stubs";
import { diaHoraLocal, lineaBase, priorLeyStop, type ConteoHora } from "../vigia/linea-base";
import { conSegundaOpinion } from "../vigia/opinion";
import { PARAMETROS_VIGIA } from "../vigia/parametros";
import {
  estadoVigia,
  pendientesVencidas,
  registroDesdeSenal,
  reglaConcentracion,
  reglaFueraDeLoNormal,
  reglaSinIncidente,
  relojVigia,
  soloNuevas,
  type AlertaCandidata,
  type AlertaGuardada,
  type EstadoRegistroVigia,
  type RegistroVigia,
} from "../vigia/reglas";

interface FilaRegistro {
  id: string;
  tipo: string | null;
  sector: string | null;
  t_ms: number;
  fuente_raiz: string;
  simulada: number;
  estado: string;
}

/** Mismo normalizado que backend/mcp/src/datos.ts (columna comunas.nombre_busqueda). */
function nombreBusqueda(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

export class VigiaAgent extends Agent<Env, EstadoVigia> {
  initialState: EstadoVigia = {
    comuna: "",
    senales_ultima_hora: 0,
    alertas_activas: [],
    actualizado_en: new Date(0).toISOString(),
  };

  private tablasListas = false;
  /** Casos por semana de Carabineros (undefined: aún no se consultó). */
  private casosSemana: number | null | undefined;
  private cadena: Promise<unknown> = Promise.resolve();

  /**
   * Recibe una Señal de su comuna (o con su comuna entre las posibles). Idempotente por
   * `senal.id`. Devuelve las alertas nuevas que emitió (puede ser []).
   */
  async recibirSenal(senal: Senal): Promise<AlertaVigia[]> {
    const turno = this.cadena.then(() => this.procesarSenal(senal));
    this.cadena = turno.catch(() => undefined);
    return turno;
  }

  /** Estado del vigía: señales de la última hora y alertas activas. */
  @callable({ description: "Estado del vigía de la comuna" })
  async estado(): Promise<EstadoVigia> {
    return { ...this.state, comuna: this.state.comuna || this.name };
  }

  /** Replay de nuevo: olvida las señales simuladas, las alertas y el reloj de señales. */
  async reiniciarSimulados(): Promise<void> {
    const turno = this.cadena.then(async () => {
      this.asegurarTablas();
      this.sql`DELETE FROM vig_senales WHERE simulada = 1`;
      this.sql`DELETE FROM vig_senales_ia WHERE simulada = 1`;
      this.sql`DELETE FROM vig_alertas`;
      this.sql`DELETE FROM vig_reloj`;
      await this.publicarEstado();
    });
    this.cadena = turno.catch(() => undefined);
    await turno;
  }

  /** Callback agendado: revisa las señales sueltas que cumplieron el plazo. */
  async revisar(_bloque?: string): Promise<void> {
    const turno = this.cadena.then(() => this.revisarPendientes());
    this.cadena = turno.catch(() => undefined);
    await turno;
  }

  // ─── Lógica (delgada: llama a src/vigia/**) ────────────────────────────────

  private async procesarSenal(senal: Senal): Promise<AlertaVigia[]> {
    this.asegurarTablas();
    const ya = this.sql<{ id: string }>`SELECT id FROM vig_senales WHERE id = ${senal.id}`[0];
    if (ya) return [];
    // El ruido (Jev bajo el umbral de hecho delictual) no cuenta para las reglas.
    if (esDescartable(senal)) return [];

    const r = registroDesdeSenal(senal);
    this.sql`INSERT INTO vig_senales (id, tipo, sector, t_ms, fuente_raiz, simulada, estado)
      VALUES (${r.id}, ${r.tipo}, ${r.sector}, ${r.t_ms}, ${r.fuente_raiz}, ${r.simulada ? 1 : 0}, ${r.estado})`;
    if (CONFIG.agentes_ia.vigia) {
      this.sql`INSERT OR IGNORE INTO vig_senales_ia (id, t_ms, simulada, senal)
        VALUES (${r.id}, ${r.t_ms}, ${r.simulada ? 1 : 0}, ${JSON.stringify(senal)})`;
    }
    if (r.tipo) this.sumarConteo(r.t_ms, r.tipo);
    this.moverReloj(r.t_ms);

    const ahora = this.reloj();
    const registros = this.registros(ahora);
    const prior = priorLeyStop(await this.casosLeyStop());
    const conteos = this.conteos();
    const hoy = diaHoraLocal(ahora).dia;
    const candidatas: AlertaCandidata[] = [
      ...reglaConcentracion(registros, ahora, this.comuna),
      ...reglaFueraDeLoNormal(registros, ahora, this.comuna, (tipo: TipoIncidente, hora: number) =>
        lineaBase(conteos, hora, tipo, hoy, prior),
      ),
    ];
    const emitidas = await this.emitir(candidatas);
    const sinIncidente = await this.revisarPendientes(false);
    await this.publicarEstado();
    if (r.estado === "pendiente") await this.agendarRevision();
    return [...emitidas, ...sinIncidente];
  }

  /** Regla "señal sin incidente": pregunta al orquestador por las pendientes vencidas. */
  private async revisarPendientes(publicar = true): Promise<AlertaVigia[]> {
    this.asegurarTablas();
    const ahora = this.reloj();
    const vencidas = pendientesVencidas(this.registros(ahora), ahora);
    let emitidas: AlertaVigia[] = [];
    if (vencidas.length > 0) {
      try {
        const orq = await orquestador(this.env);
        const estados = await orq.estadoSenales(vencidas.map((v) => v.id));
        const { alertas, cambios } = reglaSinIncidente(vencidas, estados, ahora, this.comuna);
        for (const [id, estado] of Object.entries(cambios)) this.marcar(id, estado);
        emitidas = await this.emitir(alertas);
      } catch (error) {
        console.error(`vigía ${this.comuna}: no se pudo revisar señales sueltas`, error);
      }
    }
    if (publicar) await this.publicarEstado();
    const quedan = this.sql<{ n: number }>`SELECT COUNT(*) AS n FROM vig_senales WHERE estado = 'pendiente'`[0]?.n ?? 0;
    if (publicar && quedan > 0) await this.agendarRevision();
    return emitidas;
  }

  /** Guarda las alertas nuevas y las manda al orquestador y a la central de la comuna. */
  private async emitir(candidatas: AlertaCandidata[]): Promise<AlertaVigia[]> {
    const guardadas = this.sql<{ clave: string }>`SELECT clave FROM vig_alertas`;
    const nuevas = await this.conOpinion(soloNuevas(candidatas, guardadas));
    for (const c of nuevas) {
      this.sql`INSERT OR IGNORE INTO vig_alertas (clave, id, vigente_hasta_ms, alerta)
        VALUES (${c.clave}, ${c.alerta.id}, ${c.vigente_hasta_ms}, ${JSON.stringify(c.alerta)})`;
    }
    for (const c of nuevas) {
      // Avisar es un extra: si una pieza falla, la alerta ya quedó guardada y no se reintenta la señal.
      try {
        await (await orquestador(this.env)).recibirAlertaVigia(c.alerta);
      } catch (error) {
        console.error(`vigía ${this.comuna}: el orquestador no recibió ${c.alerta.id}`, error);
      }
      try {
        await (await central(this.env, idCentralMunicipal(this.comuna))).recibirAlertaVigia(c.alerta);
      } catch (error) {
        console.error(`vigía ${this.comuna}: la central no recibió ${c.alerta.id}`, error);
      }
    }
    return nuevas.map((c) => c.alerta);
  }

  /**
   * Segunda opinión del agente de IA (T29) en las alertas nuevas cuya P de Jev queda en la banda
   * "señal" de D16. Apagada con CONFIG.agentes_ia.vigia = false. La alerta sale igual.
   */
  private async conOpinion(nuevas: AlertaCandidata[]): Promise<AlertaCandidata[]> {
    if (!CONFIG.agentes_ia.vigia) return nuevas;
    const salida: AlertaCandidata[] = [];
    for (const c of nuevas) {
      const senales = c.alerta.senales
        .map((id) => this.sql<{ senal: string }>`SELECT senal FROM vig_senales_ia WHERE id = ${id}`[0]?.senal)
        .filter((x): x is string => typeof x === "string")
        .map((x) => JSON.parse(x) as Senal);
      salida.push({ ...c, alerta: await conSegundaOpinion(this.env, c.alerta, senales) });
    }
    return salida;
  }

  /** Actualiza el state (para useAgent) y avisa al orquestador (vigia.estado para el mapa). */
  private async publicarEstado(): Promise<void> {
    const ahora = this.reloj();
    const guardadas = this.sql<{ clave: string; vigente_hasta_ms: number; alerta: string }>`
      SELECT clave, vigente_hasta_ms, alerta FROM vig_alertas WHERE vigente_hasta_ms > ${ahora}`.map(
      (f): AlertaGuardada => ({ clave: f.clave, vigente_hasta_ms: f.vigente_hasta_ms, alerta: JSON.parse(f.alerta) }),
    );
    const estado = estadoVigia(this.comuna, this.registros(ahora), guardadas, ahora);
    this.setState(estado);
    try {
      await (await orquestador(this.env)).notificarEstadoVigia(estado);
    } catch (error) {
      console.error(`vigía ${this.comuna}: no se pudo informar el estado`, error);
    }
  }

  private async agendarRevision(): Promise<void> {
    // Una revisión por bloque de tiempo: la carga es el bloque siguiente, así dos señales del
    // mismo bloque no agendan dos revisiones, y la revisión en curso puede agendar la próxima.
    const bloque = Math.floor(Date.now() / (PARAMETROS_VIGIA.revision_s * 1000)) + 1;
    await this.schedule(PARAMETROS_VIGIA.revision_s, "revisar", `b${bloque}`, { idempotent: true });
  }

  // ─── SQLite y reloj ────────────────────────────────────────────────────────

  private get comuna(): string {
    return this.name;
  }

  private asegurarTablas(): void {
    if (this.tablasListas) return;
    this.sql`CREATE TABLE IF NOT EXISTS vig_senales (
      id TEXT PRIMARY KEY, tipo TEXT, sector TEXT, t_ms INTEGER NOT NULL,
      fuente_raiz TEXT NOT NULL, simulada INTEGER NOT NULL, estado TEXT NOT NULL)`;
    this.sql`CREATE INDEX IF NOT EXISTS vig_senales_t ON vig_senales (t_ms)`;
    this.sql`CREATE TABLE IF NOT EXISTS vig_conteos (
      dia TEXT NOT NULL, hora INTEGER NOT NULL, tipo TEXT NOT NULL, n INTEGER NOT NULL,
      PRIMARY KEY (dia, hora, tipo))`;
    this.sql`CREATE TABLE IF NOT EXISTS vig_alertas (
      clave TEXT PRIMARY KEY, id TEXT NOT NULL, vigente_hasta_ms INTEGER NOT NULL, alerta TEXT NOT NULL)`;
    this.sql`CREATE TABLE IF NOT EXISTS vig_reloj (k INTEGER PRIMARY KEY, senal_ms INTEGER, real_ms INTEGER)`;
    // La Señal completa, solo para la segunda opinión del agente de IA (T29).
    this.sql`CREATE TABLE IF NOT EXISTS vig_senales_ia (
      id TEXT PRIMARY KEY, t_ms INTEGER NOT NULL, simulada INTEGER NOT NULL, senal TEXT NOT NULL)`;
    this.tablasListas = true;
  }

  private registros(ahora: number): RegistroVigia[] {
    const desde = ahora - PARAMETROS_VIGIA.retencion_min * 60_000;
    this.sql`DELETE FROM vig_senales WHERE t_ms < ${desde}`;
    this.sql`DELETE FROM vig_senales_ia WHERE t_ms < ${desde}`;
    this.sql`DELETE FROM vig_alertas WHERE vigente_hasta_ms < ${desde}`;
    return this.sql<FilaRegistro>`SELECT * FROM vig_senales ORDER BY t_ms`.map((f) => ({
      id: f.id,
      tipo: f.tipo as TipoIncidente | null,
      sector: f.sector,
      t_ms: f.t_ms,
      fuente_raiz: f.fuente_raiz,
      simulada: f.simulada === 1,
      estado: f.estado as EstadoRegistroVigia,
    }));
  }

  private marcar(id: string, estado: EstadoRegistroVigia): void {
    this.sql`UPDATE vig_senales SET estado = ${estado} WHERE id = ${id}`;
  }

  private sumarConteo(tMs: number, tipo: string): void {
    const { dia, hora } = diaHoraLocal(tMs);
    this.sql`INSERT INTO vig_conteos (dia, hora, tipo, n) VALUES (${dia}, ${hora}, ${tipo}, 1)
      ON CONFLICT (dia, hora, tipo) DO UPDATE SET n = n + 1`;
  }

  private conteos(): ConteoHora[] {
    return this.sql<{ dia: string; hora: number; tipo: string; n: number }>`SELECT dia, hora, tipo, n FROM vig_conteos`;
  }

  /** La hora de la señal más nueva y la hora real en que llegó. */
  private moverReloj(senalMs: number): void {
    const fila = this.sql<{ senal_ms: number }>`SELECT senal_ms FROM vig_reloj WHERE k = 1`[0];
    if (fila && fila.senal_ms >= senalMs) return;
    this.sql`INSERT OR REPLACE INTO vig_reloj (k, senal_ms, real_ms) VALUES (1, ${senalMs}, ${Date.now()})`;
  }

  private reloj(): number {
    const fila = this.sql<{ senal_ms: number | null; real_ms: number | null }>`SELECT senal_ms, real_ms FROM vig_reloj WHERE k = 1`[0];
    return relojVigia(fila?.senal_ms ?? null, fila?.real_ms ?? null, Date.now());
  }

  /**
   * Casos por semana de la comuna según Carabineros (promedio de las últimas semanas), desde D1.
   * Null si D1 no tiene las tablas o la comuna: la línea base usa el valor por defecto.
   */
  private async casosLeyStop(): Promise<number | null> {
    if (this.casosSemana !== undefined) return this.casosSemana;
    this.casosSemana = null;
    const nombre = COMUNAS_SANTIAGO.find((c) => c.codigo === this.comuna)?.nombre;
    if (!nombre || !this.env.DB) return null;
    try {
      const fila = await this.env.DB.prepare(
        `SELECT AVG(cs.casos) AS promedio FROM casos_semana cs
         JOIN comunas c ON c.id = cs.comuna_id
         WHERE c.nombre_busqueda = ? AND cs.semana_id > (SELECT MAX(id) FROM semanas) - ?`,
      )
        .bind(nombreBusqueda(nombre), PARAMETROS_VIGIA.linea_base.semanas_ley_stop)
        .first<{ promedio: number | null }>();
      this.casosSemana = typeof fila?.promedio === "number" ? fila.promedio : null;
    } catch {
      this.casosSemana = null;
    }
    return this.casosSemana;
  }
}
