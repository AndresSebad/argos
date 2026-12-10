// Router HTTP mínimo de hack-agents. Dueño: base e integrador.
//
// hack-agents no tiene URL pública (workers_dev: false). Lo alcanzan:
// - hack-web, que reenvía /agents/* (WebSocket de useAgent) por service binding;
// - hack-mcp, que llama a /api/* por service binding para sus tools.
//
// Rutas:
//   GET  /health                                   estado del Worker y modo
//   *    /agents/<clase>/<nombre>                  routeAgentRequest (WebSocket y RPC @callable)
//   GET  /api/ciudad                               EstadoCiudad (sala de situación)
//   GET  /api/ciudad/eventos?desde=N               eventos de ciudad (serie, conflicto, vigía) con seq > N
//   GET  /api/incidentes                           índice de incidentes abiertos
//   GET  /api/incidentes/:id?central=X&t=ISO       VistaIncidente para esa audiencia; con t, rebobinada
//   GET  /api/incidentes/:id/caso?central=X&t=ISO  VistaCaso: recorte para dibujar el caso (~15 KB), con
//                                                  puntos calientes (hechos de D1) y el plan del turno
//   GET  /api/incidentes/:id/alternativas?central=X&propuesta=P   AlternativasPropuesta: otra unidad
//                                                  u otro punto con el margen recalculado (solo lectura)
//   GET  /api/incidentes/:id/eventos?desde=N&central=X   eventos con seq > N visibles para X
//   POST /api/incidentes/:id/cerrar                { central, operador, motivo, corroborado, confirmado_por_operador: true } → Incidente
//   GET  /api/centrales/:id/bandeja                propuestas pendientes de esa central
//   GET  /api/centrales/:id/unidades               unidades de esa central con su GPS
//   GET  /api/centrales/:id/llamada                llamada en curso o la última (copiloto)
//   POST /api/centrales/:id/propuestas/:pid/decision   DatosDecision → Decision
//   POST /api/centrales/:id/moviles/:uid/despacho  { lat, lon, operador, incidente_id? } → Unidad (mundo vivo)
//   POST /api/centrales/:id/moviles/:uid/liberar   { operador } → Unidad: vuelve a su ronda
//   GET  /api/replay                               EstadoReplay (último evento y el siguiente)
//   POST /api/replay/iniciar                       { escenario } → EstadoReplay
//   POST /api/replay/avanzar                       { hasta? "HH:MM:SS" } → AvanceReplay (D22: sin reloj)
//   POST /api/llamada/token                        { central } → TokenRealtime de ElevenLabs
//   POST /voz/crimen                               CrimenLlamada de hack-mcp (D29) → ResultadoCrimen
//   GET  /api/mundo/estado                         móviles e incidentes abiertos (sin la verdad)
//   GET  /api/tablero                              Tablero: móviles, incidentes abiertos con ruta principal,
//                                                  propuestas pendientes y llamadas (sin la verdad)
//   GET  /api/mundo/dios                           la verdad del criminal; solo con X-Modo-Dios = MODO_DIOS_CLAVE

import { routeAgentRequest } from "agents";
import { z } from "zod";
import { tokenRealtime } from "./clientes/elevenlabs";
import type { IntentoDetencion } from "./criminal/detencion";
import type { EventoCualquiera, Expediente, FinalCaso, LineaPensamiento, Unidad, VistaIncidente } from "./contrato";
import { CENTRAL_GENERAL } from "./ids";
import type { Env } from "./env";
import { contextoDelCaso } from "./historial/contexto";
import { alternativasPropuesta, propuestaParaCambiar } from "./incidente/alternativas";
import { vistaCaso } from "./incidente/caso";
import { eventoPara, eventoVisible, vistaPara } from "./incidente/vistas";
import { central, incidente, mundo, orquestador, replay } from "./stubs";
import { clienteRutas, parametrosMotor } from "./tactico";
import { validarCrimen } from "./voz/http";

const iniciarReplaySchema = z.object({
  escenario: z.string().min(1),
});

/** D22: hasta qué hora avanzar ("HH:MM:SS" del escenario). Sin hora: el siguiente evento. */
const avanzarReplaySchema = z.object({
  hasta: z.string().trim().min(1).max(40).optional(),
});

const tokenLlamadaSchema = z.object({ central: z.string().min(1) });

/** DatosCierre (src/incidente/reglas.ts). Cerrar lo decide una persona: exige la confirmación. */
const cierreSchema = z.object({
  central: z.string().min(1),
  operador: z.string().trim().min(1),
  motivo: z.string().trim().min(1).max(500),
  corroborado: z.boolean(),
  confirmado_por_operador: z.literal(true, {
    error: "Cerrar un caso lo decide una persona: falta confirmado_por_operador: true",
  }),
  /** Solo en replay: hora simulada del cierre. */
  t: z.string().datetime({ offset: true }).optional(),
});

/**
 * DatosDecision (src/contrato.ts). "cambiada" exige `alternativa` (otra unidad u otro punto de
 * GET .../alternativas: se ejecuta esa versión) o el texto en `cambio`. "rechazada" exige el
 * motivo en `cambio`; "frenada" lo acepta (hack-mcp frena sin motivo). Frenar y rechazar son el
 * mismo rechazo explícito (ver ResultadoOperador).
 */
const decisionSchema = z
  .object({
    resultado: z.enum(["confirmada", "cambiada", "frenada", "rechazada"]),
    operador: z.string().trim().min(1),
    cambio: z.string().nullable().optional(),
    alternativa: z.object({ unidad: z.string().regex(/^[\w-]+$/), punto: z.string().regex(/^[\w-]+$/) }).optional(),
    /** Solo en replay: hora simulada de la decisión. */
    t: z.string().datetime({ offset: true }).optional(),
  })
  .refine((d) => d.resultado !== "cambiada" || d.alternativa !== undefined || (d.cambio ?? "").trim().length > 0, {
    message: "Si cambias la propuesta, elige otra unidad u otro punto, o di qué cambió y por qué",
    path: ["cambio"],
  })
  .refine((d) => d.resultado !== "rechazada" || (d.cambio ?? "").trim().length > 0, {
    message: "Si rechazas la propuesta, di por qué",
    path: ["cambio"],
  });

/**
 * Orden explícita del operador sobre un móvil en ronda (#37). `operador` es obligatorio: el
 * agente propone, la persona decide.
 */
const despachoSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  operador: z.string().trim().min(1),
  incidente_id: z.string().min(1).nullable().optional(),
  /** true: al llegar, el incidente queda resuelto y la unidad sigue su ronda. */
  resuelve: z.boolean().optional(),
  /** La llamada que se resuelve al llegar (si el incidente es del orquestador). */
  llamada_id: z.string().min(1).nullable().optional(),
});
const liberarSchema = z.object({ operador: z.string().trim().min(1) });

/** IDs de central válidos: así no se crean Durable Objects con cualquier nombre. */
const CENTRAL_VALIDA = /^(general|carabineros|pdi|samu|municipal-\d{5})$/;

/** Error de la petición: se responde con su estado y el texto en `error`. */
class ErrorHttp extends Error {
  constructor(
    readonly estado: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

export async function manejarFetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const ruta = url.pathname.replace(/\/+$/, "") || "/";
  const get = request.method === "GET";
  const post = request.method === "POST";

  try {
    if (ruta === "/health") return json({ ok: true, servicio: "hack-agents", modo: env.MODO });

    if (ruta.startsWith("/agents/")) {
      return (await routeAgentRequest(request, env)) ?? json({ error: "Agente no encontrado" }, 404);
    }

    // ─── Ciudad ─────────────────────────────────────────────────────────────
    if (get && ruta === "/api/ciudad") return json(await (await orquestador(env)).estadoCiudad());
    if (get && ruta === "/api/ciudad/eventos") {
      return json(await (await orquestador(env)).eventosCiudad(entero(url, "desde")));
    }

    // ─── Incidentes ─────────────────────────────────────────────────────────
    if (get && ruta === "/api/incidentes") return json(await (await orquestador(env)).indiceIncidentes());

    const eventos = ruta.match(/^\/api\/incidentes\/([\w-]+)\/eventos$/);
    if (get && eventos) {
      const audiencia = audienciaDe(url);
      // El tipo RPC de un arreglo de uniones queda en `never`: se vuelve al tipo del contrato.
      const lista = (await (await incidente(env, eventos[1])).eventosDesde(entero(url, "desde"))) as EventoCualquiera[];
      return json(lista.filter((e) => eventoVisible(e, audiencia)).map((e) => eventoPara(e, audiencia)));
    }

    // Antes de la vista: /caso no calza con la regex de la vista, que exige el fin tras el id.
    const caso = ruta.match(/^\/api\/incidentes\/([\w-]+)\/caso$/);
    if (get && caso) {
      const audiencia = audienciaDe(url);
      const t = url.searchParams.get("t");
      if (t && Number.isNaN(Date.parse(t))) throw new ErrorHttp(400, `t no es una hora válida: ${t}`);
      const stub = await incidente(env, caso[1]);
      const v = t ? vistaPara((await stub.estadoEn(t)) as Expediente, audiencia) : ((await stub.vistaPara(audiencia)) as VistaIncidente);
      if (!v.incidente) throw new ErrorHttp(404, `No hay un incidente ${caso[1]}${t ? ` a las ${t}` : ""}`);
      const [vivas, final, intentos, contexto, pensamiento] = await Promise.all([
        t ? null : unidadesVivas(env, v),
        finalDe(env, caso[1]),
        intentosDe(env, caso[1]),
        contextoDelCaso(env.DB, v),
        // Sin la bitácora (un error del DO) el caso se dibuja igual, sin esas líneas.
        (stub.pensamientoPara(audiencia, t) as Promise<LineaPensamiento[]>).catch((): LineaPensamiento[] => []),
      ]);
      return json({ ...vistaCaso(v, vivas, final?.resultado ?? null, new Date().toISOString(), { ...contexto, pensamiento }), final, intentos });
    }

    const alternativas = ruta.match(/^\/api\/incidentes\/([\w-]+)\/alternativas$/);
    if (get && alternativas) {
      const audiencia = audienciaDe(url);
      const propuestaId = url.searchParams.get("propuesta") ?? "";
      if (!/^[\w-]+$/.test(propuestaId)) throw new ErrorHttp(400, "Falta la propuesta (?propuesta=<id>).");
      const v = (await (await incidente(env, alternativas[1])).vistaPara(audiencia)) as VistaIncidente;
      if (!v.incidente) throw new ErrorHttp(404, `No hay un incidente ${alternativas[1]}`);
      const r = propuestaParaCambiar(v, audiencia, propuestaId);
      if (!r.ok) throw new ErrorHttp(r.estado, r.error);
      let unidadesCentral: Unidad[];
      try {
        unidadesCentral = (await (await central(env, audiencia)).unidades()) as Unidad[];
      } catch (e) {
        console.error(`alternativas: no se pudo leer las unidades de ${audiencia}`, e);
        unidadesCentral = v.unidades.filter((u) => u.central === audiencia);
      }
      return json(await alternativasPropuesta(v, r.propuesta, unidadesCentral, clienteRutas(env), parametrosMotor(), new Date().toISOString()));
    }

    const cierre = ruta.match(/^\/api\/incidentes\/([\w-]+)\/cerrar$/);
    if (post && cierre) {
      const datos = cierreSchema.safeParse(await leerJson(request));
      if (!datos.success) return json({ error: "Cuerpo no válido", detalle: datos.error.issues }, 400);
      const { confirmado_por_operador: _c, central: c, ...resto } = datos.data;
      try {
        return json(await (await incidente(env, cierre[1])).cerrar({ ...resto, central: centralValida(c) }));
      } catch (error) {
        if (error instanceof ErrorHttp) throw error;
        // Lo que rechaza validarCierre (no sumada, vista general, no abierto) es un 409 con su texto.
        throw new ErrorHttp(409, textoError(error));
      }
    }

    const vista = ruta.match(/^\/api\/incidentes\/([\w-]+)$/);
    if (get && vista) {
      const audiencia = audienciaDe(url);
      const t = url.searchParams.get("t");
      const stub = await incidente(env, vista[1]);
      if (!t) return json(await stub.vistaPara(audiencia));
      if (Number.isNaN(Date.parse(t))) throw new ErrorHttp(400, `t no es una hora válida: ${t}`);
      return json(vistaPara((await stub.estadoEn(t)) as Expediente, audiencia));
    }

    // ─── Centrales ──────────────────────────────────────────────────────────
    const bandeja = ruta.match(/^\/api\/centrales\/([\w-]+)\/bandeja$/);
    if (get && bandeja) return json(await (await central(env, centralValida(bandeja[1]))).bandeja());

    const unidades = ruta.match(/^\/api\/centrales\/([\w-]+)\/unidades$/);
    if (get && unidades) return json(await (await central(env, centralValida(unidades[1]))).unidades());

    const llegadas = ruta.match(/^\/api\/centrales\/([\w-]+)\/llegadas$/);
    if (get && llegadas) return json(await (await central(env, centralValida(llegadas[1]))).llegadas());

    const llamada = ruta.match(/^\/api\/centrales\/([\w-]+)\/llamada$/);
    if (get && llamada) return json(await (await central(env, centralValida(llamada[1]))).llamada());

    const decision = ruta.match(/^\/api\/centrales\/([\w-]+)\/propuestas\/([\w-]+)\/decision$/);
    if (post && decision) {
      const id = centralValida(decision[1]);
      const datos = decisionSchema.safeParse(await leerJson(request));
      if (!datos.success) return json({ error: "Cuerpo no válido", detalle: datos.error.issues }, 400);
      try {
        return json(await (await central(env, id)).decidirPropuesta(decision[2], datos.data));
      } catch (error) {
        throw errorDecision(error);
      }
    }

    const movil = ruta.match(/^\/api\/centrales\/([\w-]+)\/moviles\/([\w-]+)\/(despacho|liberar)$/);
    if (post && movil) {
      const stub = await central(env, centralValida(movil[1]));
      const cuerpo = await leerJson(request);
      let unidad;
      if (movil[3] === "despacho") {
        const datos = despachoSchema.safeParse(cuerpo);
        if (!datos.success) return json({ error: "Cuerpo no válido", detalle: datos.error.issues }, 400);
        const { lat, lon, incidente_id, resuelve, llamada_id } = datos.data;
        unidad = await stub.despacharMovil(movil[2], { lat, lon }, incidente_id ?? null, null, false, resuelve === true, llamada_id ?? null);
      } else {
        const datos = liberarSchema.safeParse(cuerpo);
        if (!datos.success) return json({ error: "Cuerpo no válido", detalle: datos.error.issues }, 400);
        unidad = await stub.liberarMovil(movil[2]);
      }
      if (!unidad) throw new ErrorHttp(404, `${movil[2]} no es un móvil en ronda de ${movil[1]}`);
      return json(unidad);
    }

    // ─── Replay ─────────────────────────────────────────────────────────────
    if (get && ruta === "/api/replay") return json(await (await replay(env)).estado());
    if (post && ruta === "/api/replay/iniciar") {
      const datos = iniciarReplaySchema.safeParse(await leerJson(request));
      if (!datos.success) return json({ error: "Cuerpo no válido", detalle: datos.error.issues }, 400);
      try {
        return json(await (await replay(env)).iniciar(datos.data.escenario));
      } catch (error) {
        const mensaje = textoError(error);
        if (/No existe el escenario|ID de escenario no válido/.test(mensaje)) throw new ErrorHttp(400, mensaje);
        if (/El replay no corre con MODO/.test(mensaje)) throw new ErrorHttp(409, mensaje);
        throw error;
      }
    }
    if (post && ruta === "/api/replay/avanzar") {
      const datos = avanzarReplaySchema.safeParse((await leerJson(request)) ?? {});
      if (!datos.success) return json({ error: "Cuerpo no válido", detalle: datos.error.issues }, 400);
      try {
        return json(await (await replay(env)).avanzar(datos.data.hasta));
      } catch (error) {
        const mensaje = textoError(error);
        if (/Hora no válida/.test(mensaje)) throw new ErrorHttp(400, mensaje);
        if (/No hay replay iniciado/.test(mensaje)) throw new ErrorHttp(409, mensaje);
        throw error;
      }
    }

    // ─── Llamada ────────────────────────────────────────────────────────────
    if (post && ruta === "/api/llamada/token") {
      const datos = tokenLlamadaSchema.safeParse(await leerJson(request));
      if (!datos.success) return json({ error: "Cuerpo no válido", detalle: datos.error.issues }, 400);
      return json({ central: datos.data.central, ...(await tokenRealtime(env)) });
    }

    // ─── Voz y mundo vivo (D29, D28) ────────────────────────────────────────
    if (post && ruta === "/voz/crimen") {
      const entrada = validarCrimen(await leerJson(request));
      if (!entrada.ok) return json(entrada.cuerpo, entrada.estado);
      return json(await (await mundo(env)).recibirCrimen(entrada.crimen));
    }
    if (get && ruta === "/api/mundo/estado") return json(await (await mundo(env)).estado());
    if (get && ruta === "/api/tablero") return json(await (await mundo(env)).tablero());
    if (get && ruta === "/api/mundo/dios") {
      const clave = env.MODO_DIOS_CLAVE;
      if (!clave) return json({ error: "Ruta no encontrada" }, 404);
      if (request.headers.get("x-modo-dios") !== clave) return json({ error: "No autorizado." }, 401);
      return json(await (await mundo(env)).dios());
    }

    return json({ error: "Ruta no encontrada" }, 404);
  } catch (error) {
    if (error instanceof ErrorHttp) return json({ error: error.message }, error.estado);
    const mensaje = textoError(error);
    // Los stubs del scaffold lanzan "pendiente: ...". Se responde 501 para distinguirlos.
    const estado = mensaje.startsWith("pendiente") ? 501 : 500;
    console.error(`${request.method} ${ruta}`, error);
    return json({ error: mensaje }, estado);
  }
}

/** Entero >= 0 del query (por defecto 0). */
function entero(url: URL, nombre: string): number {
  const valor = Number(url.searchParams.get(nombre) ?? "0");
  if (!Number.isInteger(valor) || valor < 0) throw new ErrorHttp(400, `${nombre} debe ser un entero >= 0`);
  return valor;
}

/** Audiencia del query `central` (por defecto "general"). */
function audienciaDe(url: URL): string {
  const audiencia = url.searchParams.get("central") || CENTRAL_GENERAL;
  return centralValida(audiencia);
}

function centralValida(id: string): string {
  if (!CENTRAL_VALIDA.test(id)) {
    throw new ErrorHttp(400, `Central no válida: ${id}. Usa general, carabineros, pdi, samu o municipal-<código de comuna>`);
  }
  return id;
}

/**
 * Unidades de ahora de las centrales del caso (las sumadas y las dueñas de las propuestas). Null
 * si ninguna respondió: la vista usa entonces las del expediente.
 */
async function unidadesVivas(env: Env, v: VistaIncidente): Promise<Unidad[] | null> {
  const ids = new Set([...(v.incidente?.centrales ?? []).map((c) => c.central), ...v.propuestas.map((p) => p.central)]);
  const listas = await Promise.all(
    [...ids]
      .filter((id) => CENTRAL_VALIDA.test(id) && id !== CENTRAL_GENERAL && id !== "samu")
      .map(async (id) => {
        try {
          return (await (await central(env, id)).unidades()) as Unidad[];
        } catch (e) {
          console.error(`caso: no se pudo leer las unidades de ${id}`, e);
          return null;
        }
      }),
  );
  const ok = listas.filter((l): l is Unidad[] => l !== null);
  return ok.length ? ok.flat() : null;
}

/** Final de la persecución según MundoAgent (hora, unidad captora, punto). Null si sigue, no es del mundo o no responde. */
async function finalDe(env: Env, incidenteId: string): Promise<FinalCaso | null> {
  try {
    return ((await (await mundo(env)).finalDe(incidenteId)) as FinalCaso | null) ?? null;
  } catch (e) {
    console.error(`caso: no se pudo leer el final de ${incidenteId}`, e);
    return null;
  }
}

/** Intentos de detención fallidos según MundoAgent (para el mapa). Vacío si no hay o no responde. */
async function intentosDe(env: Env, incidenteId: string): Promise<IntentoDetencion[]> {
  try {
    return ((await (await mundo(env)).intentosDe(incidenteId)) as IntentoDetencion[]) ?? [];
  } catch (e) {
    console.error(`caso: no se pudo leer los intentos de ${incidenteId}`, e);
    return [];
  }
}

/** Traduce los errores de CentralAgent.decidirPropuesta a un estado HTTP. */
function errorDecision(error: unknown): ErrorHttp {
  const mensaje = textoError(error);
  if (/no está en la bandeja/.test(mensaje)) return new ErrorHttp(404, mensaje);
  if (/ya está|ya se está decidiendo|no está pendiente/.test(mensaje)) return new ErrorHttp(409, mensaje);
  // Central que no es la dueña o vista general: el MCP muestra el texto de 400 y 409.
  return new ErrorHttp(409, mensaje);
}

function textoError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function json(datos: unknown, estado = 200): Response {
  return Response.json(datos, { status: estado });
}

async function leerJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
