// MundoAgent: el mundo vivo de la demo (D28, D29, D30; #38 y #39). Uno solo: "santiago".
//
// La verdad vive SOLO aquí: el crimen que entra por la llamada y la ruta que sorteó el criminal.
// Se guarda en el storage del DO, nunca en el estado del Agent (useAgent lo transmitiría), y no
// acepta conexiones WebSocket. La ruta sorteada nunca va al motor, al incidente ni al panel.
//
// - recibirCrimen: el CrimenLlamada de argos-mcp → Señal { puerta: "llamada" } por el camino
//   normal (Queue SENALES y orquestador) → incidente → playbook. Propone la patrulla más
//   cercana a la central dueña (src/mundo/cercana.ts). Sortea la huida del criminal.
// - revisarMundo: alarma cada CONFIG.criminal.revision_s mientras haya un criminal activo (sin
//   crimen, el DO duerme). Avistamientos → Señal "terreno"; final (atrapado o escapado) → la
//   bitácora del incidente. Tras el final el auto desaparece (#42): la interceptora queda en la
//   escena hasta que el operador la libera y las demás vuelven solas con aviso
//   (src/mundo/final.ts).
// - Re-objetivo (#43): si una señal nueva cambia la primera ruta del plan, propone a cada unidad
//   con misión el punto nuevo que calculó el motor (src/mundo/reobjetivo.ts). Mira solo el
//   expediente, nunca la ruta sorteada (D30). La unidad sigue al punto viejo hasta que el
//   operador confirma.
// - estado(): lo público. tablero(): lo público con rutas, propuestas pendientes y llamadas
//   (src/mundo/tablero.ts).
//
// Sin crimen no pasa nada: nada abre incidentes solo.

import { Agent, type Connection } from "agents";
import { CONFIG } from "../config";
import type { CentralId, Coordenada, Expediente, FinalCaso, Propuesta, ResumenIncidente, Senal, Tablero, Unidad } from "../contrato";
import {
  autoEnMundo,
  hashTexto,
  mulberry32,
  posicionCriminal,
  revisarCriminal,
  semillaDe,
  trazarHuida,
  velocidadDe,
  type FinalCriminal,
  type HuidaCriminal,
  type RutaSorteable,
} from "../criminal/criminal";
import { estadoPublico, hallazgoCortePasado, hallazgoFinal, hallazgoIntento, hallazgoTrasIntento, type PasoTrasCorte, hallazgoPerdida, hallazgoRelevo, hallazgoVuelta, senalCamara, senalPerdida, senalTerreno, type EstadoMundo, type FinalPublico } from "../criminal/vistas";
import type { Env } from "../env";
import { ACTORES } from "../eventos";
import { idDeterminista } from "../ids";
import { camarasAlPaso } from "../mundo/camaras";
import type { IntentoDetencion } from "../criminal/detencion";
import { cortesPasados, doblo, elegirContacto, horaUltimaVista, probabilidadPerdida, propuestaContacto, trayectoSeguimiento } from "../mundo/contacto";
import { MARCA_CERCANA, plazoAprobacionS, proponerMasCercana } from "../mundo/cercana";
import { misionesEjecutadas, planFinal } from "../mundo/final";
import { armarMoviles, FLOTA, unidadDeMovil } from "../mundo/flota";
import type { ResumenCentral } from "./central";
import { misionesVigentes, proponerReobjetivo } from "../mundo/reobjetivo";
import { etasAPuntos, propuestaRecorte, puntosAdelante, siguientePaso } from "../mundo/recorte";
import { armarTablero, type RegistroLlamada } from "../mundo/tablero";
import { central, incidente, orquestador } from "../stubs";
import { cargarGrafo, clienteRutas, configurarRutas, distanciaM, parametrosDeConfig, rutasProbables } from "../tactico";
import { senalDeCrimen, turnoCrimen, type CrimenLlamada, type TurnoCrimen } from "../voz/crimen";

/** Lo que se guarda de cada crimen. `criminal` es la verdad: no sale por estado(). */
interface RegistroCrimen {
  crimen: CrimenLlamada;
  version: number;
  senales: string[];
  incidente_id: string | null;
  /** Señal más reciente (para los datos de la señal de terreno). */
  datos: Senal["datos"];
  punto: { lat: number; lon: number } | null;
  criminal: { huida: HuidaCriminal; inicio_ms: number } | null;
  /** Móviles que lo veían en la última revisión. */
  cerca: string[];
  /** El final y las unidades que quedaron en la escena. Tras él, el auto ya no existe. */
  final: (FinalCriminal & { t: string; en_escena?: string[]; punto?: { lat: number; lon: number } }) | null;
  cercana: { propuesta_id: string; unidad: string; eta_s: number } | null;
  /**
   * Final de la primera ruta del plan en la última revisión (#43). Sale del expediente (lo que
   * ve el sistema), no de la huida sorteada.
   */
  ruta_vista?: Coordenada | null;
  /** Re-objetivos propuestos (#43). */
  reobjetivos?: string[];
  /** Metros de la huida recorridos en la revisión anterior (para ver qué cámaras pasó entre medio). */
  recorrido_m?: number;
  /** Hora (ms) de la revisión anterior: los eventos de la huida (src/criminal/eventos.ts) cubren el tramo entre medio. */
  revisado_ms?: number;
  /** Cámaras fijas que ya lo vieron (src/mundo/camaras.ts): cada una avisa una vez. */
  camaras_vistas?: string[];
  /**
   * Unidad de contacto (src/mundo/contacto.ts): la que lo sigue. `siguiendo` desde que se ejecutó
   * su propuesta; `ultima_senal_ms`, el último aviso de dónde va; `revisado_ms`/`revisado_m`, la
   * revisión anterior mientras lo sigue (para saber si lo perdió). `descartadas`: las que el
   * operador frenó o que lo perdieron de vista (no se vuelven a proponer).
   */
  contacto?: {
    unidad: string;
    central: CentralId;
    propuesta_id: string;
    siguiendo: boolean;
    ultima_senal_ms: number;
    revisado_ms?: number;
    revisado_m?: number;
  } | null;
  contacto_descartadas?: string[];
  /**
   * Apoyo (src/mundo/contacto.ts): la segunda unidad que lo sigue, detrás de la de contacto. Si la
   * de contacto lo pierde, el apoyo toma el contacto.
   */
  apoyo?: { unidad: string; central: CentralId; propuesta_id: string; siguiendo: boolean } | null;
  /**
   * Cortes que el auto ya pasó: «unidad@lat,lon» del punto que dejó (una vez por punto; con un
   * nuevo corte más adelante, el punto nuevo puede volver a quedar atrás).
   */
  cortes_pasados?: string[];
  /**
   * Intentos de detención que fallaron (src/criminal/detencion.ts): cada unidad intenta una vez por
   * punto. `recorte`: tras el intento pasó a cortar más adelante (puede intentar de nuevo allá).
   */
  intentos?: (IntentoDetencion & { recorte?: boolean })[];
  /**
   * Otra llamada por el mismo hecho (otro testigo): se unió a un incidente que ya tiene su auto.
   * No arma un segundo criminal: es una señal más del mismo caso.
   */
  testigo_de?: string;
}

/** El lugar de la llamada (o de la última señal), sin la ruta sorteada. */
function lugarDe(r: RegistroCrimen): { lat: number; lon: number } | undefined {
  const { lat, lon } = r.crimen.lugar;
  if (lat !== null && lon !== null) return { lat, lon };
  return r.punto ?? undefined;
}

export interface ResultadoCrimen {
  registrado: boolean;
  estado: TurnoCrimen;
  crimen_id: string;
  version: number;
  senal_id: string | null;
  incidente_id: string | null;
  /** Propuesta de la patrulla más cercana (en la bandeja de su central), si hay. */
  propuesta_cercana: string | null;
  texto: string;
  simulado: true;
}

const clave = (id: string) => `crimen:${id}`;
const CLAVE_ACTIVOS = "activos";
const CLAVE_TICK = "tick_ms";
/** Centrales con móviles en el mundo vivo. */
const PREFIJO_CENTRAL = "central:";
const CENTRALES_MUNDO = [...new Set(FLOTA.map((s) => s.central))];
/** Centrales que tienen bandeja propia (general y samu no deciden propuestas). */
const CENTRAL_CON_BANDEJA = /^(carabineros|pdi|municipal-\d{5})$/;

/** Clave de un punto de corte de una unidad (cortes_pasados). */
function clavePunto(unidad: string, p: { lat: number; lon: number }): string {
  return `${unidad}@${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
}

export class MundoAgent extends Agent<Env, Record<string, never>> {
  initialState: Record<string, never> = {};

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    configurarRutas(env);
  }

  /** La verdad no se transmite: este agente no acepta conexiones. */
  async onConnect(connection: Connection): Promise<void> {
    connection.close(1008, "MundoAgent no acepta conexiones");
  }

  private async leer(id: string): Promise<RegistroCrimen | undefined> {
    return this.ctx.storage.get<RegistroCrimen>(clave(id));
  }

  private async escribir(r: RegistroCrimen): Promise<void> {
    await this.ctx.storage.put(clave(r.crimen.id), r);
  }

  // ─── Crimen por llamada (#38) ────────────────────────────────────────────

  /**
   * El crimen que registró el agente de voz. La primera versión abre el incidente; una mayor lo
   * corrige (misma fuente_raiz); una vieja o repetida se ignora.
   */
  async recibirCrimen(c: CrimenLlamada): Promise<ResultadoCrimen> {
    const previo = await this.leer(c.id);
    const turno = turnoCrimen(previo?.version ?? null, c.version);
    if (turno === "ignorado" && previo) {
      return {
        registrado: false,
        estado: turno,
        crimen_id: c.id,
        version: previo.version,
        senal_id: null,
        incidente_id: previo.incidente_id,
        propuesta_cercana: previo.cercana?.propuesta_id ?? null,
        texto: `Versión ${c.version} ignorada: ya se registró la ${previo.version}.`,
        simulado: true,
      };
    }

    const senal = await senalDeCrimen(c);
    const reg: RegistroCrimen = {
      crimen: c,
      version: c.version,
      senales: [...(previo?.senales ?? []), senal.id],
      incidente_id: previo?.incidente_id ?? null,
      datos: senal.datos,
      punto: senal.lat !== null && senal.lon !== null ? { lat: senal.lat, lon: senal.lon } : (previo?.punto ?? null),
      criminal: previo?.criminal ?? null,
      cerca: previo?.cerca ?? [],
      final: previo?.final ?? null,
      cercana: previo?.cercana ?? null,
      ...(previo?.testigo_de ? { testigo_de: previo.testigo_de } : {}),
    };
    // Se guarda antes de enviar: una repetición concurrente queda como "ignorada".
    await this.escribir(reg);
    try {
      // Camino normal (como el copiloto): la Queue la entrega al orquestador y al vigía.
      await this.env.SENALES.send({ senal, origen: "voz" });
    } catch (e) {
      if (previo) await this.escribir(previo);
      else await this.ctx.storage.delete(clave(c.id));
      throw e;
    }
    // El orquestador es idempotente por senal.id: preguntarle aquí da el incidente al tiro.
    try {
      const r = await (await orquestador(this.env)).recibirSenal(senal);
      reg.incidente_id = r.incidente_id ?? reg.incidente_id;
    } catch (e) {
      console.error(`MundoAgent: el orquestador no respondió por ${senal.id}`, e);
    }

    // Otra llamada por el mismo hecho: el orquestador la unió a un incidente que ya tiene su
    // auto. Es un testigo más, no un segundo auto.
    if (!previo && reg.incidente_id && !reg.testigo_de) {
      const otro = await this.crimenDelIncidente(reg.incidente_id, c.id);
      if (otro) reg.testigo_de = otro;
    }

    // La huida del criminal se sortea una vez, cuando el crimen tiene lugar.
    if (!reg.criminal && reg.punto && !reg.testigo_de) {
      try {
        const rutas = await rutasProbables(
          {
            id: c.id,
            origen: reg.punto,
            hora: c.recibido_en,
            direccion: senal.datos?.huida?.direccion ?? null,
            tipo: senal.datos?.tipo ?? null,
            senal_id: senal.id,
            simulada: true,
          },
          { cliente: clienteRutas(), parametros: parametrosDeConfig(), ajustes: { factor_velocidad: CONFIG.tactico.factor_velocidad_huida } },
        );
        await this.iniciarCriminal(c, rutas.rutas, reg);
      } catch (e) {
        console.error(`MundoAgent: no se pudo sortear la huida de ${c.id}`, e);
      }
    }

    await this.escribir(reg);
    if (!reg.testigo_de) await this.revisarCercana(reg);
    await this.escribir(reg);
    await this.agendar();

    return {
      registrado: true,
      estado: turno,
      crimen_id: c.id,
      version: c.version,
      senal_id: senal.id,
      incidente_id: reg.incidente_id,
      propuesta_cercana: reg.cercana?.propuesta_id ?? null,
      texto:
        turno === "nuevo"
          ? reg.incidente_id
            ? `Crimen registrado. Incidente ${reg.incidente_id} abierto.`
            : "Crimen registrado. El orquestador lo está procesando."
          : `Corrección ${c.version} registrada en el mismo incidente.`,
      simulado: true,
    };
  }

  /**
   * Sortea la huida con las rutas del motor (rutasProbables) y la guarda. La verdad: no va al
   * motor, al incidente ni al panel. Con `reg`, la deja ahí; si no, la lee del storage.
   */
  async iniciarCriminal(c: CrimenLlamada, rutas: RutaSorteable[], reg?: RegistroCrimen): Promise<boolean> {
    const r = reg ?? (await this.leer(c.id));
    if (!r || r.criminal) return false;
    const huida = trazarHuida(rutas, semillaDe(c.id));
    if (!huida) return false;
    const inicio = Date.parse(c.recibido_en);
    r.criminal = { huida, inicio_ms: Number.isFinite(inicio) ? Math.min(inicio, Date.now()) : Date.now() };
    const activos = (await this.ctx.storage.get<string[]>(CLAVE_ACTIVOS)) ?? [];
    if (!activos.includes(c.id)) await this.ctx.storage.put(CLAVE_ACTIVOS, [...activos, c.id]);
    if (!reg) await this.escribir(r);
    return true;
  }

  /** Propone la patrulla más cercana si el incidente sigue abierto y no hay una vigente. */
  private async revisarCercana(reg: RegistroCrimen): Promise<void> {
    if (!reg.incidente_id || !reg.punto || reg.final) return;
    try {
      const stub = await incidente(this.env, reg.incidente_id);
      const e = (await stub.expediente()) as Expediente;
      const inc = e.incidente;
      if (!inc || inc.estado !== "abierto") return;
      const unidades = await this.unidades();
      // En el ensayo con arma, un móvil municipal va al lugar de la llamada.
      // Carabineros queda disponible para el corte que proponga el playbook.
      const municipales = this.env.MODO === "replay" && inc.simulada && (inc.arma === true || inc.tipo === "robo_vehiculo")
        ? unidades.filter((u) => u.mundo_vivo && u.simulada && u.fuerza === "seguridad_municipal" && u.estado === "disponible")
        : [];
      const r = await proponerMasCercana({
        incidente: { id: inc.id, version: inc.version, arma: inc.arma, simulada: inc.simulada },
        destino: { ...reg.punto, nombre: reg.crimen.lugar.nombre ?? reg.crimen.lugar.texto },
        unidades: municipales.length ? municipales : unidades,
        propuestas: e.propuestas,
        evidencia: reg.senales,
        ahora: new Date().toISOString(),
        cliente: clienteRutas(),
        plazo_s: plazoAprobacionS(),
      });
      if (r.accion === "proponer") {
        await stub.proponer([r.propuesta]);
        reg.cercana = { propuesta_id: r.propuesta.id, unidad: r.eta.unidad.id, eta_s: r.eta.eta_s };
      } else if (r.accion === "ya_propuesta") {
        reg.cercana = { propuesta_id: r.propuesta_id, unidad: r.eta.unidad.id, eta_s: r.eta.eta_s };
      }
    } catch (e) {
      console.error(`MundoAgent: no se pudo proponer la patrulla más cercana para ${reg.crimen.id}`, e);
    }
  }

  /**
   * Re-objetivo (#43): con el plan del expediente (nunca con reg.criminal), si cambió la primera
   * ruta, propone el punto nuevo del motor a cada unidad con misión. La propuesta espera al
   * operador; la pendiente que reemplaza vence.
   */
  private async revisarReobjetivo(reg: RegistroCrimen, exp: Expediente, unidades: Unidad[], t: string): Promise<void> {
    const inc = exp.incidente;
    if (!inc || inc.estado !== "abierto" || !reg.incidente_id) return;
    try {
      const r = await proponerReobjetivo({
        incidente: { id: inc.id, simulada: inc.simulada },
        plan: exp.plan,
        propuestas: exp.propuestas,
        decisiones: exp.decisiones,
        unidades,
        ruta_vista: reg.ruta_vista ?? null,
        ahora: t,
        plazo_s: plazoAprobacionS(),
      });
      reg.ruta_vista = r.ruta_vista;
      if (!r.propuestas.length) return;
      const stub = await incidente(this.env, reg.incidente_id);
      for (const p of r.reemplazadas) {
        await stub.registrarEvento({
          tipo: "aprobacion.vencida",
          payload: { propuesta_id: p.id, central: p.central, propuesta_escalar: null },
          actor: ACTORES.tactico,
          incidente_id: inc.id,
          t,
          id: await idDeterminista("evt", `reobjetivo-reemplazado:${p.id}`),
        });
      }
      await stub.proponer(r.propuestas);
      reg.reobjetivos = [...(reg.reobjetivos ?? []), ...r.propuestas.map((p) => p.id)];
    } catch (e) {
      console.error(`MundoAgent: no se pudo revisar el re-objetivo de ${reg.crimen.id}`, e);
    }
  }

  /**
   * Unidad de contacto (src/mundo/contacto.ts): si nadie lo sigue y una unidad lo tiene a la
   * vista, Argos le propone seguirlo (se ejecuta solo, D32). Ejecutada, la pasa a ir detrás del
   * auto; mientras lo sigue, avisa dónde va cada `senal_cada_s`.
   */
  private async revisarContacto(
    reg: RegistroCrimen,
    exp: Expediente,
    unidades: Unidad[],
    rev: ReturnType<typeof revisarCriminal>,
    ahora: number,
    t: string,
  ): Promise<void> {
    const cfg = CONFIG.criminal.contacto;
    const inc = exp.incidente;
    if (!cfg.activo || !reg.criminal || !reg.incidente_id || !inc || inc.estado !== "abierto") return;
    try {
      let c = reg.contacto ?? null;
      // La propuesta de seguir la frenó el operador (o venció): queda libre y no se repite.
      if (c && !c.siguiendo) {
        const p = exp.propuestas.find((x) => x.id === c!.propuesta_id);
        if (p && p.estado !== "pendiente" && p.estado !== "confirmada") {
          reg.contacto_descartadas = [...(reg.contacto_descartadas ?? []), c.unidad];
          reg.contacto = c = null;
        }
      }
      if (!c) {
        const descartadas = new Set(reg.contacto_descartadas ?? []);
        const u = elegirContacto({
          incidente_id: reg.incidente_id,
          linea: reg.criminal.huida.linea,
          auto_m: rev.posicion.recorrido_m,
          cerca: rev.cerca.filter((id) => !descartadas.has(id)),
          unidades,
          propuestas: exp.propuestas,
          actual: null,
        });
        if (!u) return;
        const p = await propuestaContacto({
          incidente: { id: inc.id, version: inc.version, simulada: inc.simulada },
          unidad: u,
          punto: rev.posicion.punto as Coordenada,
          lugar: null,
          evidencia: reg.senales.slice(-3),
          ahora: t,
          plazo_s: plazoAprobacionS(),
        });
        await (await incidente(this.env, reg.incidente_id)).proponer([p]);
        reg.contacto = c = { unidad: u.id, central: u.central, propuesta_id: p.id, siguiendo: false, ultima_senal_ms: ahora };
        return;
      }
      if (!c.siguiendo) {
        const p = exp.propuestas.find((x) => x.id === c!.propuesta_id);
        if (p?.estado !== "confirmada") return;
        const ida = trayectoSeguimiento(
          reg.criminal.huida.linea,
          rev.posicion.recorrido_m,
          cfg.atras_m,
          velocidadDe(reg.criminal.huida) / 3.6,
          reg.criminal.huida.velocidad_kmh ?? CONFIG.criminal.velocidad_auto_kmh,
          ahora,
        );
        if (await (await central(this.env, c.central)).seguirAuto(c.unidad, reg.incidente_id, c.propuesta_id, ida)) {
          c.siguiendo = true;
          c.revisado_ms = ahora;
          c.revisado_m = rev.posicion.recorrido_m;
        }
        return;
      }
      if (await this.perderContacto(reg, c, unidades, rev, ahora, t)) return;
      if (ahora - c.ultima_senal_ms < cfg.senal_cada_s * 1000) return;
      const u = unidades.find((x) => x.id === c!.unidad);
      if (!u) return;
      const s = await senalTerreno({ crimen_id: reg.crimen.id, unidad: u, distancia_m: cfg.atras_m, punto: rev.posicion.punto, t, datos: reg.datos });
      await this.env.SENALES.send({ senal: s, origen: "mundo" });
      reg.senales.push(s.id);
      c.ultima_senal_ms = ahora;
    } catch (e) {
      console.error(`MundoAgent: no se pudo revisar la unidad de contacto de ${reg.crimen.id}`, e);
    }
  }

  /**
   * ¿La unidad de contacto lo perdió de vista en esta revisión? Si sí: avisa el último punto donde
   * lo vio (un poco antes del aviso), lo anota en la bitácora, vuelve a su ronda y queda descartada
   * para este caso. Otra unidad que lo vea puede tomar el contacto. Devuelve true si lo perdió.
   */
  private async perderContacto(
    reg: RegistroCrimen,
    c: NonNullable<RegistroCrimen["contacto"]>,
    unidades: Unidad[],
    rev: ReturnType<typeof revisarCriminal>,
    ahora: number,
    t: string,
  ): Promise<boolean> {
    if (!reg.criminal || !reg.incidente_id) return false;
    const desde_ms = c.revisado_ms ?? ahora;
    const desde_m = c.revisado_m ?? rev.posicion.recorrido_m;
    c.revisado_ms = ahora;
    c.revisado_m = rev.posicion.recorrido_m;
    const segundos = ((ahora - desde_ms) / 1000) * (CONFIG.criminal.ritmo ?? 1);
    const giro = doblo(reg.criminal.huida.cambio_en_m, desde_m, rev.posicion.recorrido_m);
    const azar = mulberry32(hashTexto(`${reg.crimen.id}:perdida:${c.unidad}:${ahora}`))();
    if (azar >= probabilidadPerdida(segundos, giro)) return false;

    // Con un apoyo detrás, la segunda unidad lo sigue teniendo: toma el contacto. No hay pérdida.
    const a = reg.apoyo;
    if (a?.siguiendo) {
      try {
        const h = await hallazgoRelevo({ crimen_id: reg.crimen.id, incidente_id: reg.incidente_id, perdio: c.unidad, sigue: a.unidad, t, evidencia: reg.senales.slice(-3) });
        await (await incidente(this.env, reg.incidente_id)).agregarHallazgo(h);
      } catch (e) {
        console.error(`MundoAgent: no se pudo anotar el relevo de ${c.unidad}`, e);
      }
      try {
        await (await central(this.env, c.central)).volverARonda(c.unidad, reg.incidente_id, true);
      } catch (e) {
        console.error(`MundoAgent: no se pudo devolver ${c.unidad} a su ronda`, e);
      }
      reg.contacto_descartadas = [...(reg.contacto_descartadas ?? []), c.unidad];
      reg.contacto = { unidad: a.unidad, central: a.central, propuesta_id: a.propuesta_id, siguiendo: true, ultima_senal_ms: c.ultima_senal_ms, revisado_ms: ahora, revisado_m: rev.posicion.recorrido_m };
      reg.apoyo = null;
      return true;
    }

    const u = unidades.find((x) => x.id === c.unidad);
    const visto_ms = horaUltimaVista(ahora, c.ultima_senal_ms);
    const visto = new Date(visto_ms).toISOString();
    const punto = posicionCriminal(reg.criminal.huida.linea, reg.criminal.inicio_ms, velocidadDe(reg.criminal.huida), visto_ms).punto;
    if (u) {
      const s = await senalPerdida({ crimen_id: reg.crimen.id, unidad: u, punto, visto, t, datos: reg.datos });
      await this.env.SENALES.send({ senal: s, origen: "mundo" });
      reg.senales.push(s.id);
    }
    try {
      const h = await hallazgoPerdida({ crimen_id: reg.crimen.id, incidente_id: reg.incidente_id, unidad: c.unidad, central: c.central, visto, t, evidencia: reg.senales.slice(-3) });
      await (await incidente(this.env, reg.incidente_id)).agregarHallazgo(h);
    } catch (e) {
      console.error(`MundoAgent: no se pudo anotar que ${c.unidad} lo perdió`, e);
    }
    // Busca en la zona del último punto unos minutos y después vuelve sola a su ronda.
    try {
      const buscar = CONFIG.criminal.contacto.perdida.buscar_min;
      await (await central(this.env, c.central)).despacharMovil(c.unidad, { lat: punto[1], lon: punto[0] }, reg.incidente_id, null, false, false, null, buscar);
    } catch (e) {
      console.error(`MundoAgent: no se pudo mandar a ${c.unidad} a buscar`, e);
    }
    reg.contacto_descartadas = [...(reg.contacto_descartadas ?? []), c.unidad];
    reg.contacto = null;
    return true;
  }

  /**
   * Apoyo (src/mundo/contacto.ts): mientras una unidad lo sigue, otra que lo tiene a la vista se
   * suma detrás (una a la vez, D32: se ejecuta sola tras la ventana de veto). No avisa dónde va (eso
   * lo hace la de contacto); si la de contacto lo pierde, el apoyo toma el contacto.
   */
  private async revisarApoyo(
    reg: RegistroCrimen,
    exp: Expediente,
    unidades: Unidad[],
    rev: ReturnType<typeof revisarCriminal>,
    ahora: number,
    t: string,
  ): Promise<void> {
    const cfg = CONFIG.criminal.contacto;
    const inc = exp.incidente;
    const c = reg.contacto;
    if (!cfg.activo || !cfg.apoyo.activo || !reg.criminal || !reg.incidente_id || !inc || inc.estado !== "abierto" || !c?.siguiendo) return;
    try {
      let a = reg.apoyo ?? null;
      if (a && !a.siguiendo) {
        const p = exp.propuestas.find((x) => x.id === a!.propuesta_id);
        if (p && p.estado !== "pendiente" && p.estado !== "confirmada") {
          reg.contacto_descartadas = [...(reg.contacto_descartadas ?? []), a.unidad];
          reg.apoyo = null;
          return;
        }
        if (p?.estado !== "confirmada") return;
        const ida = trayectoSeguimiento(
          reg.criminal.huida.linea,
          rev.posicion.recorrido_m,
          cfg.atras_m * 2,
          velocidadDe(reg.criminal.huida) / 3.6,
          reg.criminal.huida.velocidad_kmh ?? CONFIG.criminal.velocidad_auto_kmh,
          ahora,
        );
        if (await (await central(this.env, a.central)).seguirAuto(a.unidad, reg.incidente_id, a.propuesta_id, ida)) a.siguiendo = true;
        return;
      }
      if (a) return;
      const descartadas = new Set([...(reg.contacto_descartadas ?? []), c.unidad]);
      const u = elegirContacto({
        incidente_id: reg.incidente_id,
        linea: reg.criminal.huida.linea,
        auto_m: rev.posicion.recorrido_m,
        cerca: rev.cerca.filter((id) => !descartadas.has(id)),
        unidades,
        propuestas: exp.propuestas,
        actual: null,
      });
      if (!u) return;
      const p = await propuestaContacto({
        incidente: { id: inc.id, version: inc.version, simulada: inc.simulada },
        unidad: u,
        punto: rev.posicion.punto as Coordenada,
        lugar: null,
        evidencia: reg.senales.slice(-3),
        ahora: t,
        plazo_s: plazoAprobacionS(),
        apoyo_de: c.unidad,
      });
      await (await incidente(this.env, reg.incidente_id)).proponer([p]);
      reg.apoyo = { unidad: u.id, central: u.central, propuesta_id: p.id, siguiendo: false };
    } catch (e) {
      console.error(`MundoAgent: no se pudo revisar el apoyo de ${reg.crimen.id}`, e);
    }
  }

  /**
   * Cortes que el auto ya pasó: con una unidad siguiéndolo (que informa dónde va), una unidad que
   * iba a cortarlo en un punto que el auto ya dejó atrás deja ese corte y pasa a lo siguiente que
   * sirva (trasCorte): otro corte más adelante, apoyo o su ronda. Una vez por unidad y punto.
   */
  private async revisarCortesPasados(reg: RegistroCrimen, exp: Expediente, unidades: Unidad[], rev: ReturnType<typeof revisarCriminal>, ahora: number, t: string): Promise<void> {
    const cfg = CONFIG.criminal.contacto.corte_pasado;
    const inc = exp.incidente;
    if (!cfg.activo || !reg.criminal || !reg.incidente_id || !inc || inc.estado !== "abierto" || !reg.contacto?.siguiendo) return;
    const hechos = new Set(reg.cortes_pasados ?? []);
    const yaPasado = (u: Unidad) => hechos.has(u.id) || (!!u.mision && hechos.has(clavePunto(u.id, u.mision.destino)));
    const pasados = cortesPasados({
      incidente_id: reg.incidente_id,
      propuestas: exp.propuestas,
      linea: reg.criminal.huida.linea,
      auto_m: rev.posicion.recorrido_m,
      unidades,
      cerca: rev.cerca,
      excluir: [...(reg.contacto_descartadas ?? []), ...unidades.filter(yaPasado).map((u) => u.id), reg.contacto.unidad, ...(reg.apoyo ? [reg.apoyo.unidad] : [])],
      margen_m: cfg.margen_m,
    });
    for (const u of pasados) {
      reg.cortes_pasados = [...(reg.cortes_pasados ?? []), clavePunto(u.id, u.mision!.destino)];
      try {
        const paso = await this.trasCorte(reg, exp, unidades, rev, u.id, u.central, "el auto ya pasó por su punto", ahora, t);
        const h = await hallazgoCortePasado({ crimen_id: reg.crimen.id, incidente_id: reg.incidente_id, unidad: u.id, informa: reg.contacto.unidad, paso, t, evidencia: reg.senales.slice(-3) });
        await (await incidente(this.env, reg.incidente_id)).agregarHallazgo(h);
      } catch (e) {
        console.error(`MundoAgent: no se pudo soltar el corte de ${u.id}`, e);
      }
    }
  }

  /**
   * Una unidad cuyo corte ya no sirve (src/mundo/recorte.ts), en orden: otro corte del plan más
   * adelante si llega antes que el auto (propuesta que se ejecuta tras la ventana de veto, D32);
   * si no, apoyo detrás de la que lo sigue, si va sola y esta queda cerca; si no, vuelve a su ronda.
   * El plan es el del expediente (la vista del sistema, D30). Devuelve lo que hizo.
   */
  private async trasCorte(
    reg: RegistroCrimen,
    exp: Expediente,
    unidades: Unidad[],
    rev: ReturnType<typeof revisarCriminal>,
    unidadId: string,
    centralId: CentralId,
    porque: string,
    ahora: number,
    t: string,
  ): Promise<PasoTrasCorte> {
    const inc = exp.incidente;
    const u = unidades.find((x) => x.id === unidadId);
    const libre = async (): Promise<PasoTrasCorte> => {
      try {
        await (await central(this.env, centralId)).volverARonda(unidadId, reg.incidente_id, true);
      } catch (e) {
        console.error(`MundoAgent: no se pudo devolver ${unidadId} a su ronda`, e);
      }
      return { tipo: "libre" };
    };
    if (!u || !inc || !reg.incidente_id || !reg.criminal) return libre();
    try {
      const puntos = puntosAdelante({
        plan: exp.plan,
        ahora_ms: ahora,
        incidente_id: reg.incidente_id,
        propuestas: exp.propuestas,
        unidad: unidadId,
        excluir_cerca_de: u.mision ? [u.mision.destino.lon, u.mision.destino.lat] : [u.lon, u.lat],
      });
      const etas = await etasAPuntos(clienteRutas(), u, puntos);
      const c = reg.contacto;
      const paso = siguientePaso({
        puntos,
        etas_s: etas,
        al_auto_m: distanciaM([u.lon, u.lat], rev.posicion.punto as Coordenada),
        contacto: c?.siguiendo && c.unidad !== unidadId ? c.unidad : null,
        hay_apoyo: !!reg.apoyo,
      });
      if (paso.tipo === "recorte") {
        const mision = misionesVigentes(exp.propuestas, exp.decisiones).find((p) => p.unidad === unidadId);
        const p = await propuestaRecorte({
          incidente: { id: inc.id, version: inc.version, simulada: inc.simulada },
          unidad: { id: unidadId, central: centralId },
          rol: mision?.rol ?? "interceptar",
          accion: mision?.accion ?? "unidad.despachar",
          punto: paso.punto,
          eta_s: paso.eta_s,
          margen_s: paso.margen_s,
          porque: `${unidadId}: ${porque}`,
          evidencia: reg.senales.slice(-3),
          ahora: t,
          version_plan: exp.plan?.version ?? inc.version,
          plazo_s: plazoAprobacionS(),
        });
        if (!exp.propuestas.some((x) => x.id === p.id)) await (await incidente(this.env, reg.incidente_id)).proponer([p]);
        return { tipo: "recorte", ruta: paso.punto.ruta, margen_s: paso.margen_s };
      }
      if (paso.tipo === "apoyo" && c) {
        const p = await propuestaContacto({
          incidente: { id: inc.id, version: inc.version, simulada: inc.simulada },
          unidad: u,
          punto: rev.posicion.punto as Coordenada,
          lugar: null,
          evidencia: reg.senales.slice(-3),
          ahora: t,
          plazo_s: plazoAprobacionS(),
          apoyo_de: c.unidad,
        });
        await (await incidente(this.env, reg.incidente_id)).proponer([p]);
        reg.apoyo = { unidad: u.id, central: u.central, propuesta_id: p.id, siguiendo: false };
        return paso;
      }
    } catch (e) {
      console.error(`MundoAgent: no se pudo decidir qué hace ${unidadId} tras su corte`, e);
    }
    return libre();
  }

  // ─── Criminal (#39) ──────────────────────────────────────────────────────

  /** Agenda la próxima revisión si hay criminales activos y no hay una ya agendada. */
  private async agendar(): Promise<void> {
    const activos = (await this.ctx.storage.get<string[]>(CLAVE_ACTIVOS)) ?? [];
    if (!activos.length) return;
    const ahora = Date.now();
    const agendado = (await this.ctx.storage.get<number>(CLAVE_TICK)) ?? 0;
    if (agendado > ahora) return;
    const hora = ahora + CONFIG.criminal.revision_s * 1000;
    await this.ctx.storage.put(CLAVE_TICK, hora);
    await this.schedule(CONFIG.criminal.revision_s, "revisarMundo", { hora });
  }

  /** Callback de la alarma: revisa cada criminal activo. Sin activos, no agenda nada más. */
  async revisarMundo(): Promise<void> {
    await this.ctx.storage.put(CLAVE_TICK, 0);
    const activos = (await this.ctx.storage.get<string[]>(CLAVE_ACTIVOS)) ?? [];
    if (!activos.length) return;
    const ahora = Date.now();
    const t = new Date(ahora).toISOString();
    const unidades = await this.unidades();
    const siguen: string[] = [];

    for (const id of activos) {
      const reg = await this.leer(id);
      if (!reg?.criminal || reg.final) continue;
      const exp = reg.incidente_id ? await this.expediente(reg.incidente_id) : null;
      // Pueden atrapar las unidades despachadas a cortar o seguir. Las que solo observan (la
      // municipal ante un arma) lo ven y dan la señal, pero no lo detienen.
      const conMision = new Set(
        misionesEjecutadas(exp?.propuestas ?? [], exp?.decisiones ?? [])
          .filter((mision) => mision.rol !== "observar")
          .map((mision) => mision.unidad),
      );
      const rev = revisarCriminal({
        huida: reg.criminal.huida,
        inicio_ms: reg.criminal.inicio_ms,
        t_ms: ahora,
        unidades,
        cerca_antes: reg.cerca,
        con_mision: conMision,
        crimen_id: id,
        intentados: new Set((reg.intentos ?? []).filter((x) => !x.recorte).map((x) => x.unidad)),
        contacto: reg.contacto?.siguiendo ? reg.contacto.unidad : null,
        t_anterior_ms: reg.revisado_ms,
      });
      reg.revisado_ms = ahora;
      // Intentos fallidos: el auto siguió. Quedan solo en la bitácora del caso.
      for (const intento of rev.intentos) {
        const entrada: IntentoDetencion & { recorte?: boolean } = { ...intento };
        reg.intentos = [...(reg.intentos ?? []), entrada];
        if (!reg.incidente_id) continue;
        try {
          const h = await hallazgoIntento({ crimen_id: id, incidente_id: reg.incidente_id, intento, evidencia: reg.senales.slice(-3) });
          await (await incidente(this.env, reg.incidente_id)).agregarHallazgo(h);
        } catch (e) {
          console.error(`MundoAgent: no se pudo anotar el intento de ${intento.unidad}`, e);
        }
        // Falló: ya no corta ahí. Sin unidad de contacto, se queda y pasa a seguirlo (revisarContacto).
        // Con una: otro corte más adelante, apoyo o vuelve a su ronda (src/mundo/recorte.ts).
        if (reg.contacto && exp) {
          const paso = await this.trasCorte(reg, exp, unidades, rev, intento.unidad, intento.central as CentralId, "no lo detuvo en su punto", ahora, t);
          if (paso.tipo === "recorte") entrada.recorte = true;
          try {
            const h = await hallazgoTrasIntento({ crimen_id: id, incidente_id: reg.incidente_id, unidad: intento.unidad, paso, t, evidencia: reg.senales.slice(-3) });
            await (await incidente(this.env, reg.incidente_id)).agregarHallazgo(h);
          } catch (e) {
            console.error(`MundoAgent: no se pudo anotar qué hace ${intento.unidad} tras el intento`, e);
          }
        }
      }

      for (const v of rev.nuevos_avistamientos) {
        const s = await senalTerreno({ crimen_id: id, unidad: v.unidad, distancia_m: v.distancia_m, punto: rev.posicion.punto, t, datos: reg.datos });
        try {
          await this.env.SENALES.send({ senal: s, origen: "mundo" });
          reg.senales.push(s.id);
        } catch (e) {
          console.error(`MundoAgent: no se pudo emitir el avistamiento ${s.id}`, e);
        }
      }
      reg.cerca = rev.cerca;

      // Cámaras fijas: solo las que el auto pasó desde la revisión anterior, a la hora en que pasó.
      const cam = CONFIG.criminal.camaras;
      if (cam.activo && !rev.final) {
        const vistas = new Set(reg.camaras_vistas ?? []);
        const pasos = camarasAlPaso(reg.criminal.huida.linea, reg.recorrido_m ?? 0, rev.posicion.recorrido_m, cam.radio_m, vistas);
        const mps = velocidadDe(reg.criminal.huida) / 3.6;
        for (const paso of pasos) {
          const hora = new Date(Math.min(ahora, reg.criminal.inicio_ms + Math.round((paso.metros / mps) * 1000))).toISOString();
          const s = await senalCamara({ crimen_id: id, camara: paso.camara, t: hora, datos: reg.datos, vehiculo: reg.crimen.vehiculo });
          try {
            await this.env.SENALES.send({ senal: s, origen: "mundo" });
            reg.senales.push(s.id);
            vistas.add(paso.camara.id);
          } catch (e) {
            console.error(`MundoAgent: no se pudo emitir la cámara ${s.id}`, e);
          }
        }
        reg.camaras_vistas = [...vistas];
      }
      reg.recorrido_m = rev.posicion.recorrido_m;

      // Un incidente cerrado por el operador termina la simulación sin resultado.
      const cerrado = exp?.incidente?.estado === "cerrado";
      if (rev.final || cerrado) {
        reg.final = rev.final ? { ...rev.final, t } : { resultado: "escapado", texto: "El incidente se cerró antes del final.", t };
        // Dónde cerró: donde chocó o se bajaron (un hecho visible); si no, el punto de la unidad
        // que lo atrapó (lo que se ve en el mapa); en el escape, el lugar de la llamada (nunca la
        // ruta sorteada).
        const captora = rev.final?.resultado === "atrapado" ? unidades.find((u) => u.id === (rev.final as { unidad: string }).unidad) : undefined;
        const evento = rev.final?.como && rev.final.como !== "corte" && rev.final.lugar ? rev.final.lugar : null;
        reg.final.punto = evento ? { lat: evento[1], lon: evento[0] } : captora ? { lat: captora.lat, lon: captora.lon } : lugarDe(reg);
        if (rev.final && reg.incidente_id && !cerrado) {
          const plan = planFinal(
            rev.final,
            exp?.propuestas ?? [],
            exp?.decisiones ?? [],
            reg.final.punto
              ? { punto: [reg.final.punto.lon, reg.final.punto.lat], posiciones: new Map(unidades.map((u) => [u.id, [u.lon, u.lat] as Coordenada])) }
              : undefined,
          );
          reg.final.en_escena = plan.en_escena.map((u) => u.unidad);
          try {
            const h = await hallazgoFinal({ crimen_id: id, incidente_id: reg.incidente_id, final: rev.final, evidencia: reg.senales, t, en_escena: reg.final.en_escena });
            await (await incidente(this.env, reg.incidente_id)).agregarHallazgo(h);
          } catch (e) {
            console.error(`MundoAgent: no se pudo anotar el final de ${id}`, e);
          }
          await this.cerrarMisiones(id, reg.incidente_id, rev.final.resultado, plan, reg.senales, t);
        }
      } else {
        siguen.push(id);
        // Si el plan nuevo venció la propuesta de la más cercana, se vuelve a proponer.
        if (exp && !exp.propuestas.some((p) => p.motivo.startsWith(MARCA_CERCANA) && (p.estado === "pendiente" || p.estado === "confirmada" || p.estado === "cambiada"))) {
          await this.revisarCercana(reg);
        }
        if (exp) await this.revisarReobjetivo(reg, exp, unidades, t);
        if (exp) await this.revisarContacto(reg, exp, unidades, rev, ahora, t);
        if (exp) await this.revisarApoyo(reg, exp, unidades, rev, ahora, t);
        if (exp) await this.revisarCortesPasados(reg, exp, unidades, rev, ahora, t);
      }
      await this.escribir(reg);
    }

    await this.ctx.storage.put(CLAVE_ACTIVOS, siguen);
    await this.agendar();
  }

  /**
   * Tras el final (#42): la interceptora queda en la escena; las demás vuelven solas a su ronda
   * y cada regreso queda en la bitácora («<unidad> volvió a su ronda»). Sin aprobación: es solo
   * volver a la ronda, nunca ir a un punto nuevo.
   */
  private async cerrarMisiones(
    crimenId: string,
    incidenteId: string,
    resultado: FinalCriminal["resultado"],
    plan: ReturnType<typeof planFinal>,
    evidencia: string[],
    t: string,
  ): Promise<void> {
    for (const u of plan.en_escena) {
      try {
        await (await central(this.env, u.central)).quedarseEnEscena(u.unidad);
      } catch (e) {
        console.error(`MundoAgent: no se pudo dejar ${u.unidad} en la escena`, e);
      }
    }
    // Tras un rato en la escena, también vuelven solas (CONFIG.criminal.escena_s).
    const escena = CONFIG.criminal.escena_s;
    if (plan.en_escena.length && escena !== null && escena >= 0) {
      await this.schedule(escena, "liberarEscena", { crimen_id: crimenId, incidente_id: incidenteId, unidades: plan.en_escena, resultado, evidencia });
    }
    for (const u of plan.vuelven) {
      try {
        const volvio = await (await central(this.env, u.central)).volverARonda(u.unidad, incidenteId, plan.incluye_escena);
        if (!volvio) continue;
        const h = await hallazgoVuelta({ crimen_id: crimenId, incidente_id: incidenteId, unidad: u.unidad, central: u.central, resultado, evidencia, t });
        await (await incidente(this.env, incidenteId)).agregarHallazgo(h);
      } catch (e) {
        console.error(`MundoAgent: no se pudo devolver ${u.unidad} a su ronda`, e);
      }
    }
  }

  /**
   * Las unidades que quedaron en la escena vuelven solas a su ronda tras CONFIG.criminal.escena_s,
   * con aviso en la bitácora. Si el operador ya las liberó, no pasa nada.
   */
  async liberarEscena(p: {
    crimen_id: string;
    incidente_id: string;
    unidades: { unidad: string; central: CentralId }[];
    resultado: FinalCriminal["resultado"];
    evidencia: string[];
  }): Promise<void> {
    const t = new Date().toISOString();
    for (const u of p.unidades) {
      try {
        const volvio = await (await central(this.env, u.central)).volverARonda(u.unidad, p.incidente_id, true);
        if (!volvio) continue;
        const h = await hallazgoVuelta({ crimen_id: p.crimen_id, incidente_id: p.incidente_id, unidad: u.unidad, central: u.central, resultado: p.resultado, evidencia: p.evidencia, t });
        await (await incidente(this.env, p.incidente_id)).agregarHallazgo(h);
      } catch (e) {
        console.error(`MundoAgent: no se pudo devolver ${u.unidad} de la escena`, e);
      }
    }
  }

  // ─── Vistas ──────────────────────────────────────────────────────────────

  /** Lo público: móviles e incidentes abiertos. Sin la verdad. */
  async estado(): Promise<EstadoMundo> {
    const [indice, { finales }] = await Promise.all([this.indice(), this.publicoDeCrimenes()]);
    return estadoPublico(await this.unidades(indice), indice, new Date().toISOString(), finales);
  }

  /**
   * El tablero de la ciudad (GET /api/tablero): lo mismo que estado() más la ruta más probable,
   * las propuestas pendientes y las llamadas de cada incidente. Nunca lee la huida sorteada.
   */
  async tablero(): Promise<Tablero> {
    const indice = await this.indice();
    // Sin incidentes abiertos no hay propuestas que leer: no se pregunta ninguna bandeja.
    const centrales = new Set<string>(indice.length ? CENTRALES_MUNDO : []);
    for (const i of indice) for (const c of i.centrales) if (CENTRAL_CON_BANDEJA.test(c)) centrales.add(c);
    const [unidades, bandejas, { finales, registros }] = await Promise.all([
      this.unidades(indice),
      Promise.all(
        [...centrales].map(async (id) => {
          try {
            return (await (await central(this.env, id)).bandeja()) as Propuesta[];
          } catch (e) {
            console.error(`MundoAgent: no se pudo leer la bandeja de ${id}`, e);
            return [];
          }
        }),
      ),
      this.publicoDeCrimenes(),
    ]);
    return armarTablero(unidades, indice, registros, finales, bandejas.flat(), new Date().toISOString());
  }

  /** Final del caso para el panel: hora, unidad captora y punto. Null si sigue o no es del mundo. */
  async finalDe(incidenteId: string): Promise<FinalCaso | null> {
    const lista = await this.ctx.storage.list<RegistroCrimen>({ prefix: "crimen:" });
    for (const r of lista.values()) {
      if (r.incidente_id !== incidenteId || !r.final) continue;
      const f = r.final;
      // Sin punto conocido, NaN: en JSON sale null y el panel no dibuja el rombo.
      const punto = f.punto ?? lugarDe(r) ?? { lat: Number.NaN, lon: Number.NaN };
      return {
        resultado: f.resultado,
        hora: f.t,
        texto: f.texto,
        ...(f.resultado === "atrapado" && f.probabilidad != null ? { probabilidad: f.probabilidad } : {}),
        ...(f.como ? { como: f.como } : {}),
        unidad: f.resultado === "atrapado" ? f.unidad : null,
        central: f.resultado === "atrapado" ? (f.central as CentralId) : null,
        lat: punto.lat,
        lon: punto.lon,
      };
    }
    return null;
  }

  /** Intentos de detención fallidos de un incidente (para el mapa). Vacío si no hay. */
  async intentosDe(incidenteId: string): Promise<IntentoDetencion[]> {
    const lista = await this.ctx.storage.list<RegistroCrimen>({ prefix: "crimen:" });
    for (const r of lista.values()) if (r.incidente_id === incidenteId) return r.intentos ?? [];
    return [];
  }

  /** Final público de un incidente (atrapado o escapado), o null si sigue o no es del mundo. */
  async resultadoDe(incidenteId: string): Promise<FinalPublico["resultado"] | null> {
    const { finales } = await this.publicoDeCrimenes();
    return finales[incidenteId]?.resultado ?? null;
  }

  // ─── Ayudas ──────────────────────────────────────────────────────────────

  /** Índice de incidentes abiertos del orquestador. Vacío si no responde. */
  private async indice(): Promise<ResumenIncidente[]> {
    try {
      return (await (await orquestador(this.env)).indiceIncidentes()) as ResumenIncidente[];
    } catch (e) {
      console.error("MundoAgent: no se pudo leer el índice de incidentes", e);
      return [];
    }
  }

  /** Lo único que sale de los crímenes guardados: el final público y el par llamada → incidente. */
  private async publicoDeCrimenes(): Promise<{ finales: Record<string, FinalPublico>; registros: RegistroLlamada[] }> {
    const finales: Record<string, FinalPublico> = {};
    const registros: RegistroLlamada[] = [];
    const lista = await this.ctx.storage.list<RegistroCrimen>({ prefix: "crimen:" });
    for (const r of lista.values()) {
      if (!r.incidente_id) continue;
      registros.push({ incidente_id: r.incidente_id, crimen_id: r.crimen.id });
      if (r.final) finales[r.incidente_id] = { resultado: r.final.resultado, en_escena: r.final.en_escena ?? [] };
    }
    return { finales, registros };
  }

  /** Una central avisa cómo quedó: se usa para dibujarla sin preguntarle mientras esté tranquila. */
  async anotarCentral(id: string, resumen: ResumenCentral): Promise<void> {
    await this.ctx.storage.put(`${PREFIJO_CENTRAL}${id}`, resumen);
  }

  /**
   * Resumen de cada central con móviles. La primera vez (o si falta una) se le pregunta; después
   * llegan solos con anotarCentral.
   */
  private async resumenes(): Promise<Map<string, ResumenCentral | null>> {
    const guardados = await this.ctx.storage.list<ResumenCentral>({ prefix: PREFIJO_CENTRAL });
    const salida = new Map<string, ResumenCentral | null>();
    await Promise.all(
      CENTRALES_MUNDO.map(async (id) => {
        let r = guardados.get(`${PREFIJO_CENTRAL}${id}`) ?? null;
        if (!r) {
          try {
            r = (await (await central(this.env, id)).resumenMundo()) as ResumenCentral;
            await this.anotarCentral(id, r);
          } catch (e) {
            console.error(`MundoAgent: no se pudo leer el resumen de ${id}`, e);
          }
        }
        salida.set(id, r);
      }),
    );
    return salida;
  }

  /**
   * Unidades de todas las centrales con móviles (posición a la hora actual). Solo se pregunta a las
   * que tienen algo en curso (una misión, unidades reportadas o un incidente abierto); las
   * tranquilas se calculan aquí con la misma flota y sus mismos eventos: menos peticiones.
   */
  private async unidades(indice?: ResumenIncidente[]): Promise<Unidad[]> {
    const abiertos = indice ?? (await this.indice());
    const enIncidente = new Set<string>(abiertos.flatMap((i) => i.centrales));
    const resumenes = await this.resumenes();
    const ahora = Date.now();
    let grafo: Awaited<ReturnType<typeof cargarGrafo>> | null = null;
    const listas = await Promise.all(
      CENTRALES_MUNDO.map(async (id) => {
        try {
          const r = resumenes.get(id);
          if (!r || r.activa || enIncidente.has(id)) return (await (await central(this.env, id)).unidades()) as Unidad[];
          grafo ??= await cargarGrafo();
          return armarMoviles(grafo, id as CentralId, undefined, this.env.MODO === "replay")
            .map((m) => unidadDeMovil({ ...m, ...(r.eventos[m.unidad_id] ?? {}) }, ahora))
            .filter((u): u is Unidad => u !== null);
        } catch (e) {
          console.error(`MundoAgent: no se pudo leer las unidades de ${id}`, e);
          return [];
        }
      }),
    );
    return listas.flat();
  }

  /** Otro crimen con su auto que ya está en ese incidente (para no armar un segundo auto). */
  private async crimenDelIncidente(incidenteId: string, excepto: string): Promise<string | null> {
    const lista = await this.ctx.storage.list<RegistroCrimen>({ prefix: "crimen:" });
    for (const r of lista.values()) {
      if (r.crimen.id !== excepto && r.incidente_id === incidenteId && !r.testigo_de) return r.crimen.id;
    }
    return null;
  }

  private async expediente(id: string): Promise<Expediente | null> {
    try {
      return (await (await incidente(this.env, id)).expediente()) as Expediente;
    } catch {
      return null;
    }
  }
}
