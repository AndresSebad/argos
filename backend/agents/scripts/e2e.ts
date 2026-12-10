// Prueba de punta a punta contra argos-agents corriendo en local (MODO=replay, sin red externa).
//
//   bun run dev                 # en otra terminal: wrangler dev --local en :8790
//   bun run e2e                 # corre el escenario "las-condes-vitacura" y deja un reporte
//
// Variables: AGENTS_URL (por defecto http://localhost:8790), E2E_REPORTE (por defecto
// .wrangler/e2e/reporte.md).
//
// D22: el replay no tiene reloj ni velocidad. La prueba avanza el escenario evento a evento con
// POST /api/replay/avanzar (y una vez con `hasta`), como lo haría el chat.
//
// Qué revisa, paso por paso y con evidencia de las rutas HTTP:
//  1. La llamada entra al copiloto y emite una Señal { puerta: "llamada" } con lugar ubicado.
//  2. El orquestador abre un incidente con esa Señal.
//  3. Se lanza el playbook de portonazo (robo_vehiculo) con especialistas y el Contradictor.
//  4. Hay plan táctico con rutas, zona e intercepciones.
//  5. Se suma Carabineros por el arma (con aviso) y la central de Vitacura, "no confirmado".
//  6. Las propuestas de despacho quedan pendientes: no se ejecutan solas.
//  7. Una central que no es dueña no puede decidir. La dueña aprueba y el workflow avanza.
//  8. El replay sigue: el auto cruza a Vitacura (limite.cruzado) y se vuelve a planificar.
//  9. La bitácora rebobina a una hora t.
// Para el paso 7 deja de avanzar tras la llamada, decide por HTTP como lo haría una central y
// sigue avanzando.
// El avance del workflow se lee de la API local de wrangler (/cdn-cgi/local/explorer).

import { CONFIG } from "../src/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const BASE = (process.env.AGENTS_URL ?? "http://localhost:8790").replace(/\/+$/, "");
const ESCENARIO = "las-condes-vitacura";
const INICIO = "2026-12-05T21:04:00-03:00";
const REPORTE = resolve(process.env.E2E_REPORTE ?? ".wrangler/e2e/reporte.md");
const EXPLORADOR = `${BASE}/cdn-cgi/local/explorer/api`;

// ─── Tipos mínimos de lo que se lee ───────────────────────────────────────────

interface Evento {
  seq: number;
  t: string;
  tipo: string;
  actor: { tipo: string; rol: string };
  payload: Record<string, any>;
}
interface Propuesta {
  id: string;
  central: string;
  unidad: string | null;
  rol: string;
  accion: string;
  estado: string;
  incidente_id: string;
}
interface Unidad {
  id: string;
  estado: string;
}
interface Resultado {
  paso: string;
  ok: boolean;
  evidencia: string[];
}

// ─── Utilidades ───────────────────────────────────────────────────────────────

const resultados: Resultado[] = [];

function registrar(paso: string, ok: boolean, evidencia: string[]): void {
  resultados.push({ paso, ok, evidencia });
  console.log(`${ok ? "OK   " : "FALLA"} ${paso}`);
  for (const e of evidencia) console.log(`      ${e}`);
}

async function pedir<T>(metodo: "GET" | "POST", ruta: string, cuerpo?: unknown): Promise<{ estado: number; datos: T }> {
  const res = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: cuerpo === undefined ? undefined : { "content-type": "application/json" },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await res.text();
  let datos: unknown = texto;
  try {
    datos = JSON.parse(texto);
  } catch {
    // Texto plano.
  }
  return { estado: res.status, datos: datos as T };
}

async function get<T>(ruta: string): Promise<T> {
  const r = await pedir<T>("GET", ruta);
  if (r.estado !== 200) throw new Error(`GET ${ruta} → ${r.estado}: ${JSON.stringify(r.datos).slice(0, 200)}`);
  return r.datos;
}

const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Repite `prueba` hasta que devuelva algo (no null) o se acabe el plazo. */
async function esperar<T>(que: string, prueba: () => Promise<T | null | undefined | false>, plazoMs = 30_000, cadaMs = 250): Promise<T> {
  const fin = Date.now() + plazoMs;
  let ultimoError: unknown = null;
  while (Date.now() < fin) {
    try {
      const r = await prueba();
      if (r) return r;
    } catch (e) {
      ultimoError = e;
    }
    await dormir(cadaMs);
  }
  throw new Error(`Se acabó el plazo esperando: ${que}${ultimoError ? ` (${String(ultimoError)})` : ""}`);
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-CL", { timeZone: "America/Santiago", hour12: false });
const masSegundos = (iso: string, s: number) => new Date(Date.parse(iso) + s * 1000).toISOString();

async function bitacora(inc: string): Promise<Evento[]> {
  return get<Evento[]>(`/api/incidentes/${inc}/eventos?desde=0`);
}

interface EventoReplay {
  paso: number;
  hora: string;
  t: string;
  tipo: string;
  texto: string;
}
interface EstadoReplay {
  estado: string;
  paso: number;
  t: string | null;
  total_pasos: number;
  ultimo: EventoReplay | null;
  siguiente: EventoReplay | null;
}
interface AvanceReplay extends EstadoReplay {
  inyectados: EventoReplay[];
  notas: string[];
}

async function estadoReplay(): Promise<EstadoReplay> {
  return get(`/api/replay`);
}

/** Un avance del replay: el siguiente evento o, con `hasta`, todo hasta esa hora. */
async function avanzar(hasta?: string): Promise<AvanceReplay> {
  const r = await pedir<AvanceReplay>("POST", "/api/replay/avanzar", hasta ? { hasta } : {});
  if (r.estado !== 200) throw new Error(`POST /api/replay/avanzar → ${r.estado}: ${JSON.stringify(r.datos).slice(0, 200)}`);
  return r.datos;
}

/** Avanza evento a evento mientras el siguiente sea a `hastaMs` o antes. Devuelve los avances. */
async function avanzarEventoAEvento(hastaMs: number): Promise<AvanceReplay[]> {
  const avances: AvanceReplay[] = [];
  let estado: EstadoReplay = await estadoReplay();
  while (estado.siguiente && Date.parse(estado.siguiente.t) <= hastaMs) {
    const a = await avanzar();
    avances.push(a);
    estado = a;
  }
  return avances;
}

/** Pasos del workflow del playbook, desde la API local de wrangler. Null si no está disponible. */
async function pasosWorkflow(instancia: string): Promise<{ status: string; pasos: { tipo: string; nombre: string; salida: unknown }[] } | null> {
  const r = await fetch(`${EXPLORADOR}/workflows/argos-agents-playbook/instances/${instancia}`);
  if (!r.ok) return null;
  const j = (await r.json()) as { result?: { status: string; steps?: { type: string; name: string; output?: unknown }[] } };
  if (!j.result) return null;
  return {
    status: j.result.status,
    pasos: (j.result.steps ?? []).map((s) => ({ tipo: s.type, nombre: s.name, salida: s.output })),
  };
}

// ─── Prueba ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const inicio = Date.now();
  const salud = await get<{ ok: boolean; modo: string }>("/health");
  registrar("argos-agents responde en modo replay", salud.ok && salud.modo === "replay", [`GET /health → ${JSON.stringify(salud)}`]);

  // Arranque: el replay borra lo simulado de la corrida anterior.
  const malo = await pedir<{ error: string }>("POST", "/api/replay/iniciar", { escenario: "no-existe" });
  registrar("Un escenario que no existe responde 400", malo.estado === 400, [`→ ${malo.estado} ${malo.datos.error?.slice(0, 80)}`]);
  const arranque = await pedir<EstadoReplay>("POST", "/api/replay/iniciar", { escenario: ESCENARIO });
  registrar(
    "El replay se carga sin reloj, en su hora de inicio y sin inyectar nada",
    arranque.estado === 200 && arranque.datos.estado === "en_curso" && arranque.datos.paso === 0 && arranque.datos.siguiente?.hora === "21:04:00",
    [`POST /api/replay/iniciar → ${arranque.estado} ${JSON.stringify(arranque.datos).slice(0, 300)}`],
  );
  const horaMala = await pedir<{ error: string }>("POST", "/api/replay/avanzar", { hasta: "ayer" });
  registrar("Una hora no válida responde 400 y no avanza", horaMala.estado === 400 && (await estadoReplay()).paso === 0, [
    `→ ${horaMala.estado} ${horaMala.datos.error?.slice(0, 80)}`,
  ]);

  // Evento a evento hasta el fin de la llamada y el primer GPS (segundo 45), antes de la
  // decisión del guion (segundo 75) y del primer post de X (segundo 150).
  const avances = await avanzarEventoAEvento(Date.parse(INICIO) + 45_000);
  const pausado = await estadoReplay();
  registrar(
    "El replay avanza evento a evento hasta el fin de la llamada",
    avances.length >= 6 && avances.every((a) => a.inyectados.length >= 1) && pausado.ultimo?.hora === "21:04:45" && pausado.siguiente?.hora === "21:05:15",
    [
      ...avances.map((a) => `avanzar → ${a.inyectados.map((e) => `${e.hora} ${e.tipo}`).join(", ")}`),
      `paso ${pausado.paso}/${pausado.total_pasos}, último ${pausado.ultimo?.hora}, siguiente ${pausado.siguiente?.hora} (${pausado.siguiente?.tipo})`,
    ],
  );

  // 1. Llamada y Señal del copiloto.
  const llamada = await get<{ id: string; senal_id: string | null; terminada_en: string | null; sugerencia: { datos: Record<string, any>; origen: string } | null }>(
    "/api/centrales/municipal-13114/llamada",
  );
  const indice = await esperar("un incidente simulado en el índice", async () => {
    const lista = await get<{ id: string; origen: string; simulada: boolean }[]>("/api/incidentes");
    return lista.find((i) => i.simulada && i.origen === "llamada") ?? null;
  });
  const inc = indice.id;
  let eventos = await bitacora(inc);
  const recibida = eventos.find((e) => e.tipo === "senal.recibida");
  const senal = recibida?.payload ?? {};
  registrar(
    "1. La llamada entra al copiloto y emite la Señal puerta llamada",
    !!llamada?.senal_id && senal.puerta === "llamada" && senal.id === llamada.senal_id && senal.lat !== null,
    [
      `llamada ${llamada?.id}: terminada ${llamada?.terminada_en ? hora(llamada.terminada_en) : "no"}, origen de la extracción "${llamada?.sugerencia?.origen}"`,
      `datos: lugar "${llamada?.sugerencia?.datos.lugar}", arma ${JSON.stringify(llamada?.sugerencia?.datos.arma)}, vehículo ${llamada?.sugerencia?.datos.vehiculo?.color ?? "?"}`,
      `Señal ${senal.id}: puerta ${senal.puerta}, fuente ${senal.fuente}, comuna ${senal.comuna}, lat/lon ${senal.lat}, ${senal.lon}`,
    ],
  );

  // 2. El orquestador abre el incidente.
  const abierto = eventos.find((e) => e.tipo === "incidente.abierto");
  const motivo = eventos.find((e) => e.tipo === "investigacion.consulta" && e.payload.herramienta === "regla_apertura");
  registrar("2. El orquestador abre un incidente", !!abierto && abierto.actor.rol === "orquestador", [
    `${inc}: tipo ${abierto?.payload.tipo}, prioridad ${abierto?.payload.prioridad}, origen ${abierto?.payload.origen}`,
    `motivo de apertura: ${motivo?.payload.resumen_resultado ?? "?"}`,
  ]);

  // 3. Playbook con especialistas y el Contradictor.
  eventos = await esperar("los especialistas", async () => {
    const ev = await bitacora(inc);
    return ev.filter((e) => e.tipo === "especialista.lanzado").length >= 2 ? ev : null;
  });
  const vista = await get<{ incidente: { tipo: string; playbook_id: string | null } }>(`/api/incidentes/${inc}`);
  const roles = eventos.filter((e) => e.tipo === "especialista.lanzado").map((e) => e.payload.rol as string);
  registrar(
    "3. Se lanza el playbook de portonazo con especialistas y el Contradictor",
    vista.incidente.tipo === "robo_vehiculo" && !!vista.incidente.playbook_id && roles.includes("contradictor"),
    [`playbook ${vista.incidente.playbook_id} (tipo ${vista.incidente.tipo})`, `especialistas: ${roles.join(", ")}`],
  );

  // 4. Plan táctico.
  eventos = await esperar("el plan táctico", async () => {
    const ev = await bitacora(inc);
    return ev.some((e) => e.tipo === "plan_tactico.propuesto") && ev.some((e) => e.tipo === "propuesta.creada") ? ev : null;
  });
  const plan = eventos.find((e) => e.tipo === "plan_tactico.propuesto")!.payload;
  registrar(
    "4. Hay plan táctico con rutas, zona e intercepciones",
    plan.prediccion.rutas.length >= 2 && !!plan.zona && plan.puntos.length >= 1,
    [
      `rutas: ${plan.prediccion.rutas.map((r: any) => `${r.id} (p=${r.probabilidad.toFixed(2)})`).join(", ")}`,
      `zona: isócronas ${plan.zona?.isocronas?.map((z: any) => z.minutos).join("/") ?? "?"} min`,
      `intercepciones: ${plan.puntos.map((p: any) => `${p.ruta} (${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}) → ${p.unidad ?? "sin unidad"}, margen ${p.margen ?? "?"} s`).join("; ")}`,
      `fuente de tiempos: ${plan.fuente_tiempos}`,
    ],
  );

  // 5. Centrales sumadas y aviso por arma.
  const sumadas = eventos.filter((e) => e.tipo === "central.sumada").map((e) => e.payload);
  const carab = sumadas.find((c) => c.central === "carabineros");
  const vita = sumadas.find((c) => c.central === "municipal-13132");
  const avisoArma = eventos.find((e) => e.tipo === "aviso.enviado" && e.payload.destino === "carabineros");
  registrar(
    "5. Se suman Carabineros por el arma y la central de Vitacura (no confirmado)",
    !!carab && carab.no_confirmado && !!vita && vita.no_confirmado && !!avisoArma,
    [
      ...sumadas.map((c) => `central.sumada ${c.central}: no_confirmado=${c.no_confirmado}, "${c.motivo}"`),
      `aviso.enviado a carabineros: "${avisoArma?.payload.texto ?? "?"}" (no_confirmado=${avisoArma?.payload.no_confirmado})`,
    ],
  );

  // 6. Las propuestas esperan.
  await dormir(3000);
  const propuestas = eventos
    .filter((e) => e.tipo === "propuesta.creada" && ["unidad.despachar", "ruta.cortar"].includes(e.payload.accion))
    .map((e) => e.payload as Propuesta);
  const pendientes: Propuesta[] = [];
  const evidenciaPend: string[] = [];
  for (const p of propuestas) {
    const bandeja = await get<Propuesta[]>(`/api/centrales/${p.central}/bandeja`);
    const unidades = await get<Unidad[]>(`/api/centrales/${p.central}/unidades`);
    const enBandeja = bandeja.find((x) => x.id === p.id);
    const u = unidades.find((x) => x.id === p.unidad);
    if (enBandeja?.estado === "pendiente") pendientes.push(enBandeja);
    evidenciaPend.push(`${p.id} ${p.accion} ${p.unidad} (${p.rol}) → bandeja ${p.central}: ${enBandeja?.estado ?? "no está"}; unidad ${u?.estado ?? "?"}`);
  }
  const tomadas = (await bitacora(inc)).filter((e) => e.tipo === "decision.tomada");
  const decididas = tomadas.length;
  // Sin ventana de veto (veto_s 0, D32 desde el 07-12-2026), Argos las ejecuta al proponerlas.
  const sinVentana = CONFIG.autonomia.veto_s === 0;
  if (sinVentana) {
    const porSistema = tomadas.filter((e) => e.payload?.decidido_por === "sistema" || e.payload?.decision?.decidido_por === "sistema").length;
    registrar("6. Argos despacha solo las propuestas (sin ventana de veto)", propuestas.length > 0 && decididas > 0 && pendientes.length === 0, [
      ...evidenciaPend,
      `decision.tomada en la bitácora: ${decididas}, del sistema: ${porSistema} (3 s después de proponer)`,
    ]);
  } else {
    registrar(
      "6. Las propuestas de despacho quedan esperando aprobación",
      pendientes.length > 0 && decididas === 0 && pendientes.every((p) => p.estado === "pendiente"),
      [...evidenciaPend, `decision.tomada en la bitácora: ${decididas} (3 s después de proponer)`],
    );
  }

  // 7. Decidir: primero quien no es dueño, después la central dueña. Sin ventana, solo se prueba
  // que nadie más que la dueña puede decidir (ya están ejecutadas).
  const objetivo = pendientes.find((p) => p.central === "carabineros") ?? pendientes[0] ?? propuestas[0];
  const ajena = objetivo.central === "municipal-13114" ? "municipal-13132" : "municipal-13114";
  const tSim = pausado.t ?? INICIO;
  const rAjena = await pedir<{ error: string }>("POST", `/api/centrales/${ajena}/propuestas/${objetivo.id}/decision`, {
    resultado: "confirmada",
    operador: "op-e2e",
    t: tSim,
  });
  const rGeneral = await pedir<{ error: string }>("POST", `/api/centrales/general/propuestas/${objetivo.id}/decision`, {
    resultado: "confirmada",
    operador: "op-e2e",
  });
  const rSinCambio = await pedir<{ error: string }>("POST", `/api/centrales/${objetivo.central}/propuestas/${objetivo.id}/decision`, {
    resultado: "cambiada",
    operador: "op-e2e",
  });
  const evidenciaDecision = [
    `${ajena} decide ${objetivo.id} → ${rAjena.estado}: ${rAjena.datos.error}`,
    `general decide ${objetivo.id} → ${rGeneral.estado}: ${rGeneral.datos.error}`,
    `"cambiada" sin cambio → ${rSinCambio.estado}`,
  ];
  if (sinVentana) {
    registrar("7. Solo la central dueña decide", rAjena.estado === 404 && rGeneral.estado === 409, evidenciaDecision);
  }
  let todasOk = true;
  for (const [i, p] of (sinVentana ? [] : pendientes).entries()) {
    const r = await pedir<{ hora: string; error?: string }>("POST", `/api/centrales/${p.central}/propuestas/${p.id}/decision`, {
      resultado: "confirmada",
      operador: `op-e2e-${p.central}`,
      t: masSegundos(tSim, i + 1),
    });
    // El replay pudo decidirla antes (409 "ya está confirmada"): cuenta como decidida.
    const ok = r.estado === 200 || (r.estado === 409 && /ya está confirmada/.test(r.datos.error ?? ""));
    todasOk &&= ok;
    evidenciaDecision.push(`${p.central} confirma ${p.id} → ${r.estado}${r.datos.error ? `: ${r.datos.error}` : ` (hora ${hora(r.datos.hora)})`}`);
  }
  const unidadAsignada = objetivo.unidad
    ? (await get<Unidad[]>(`/api/centrales/${objetivo.central}/unidades`)).find((u) => u.id === objetivo.unidad)?.estado
    : null;
  evidenciaDecision.push(`unidad ${objetivo.unidad} después de confirmar: ${unidadAsignada}`);
  // asignada, o en_ruta si es un móvil del mundo vivo (#37): sale a su misión al confirmar.
  // El workflow: cada propuesta espera su evento aprobacion_<id>; con todas decididas, el paso
  // espera-0 queda en "decididas".
  let avance = "sin datos del explorador local";
  let avanzo = false;
  if (!sinVentana) try {
    const wf = await esperar(
      "el paso espera-0 del playbook",
      async () => {
        const w = await pasosWorkflow(vista.incidente.playbook_id!);
        return w?.pasos.some((p) => p.nombre.startsWith("espera-0")) ? w : null;
      },
      20_000,
      500,
    );
    const aprob = wf.pasos.filter((p) => p.tipo === "waitForEvent" && p.nombre.startsWith("aprobacion-"));
    const espera = wf.pasos.find((p) => p.nombre.startsWith("espera-0"));
    avanzo = espera?.salida === "decididas";
    avance = `workflow ${wf.status}: ${aprob.map((p) => `${p.nombre} ${p.salida ? "recibido" : "esperando"}`).join(", ")}; espera-0 = ${JSON.stringify(espera?.salida)}`;
  } catch (e) {
    avance = String(e);
  }
  evidenciaDecision.push(avance);
  if (!sinVentana) registrar(
    "7. Solo la central dueña decide; al aprobar, el workflow avanza",
    rAjena.estado === 404 && rGeneral.estado === 409 && rSinCambio.estado === 400 && todasOk && (unidadAsignada === "asignada" || unidadAsignada === "en_ruta") && avanzo,
    evidenciaDecision,
  );

  // 8. Seguir avanzando: X sigue al auto, cruza a Vitacura y se vuelve a planificar. Primero
  // con una hora (como el chat: "avanza hasta las 21:06:30") y después evento a evento.
  const conHora = await avanzar("21:06:30");
  const resto: AvanceReplay[] = [];
  let estadoFin: EstadoReplay = conHora;
  while (estadoFin.estado !== "terminado") {
    const a = await avanzar();
    resto.push(a);
    estadoFin = a;
  }
  const fin = await estadoReplay();
  const trasFin = await avanzar();
  await dormir(3000);
  eventos = await bitacora(inc);
  const cruce = eventos.find((e) => e.tipo === "limite.cruzado");
  const planes = eventos.filter((e) => e.tipo === "plan_tactico.propuesto");
  const unidas = eventos.filter((e) => e.tipo === "senal.unida" && e.payload.senal.puerta === "monitoreo");
  const vencidas = eventos.filter((e) => e.tipo === "aprobacion.vencida");
  const decisiones = eventos.filter((e) => e.tipo === "decision.tomada");
  registrar(
    "8. Las señales de X se unen, el auto cruza a Vitacura y el plan se rehace",
    !!cruce && planes.length >= 2 && unidas.length >= 2 && fin.estado === "terminado" && trasFin.inyectados.length === 0,
    [
      `replay ${fin.estado} en la hora simulada ${fin.t ? hora(fin.t) : "?"}`,
      `avanzar hasta 21:06:30 → ${conHora.inyectados.map((e) => `${e.hora} ${e.tipo}`).join(", ")}`,
      `luego ${resto.length} avances evento a evento; notas: ${[...conHora.notas, ...resto.flatMap((a) => a.notas)].join(" | ") || "ninguna"}`,
      `avanzar después del fin → ${trasFin.inyectados.length} eventos, "${trasFin.notas.join(" ")}"`,
      `señales de X unidas: ${unidas.map((e) => `${e.payload.senal.id} (${e.payload.razon?.decidio}: ${e.payload.razon?.texto ?? "?"})`).join("; ")}`,
      `limite.cruzado: ${cruce ? `${cruce.payload.desde} → ${cruce.payload.hacia} a las ${hora(cruce.t)}` : "no"}`,
      `planes: ${planes.length}; propuestas reemplazadas por un plan nuevo: ${vencidas.length}; decisiones: ${decisiones.length}`,
    ],
  );

  // 9. Rebobinar.
  const t1 = masSegundos(INICIO, 15);
  const t2 = masSegundos(INICIO, 200);
  const antes = await get<{ senales: unknown[]; plan: unknown; ultimo_seq: number; t: string | null }>(`/api/incidentes/${inc}?t=${encodeURIComponent(t1)}`);
  const medio = await get<{ senales: unknown[]; plan: unknown; ultimo_seq: number; t: string | null }>(`/api/incidentes/${inc}?t=${encodeURIComponent(t2)}`);
  const ahora = await get<{ senales: unknown[]; ultimo_seq: number }>(`/api/incidentes/${inc}`);
  const tMala = await pedir("GET", `/api/incidentes/${inc}?t=ayer`);
  registrar(
    "9. La bitácora rebobina a una hora t",
    antes.ultimo_seq < medio.ultimo_seq && medio.ultimo_seq < ahora.ultimo_seq && !antes.plan && !!medio.plan && tMala.estado === 400,
    [
      `t=${hora(t1)}: seq ${antes.ultimo_seq}, ${antes.senales.length} señales, plan ${antes.plan ? "sí" : "no"}`,
      `t=${hora(t2)}: seq ${medio.ultimo_seq}, ${medio.senales.length} señales, plan ${medio.plan ? "sí" : "no"}`,
      `ahora: seq ${ahora.ultimo_seq}, ${ahora.senales.length} señales`,
      `t no válida → ${tMala.estado}`,
    ],
  );

  // Extra: la sala de situación.
  const ciudad = await get<{ incidentes_activos: { id: string }[]; unidades: unknown[]; vigias: { comuna: string; senales_ultima_hora: number }[] }>("/api/ciudad");
  const feed = await get<Evento[]>("/api/ciudad/eventos?desde=0");
  registrar("Sala de situación (GET /api/ciudad y /api/ciudad/eventos)", ciudad.incidentes_activos.some((i) => i.id === inc), [
    `incidentes activos: ${ciudad.incidentes_activos.length}; unidades en el mapa: ${ciudad.unidades.length}`,
    `vigías: ${ciudad.vigias.map((v) => `${v.comuna}=${v.senales_ultima_hora}`).join(", ")}; eventos de ciudad: ${feed.length}`,
  ]);

  escribirReporte(inc, Date.now() - inicio);
}

function escribirReporte(inc: string | null, ms: number): void {
  const ok = resultados.every((r) => r.ok);
  const lineas = [
    `# Prueba e2e de argos-agents`,
    ``,
    `- Fecha: ${new Date().toISOString()}`,
    `- Servidor: ${BASE} (MODO replay, sin red externa)`,
    `- Escenario: ${ESCENARIO}, avance evento a evento (D22: sin reloj)`,
    `- Incidente: ${inc ?? "ninguno"}`,
    `- Duración: ${Math.round(ms / 1000)} s`,
    `- Resultado: ${ok ? "todo OK" : `${resultados.filter((r) => !r.ok).length} pasos fallan`}`,
    ``,
    ...resultados.flatMap((r) => [`## ${r.ok ? "OK" : "FALLA"}: ${r.paso}`, ``, ...r.evidencia.map((e) => `- ${e}`), ``]),
  ];
  mkdirSync(dirname(REPORTE), { recursive: true });
  writeFileSync(REPORTE, lineas.join("\n"));
  console.log(`\nReporte: ${REPORTE}`);
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  registrar("La prueba terminó sin errores", false, [String(e instanceof Error ? e.stack ?? e.message : e)]);
  escribirReporte(null, 0);
});
