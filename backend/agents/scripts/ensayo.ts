// Ensayo de la demo de punta a punta (#27): llamada simulada → incidente → propuestas con
// ventana de veto (D32: salen solas si el operador no las frena) → final (captura o escape) →
// cierre. Mide el tiempo (meta: la persecución, hasta CONFIG.criminal.max_persecucion_s, más el cierre).
//
// Dos objetivos:
//
//   1. hack-agents local (por defecto). Con `bun run dev -- --var MODO_DIOS_CLAVE:x` corriendo:
//        bun run ensayo                                    # pregunta antes de cada confirmación
//        bun run ensayo -- --web http://localhost:3000     # además, por la web Argos (next dev con ARGOS_LOCAL=1)
//        bun run ensayo -- --confirmar                     # ensayo desatendido: confirma sin preguntar
//        bun run ensayo -- --sin-plan-b                    # sin la prueba del replay (plan B)
//      El crimen entra por POST /voz/crimen, como lo reenvía hack-mcp. Al final corre el plan B
//      sin red: el replay de demo con scripts/e2e.ts (reinicia lo simulado del replay).
//
//   2. El MCP (por defecto, el de producción), con sus tools, como lo usaría Claude o ChatGPT:
//        bun run ensayo -- --mcp                           # SOLO LECTURA: no escribe nada
//        bun run ensayo -- --mcp http://localhost:8788/mcp --escribir
//      Solo lectura: lista las tools (y las compara con backend/mcp/src/server.ts) y llama las de
//      lectura en el orden de la demo. Con --escribir (y un aviso): iniciar_replay (REINICIA la
//      demo para TODAS las centrales), avanzar_replay, decidir_propuesta y cerrar_caso, cada
//      decisión con la confirmación del operador. No lo uses contra producción durante la demo.
//      Contra producción, seguir con las escrituras se responde en la terminal: --confirmar no
//      alcanza.
//
// Variables: AGENTS_URL (por defecto http://localhost:8790), ARGOS_WEB_URL (igual que --web),
// ENSAYO_REPORTE (por defecto .wrangler/ensayo/reporte.md). Salida: 0 si todo bien, 1 si algo
// falló, 2 si el objetivo no responde.
//
// El sistema coordina y la persona supervisa (D32): los despachos salen solos al terminar la
// ventana de veto; frenar se responde siempre en la terminal (--confirmar no frena). El script
// nunca cierra ni escribe en el MCP sin la respuesta "s" del operador (o --confirmar, que es esa
// misma decisión dada antes).

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { CONFIG } from "../src/config";
import { clienteHttp, crimenDeEnsayo, esperar, registro, revisarPrivacidad } from "./comun";

const MCP_PRODUCCION = "https://hack-mcp.andres-seba-ai.workers.dev/mcp";
const META_S = 180;
/** La persecución dura hasta CONFIG.criminal.max_persecucion_s (2 a 4 min); el cierre suma unos segundos. */
const META_PERSECUCION_S = CONFIG.criminal.max_persecucion_s + 30;
const PLAZO_INCIDENTE_MS = 15_000;

// ─── Opciones ───────────────────────────────────────────────────────────────

interface Opciones {
  agentes: string;
  web: string | null;
  mcp: string | null;
  escribir: boolean;
  confirmar: boolean;
  planB: boolean;
  esperaFinalS: number;
  reporte: string;
}

function leerOpciones(argv: string[]): Opciones {
  const o: Opciones = {
    agentes: process.env.AGENTS_URL ?? "http://localhost:8790",
    web: process.env.ARGOS_WEB_URL ?? null,
    mcp: null,
    escribir: false,
    confirmar: false,
    planB: true,
    esperaFinalS: CONFIG.criminal.max_persecucion_s + 20,
    reporte: resolve(process.env.ENSAYO_REPORTE ?? ".wrangler/ensayo/reporte.md"),
  };
  const valor = (i: number) => (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--agentes") o.agentes = valor(i) ?? o.agentes;
    else if (a === "--web") o.web = valor(i) ?? "http://localhost:3000";
    else if (a === "--mcp") o.mcp = valor(i) ?? MCP_PRODUCCION;
    else if (a === "--escribir") o.escribir = true;
    else if (a === "--confirmar") o.confirmar = true;
    else if (a === "--sin-plan-b") o.planB = false;
    else if (a === "--espera-final") o.esperaFinalS = Number(valor(i) ?? o.esperaFinalS);
    else if (a === "--ayuda" || a === "-h") {
      console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).join("\n"));
      process.exit(0);
    }
  }
  return o;
}

const opciones = leerOpciones(process.argv.slice(2));
const reg = registro();
const tiempos: { tramo: string; s: number }[] = [];
const seg = (desde: number) => (Date.now() - desde) / 1000;

// ─── Confirmación del operador ──────────────────────────────────────────────

/**
 * Pregunta al operador en la terminal. Con --confirmar responde "sí" sin preguntar (la decisión
 * se dio al lanzar el ensayo). Sin terminal y sin --confirmar, la respuesta es "no".
 */
async function preguntarOperador(pregunta: string): Promise<boolean> {
  if (opciones.confirmar) {
    console.log(`      ¿${pregunta}? → sí (--confirmar)`);
    return true;
  }
  return preguntarEnTerminal(pregunta);
}

/** Pregunta en la terminal, aunque venga --confirmar. Sin terminal, la respuesta es "no". */
async function preguntarEnTerminal(pregunta: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    console.log(`      ¿${pregunta}? → no (sin terminal; --confirmar da el "sí" en un ensayo local desatendido)`);
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const r = (await rl.question(`      ¿${pregunta}? [s/N] `)).trim().toLowerCase();
    return r === "s" || r === "si" || r === "sí";
  } finally {
    rl.close();
  }
}

/** ¿La URL es el MCP de producción? Compara el host, no el texto (con o sin "/" final). */
function esProduccion(url: string | null): boolean {
  try {
    return !!url && new URL(url).host === new URL(MCP_PRODUCCION).host;
  } catch {
    return false;
  }
}

// ─── Tipos mínimos de lo que se lee ─────────────────────────────────────────

interface Propuesta {
  id: string;
  central: string;
  unidad: string | null;
  rol: string;
  accion: string;
  estado: string;
  motivo: string;
  eta: number | null;
  margen: number | null;
  destino?: { nombre: string | null };
  incidente_id: string;
  simulada: boolean;
  /** D32: "veto" = se ejecuta sola al terminar la ventana. */
  autonomia?: string;
  vence_en?: string | null;
}
interface Movil {
  id: string;
  central: string;
  fase: string;
  estado: string;
}
interface IncidenteMundo {
  id: string;
  resultado: "atrapado" | "escapado" | null;
  en_escena?: string[];
}

function textoPropuesta(p: Propuesta): string {
  const eta = p.eta == null ? "sin ETA" : `ETA ${Math.round(p.eta / 60)} min`;
  const margen = p.margen == null ? "" : `, margen ${Math.round(p.margen)} s`;
  return `${p.unidad ?? "sin unidad"} (${p.central}) ${p.rol} → ${p.destino?.nombre ?? "punto"} · ${eta}${margen}`;
}

// ─── Ensayo contra hack-agents local ────────────────────────────────────────

async function ensayoLocal(): Promise<void> {
  const agentes = clienteHttp(opciones.agentes);
  const web = opciones.web ? clienteHttp(opciones.web) : null;
  const salud = await agentes("GET", "/health").catch(() => null);
  if (!salud || salud.estado !== 200) {
    console.error(`No responde ${opciones.agentes}/health. Corre "bun run dev" primero.`);
    process.exit(2);
  }
  reg.registrar("hack-agents responde", true, [`${opciones.agentes} → ${JSON.stringify(salud.datos)}`]);

  let operador = "operador-ensayo";
  if (web) {
    const yo = await web("GET", "/api/argos/yo").catch(() => null);
    const ok = !!yo && yo.estado === 200 && typeof yo.datos?.operador === "string";
    reg.registrar("La web Argos responde y dice quién opera", ok, [
      yo ? `GET /api/argos/yo → HTTP ${yo.estado}${ok ? ` (operando como «${yo.datos.operador}»)` : ""}` : `no responde ${opciones.web}`,
      ok ? "" : "En local hace falta ARGOS_LOCAL=1; en producción, Cloudflare Access.",
    ]);
    if (!ok) process.exit(2);
    operador = yo!.datos.operador;
  }

  // 0. Lo que quedó de un ensayo o replay anterior: un incidente abierto en el mismo lugar se une
  // con la llamada nueva (D18) y una unidad del replay (lc-m07, cb-p1…) queda quieta donde terminó
  // y puede salir como "la más cercana" sin moverse nunca.
  const abiertos = (await agentes<any[]>("GET", "/api/incidentes")).datos ?? [];
  const moviles = new Set(((await agentes<{ moviles: Movil[] }>("GET", "/api/mundo/estado")).datos.moviles ?? []).map((m) => m.id));
  const fantasmas: string[] = [];
  for (const c of ["municipal-13114", "municipal-13132", "carabineros"]) {
    const us = (await agentes<any[]>("GET", `/api/centrales/${c}/unidades`)).datos ?? [];
    for (const u of us) if (!moviles.has(u.id)) fantasmas.push(`${u.id} (${c}, ${u.estado})`);
  }
  reg.registrar(
    "0. Sin restos de un ensayo o replay anterior",
    abiertos.length === 0 && fantasmas.length === 0,
    [
      abiertos.length ? `incidentes abiertos: ${abiertos.map((i) => `${i.id} (${i.tipo}, ${i.comuna_actual})`).join(", ")}` : "",
      fantasmas.length ? `unidades que no son del mundo vivo (quedaron del replay): ${fantasmas.join(", ")}` : "",
      abiertos.length || fantasmas.length
        ? "Local: reinicia hack-agents con un --persist-to nuevo. La llamada puede unirse a un incidente viejo o proponer una unidad que no se mueve."
        : "",
    ],
    { aviso: true },
  );

  // 1. Llamada simulada.
  const conv = `conv_ensayo_${Date.now()}`;
  const crimen = crimenDeEnsayo(conv);
  const t0 = Date.now();
  const r1 = await agentes("POST", "/voz/crimen", crimen);
  const incId: string | undefined = r1.datos?.incidente_id;
  reg.registrar("1. Entra la llamada simulada (portonazo con arma en Kennedy con Manquehue)", r1.estado === 200 && r1.datos?.estado === "nuevo" && !!incId, [
    `POST /voz/crimen → HTTP ${r1.estado}: estado=${r1.datos?.estado}, incidente=${incId}`,
    `texto: ${r1.datos?.texto ?? JSON.stringify(r1.datos).slice(0, 200)}`,
    `fuente: ${crimen.fuente} (simulado: ${crimen.simulado})`,
  ]);
  if (!incId) return;

  // 2. Incidente con rutas, la patrulla más cercana en la bandeja y Carabineros sumado.
  let exp: any = null;
  let cercana: Propuesta | undefined;
  let bandeja: Propuesta[] = [];
  while (Date.now() - t0 < PLAZO_INCIDENTE_MS) {
    exp = (await agentes("GET", `/api/incidentes/${incId}`)).datos;
    cercana = (exp?.propuestas ?? []).find((p: Propuesta) => p.id === r1.datos.propuesta_cercana);
    if (cercana) bandeja = (await agentes<Propuesta[]>("GET", `/api/centrales/${cercana.central}/bandeja`)).datos;
    const centrales: string[] = (exp?.incidente?.centrales ?? []).map((c: any) => c.central);
    if (exp?.prediccion?.rutas?.length && bandeja.some((p) => p.id === cercana?.id) && centrales.includes("carabineros")) break;
    await esperar(500);
  }
  tiempos.push({ tramo: "llamada → incidente con propuesta", s: seg(t0) });
  const rutas: any[] = exp?.prediccion?.rutas ?? [];
  const centrales: string[] = (exp?.incidente?.centrales ?? []).map((c: any) => c.central);
  const senales: any[] = exp?.senales ?? [];
  const sinFuente = senales.filter((s) => !s.fuente);
  reg.registrar(`2. Se abre el incidente compartido (${seg(t0).toFixed(1)} s)`, rutas.length > 0 && centrales.includes("carabineros"), [
    `${exp?.incidente?.tipo ?? "?"} en ${exp?.incidente?.comuna_actual ?? "?"}; centrales: ${centrales.join(", ")}`,
    `rutas probables: ${rutas.map((r) => `${r.nombre ?? r.id} p=${r.probabilidad}`).join("; ")}`,
    `tiempos de ruta: ${exp?.plan?.fuente_tiempos ?? "sin plan"}`,
  ]);
  reg.registrar("   Cada señal del incidente cita su fuente", senales.length > 0 && sinFuente.length === 0, [
    ...senales.slice(0, 4).map((s) => `${s.puerta ?? s.tipo ?? "señal"}: ${s.fuente}`),
    sinFuente.length ? `${sinFuente.length} sin fuente` : "",
  ]);
  reg.registrar("   Lo simulado viene marcado", exp?.incidente?.simulada === true && senales.every((s) => s.simulada === true), [
    `incidente.simulada=${exp?.incidente?.simulada}; señales simuladas: ${senales.filter((s) => s.simulada).length}/${senales.length}`,
  ]);

  // 3. Propuestas con ventana de veto (D32): el sistema las ejecuta solo si nadie las frena.
  const pendientes = bandeja.filter((p) => p.estado === "pendiente");
  const mundo0 = (await agentes<{ moviles: Movil[] }>("GET", "/api/mundo/estado")).datos;
  const movil0 = mundo0.moviles?.find((m) => m.id === cercana?.unidad);
  // Sin ventana (veto_s 0, D32 desde el 07-12-2026), Argos la ejecuta al proponerla: basta con que exista.
  const sinVentana = CONFIG.autonomia.veto_s === 0;
  reg.registrar(
    sinVentana ? "3. El sistema propone la patrulla más cercana y la despacha solo" : "3. El sistema propone la patrulla más cercana con ventana de veto",
    !!cercana && cercana.autonomia === "veto" && (sinVentana || (pendientes.length > 0 && movil0?.fase === "ronda")),
    [
      ...pendientes.map((p) => `${p.id}: ${textoPropuesta(p)} (${p.estado}, ${p.autonomia}${p.simulada ? ", simulada" : ""})`),
      cercana ? `motivo: ${cercana.motivo}` : "sin propuesta de la patrulla más cercana",
      sinVentana
        ? `${movil0?.id ?? "?"} en fase ${movil0?.fase ?? "?"} (sin ventana de veto)`
        : `${movil0?.id ?? "?"} sigue en fase ${movil0?.fase ?? "?"} hasta que termine la ventana (${cercana?.vence_en ?? "?"})`,
    ],
  );
  if (!cercana) return;
  const duena = cercana.central;

  if (web) {
    const tablero = await web("GET", "/api/argos/tablero");
    const caso = await web("GET", `/api/argos/incidentes/${incId}/caso?central=${duena}`);
    const enTablero = (tablero.datos?.incidentes ?? []).some((i: any) => i.id === incId);
    reg.registrar("   La web Argos muestra el caso (tablero y vista del caso)", tablero.estado === 200 && enTablero && caso.estado === 200, [
      `GET /api/argos/tablero → HTTP ${tablero.estado}; incidente en el tablero: ${enTablero ? "sí" : "no"}`,
      `GET /api/argos/incidentes/${incId}/caso?central=${duena} → HTTP ${caso.estado}; rutas: ${caso.datos?.rutas?.length ?? 0}, propuestas: ${caso.datos?.propuestas?.length ?? 0}, simulado: ${caso.datos?.simulado}`,
      `fuente: ${caso.datos?.fuente ?? "sin fuente"}`,
    ]);
    const priv = revisarPrivacidad(tablero.datos);
    reg.registrar("   El tablero no trae patentes, RUT, teléfonos ni correos", priv.length === 0, priv);
  }

  // 4. Ventana de veto: el operador puede frenar (siempre en la terminal, nunca con --confirmar).
  // Sin veto, el sistema despacha solo al vencer la ventana (decidido_por "sistema").
  const tDecision = Date.now();
  const frena = await preguntarEnTerminal(`Frenas: ${textoPropuesta(cercana)} (si no, sale sola al terminar la ventana)`);
  if (frena) {
    const cuerpo = { resultado: "frenada", cambio: "Frenada en el ensayo" };
    const d = web
      ? await web("POST", `/api/argos/centrales/${duena}/propuestas/${cercana.id}/decision`, cuerpo)
      : await agentes("POST", `/api/centrales/${duena}/propuestas/${cercana.id}/decision`, { ...cuerpo, operador });
    const m = (await agentes<{ moviles: Movil[] }>("GET", "/api/mundo/estado")).datos.moviles?.find((x) => x.id === cercana!.unidad);
    reg.registrar("4. El operador frena y la patrulla no sale", d.estado === 200 && m?.fase === "ronda", [
      `decisión${web ? " (por la web)" : ""} → HTTP ${d.estado}: ${d.datos?.resultado ?? JSON.stringify(d.datos).slice(0, 160)}`,
      `${m?.id}: fase=${m?.fase}`,
    ]);
  } else {
    let decision: any = null;
    const tope = Date.now() + 30_000;
    while (!decision && Date.now() < tope) {
      await esperar(1000);
      const e = (await agentes("GET", `/api/incidentes/${incId}?central=${duena}`)).datos;
      decision = (e?.decisiones ?? []).find((d: any) => d.propuesta_id === cercana!.id) ?? null;
    }
    // El despacho pide el camino por calle a Mapbox tras la decisión: la fase cambia unos segundos después.
    let m: Movil | undefined;
    const topeIda = Date.now() + 10_000;
    do {
      m = (await agentes<{ moviles: Movil[] }>("GET", "/api/mundo/estado")).datos.moviles?.find((x) => x.id === cercana!.unidad);
      if (m?.fase !== "ronda") break;
      await esperar(1000);
    } while (Date.now() < topeIda);
    reg.registrar("4. Sin veto, el sistema despacha la patrulla al terminar la ventana", decision?.decidido_por === "sistema" && m?.fase === "ida", [
      `decisión: ${decision ? `${decision.resultado}, decidido_por ${decision.decidido_por}, ${decision.hora}` : "ninguna en 30 s"}`,
      `${m?.id}: fase=${m?.fase}`,
    ]);
  }

  // 5. Seguimiento: avistamientos, re-objetivos (cada uno con confirmación) y el final.
  let final: IncidenteMundo | undefined;
  const vistos = new Set<string>([cercana.id]);
  const fin = Date.now() + opciones.esperaFinalS * 1000;
  while (Date.now() < fin) {
    const estado = (await agentes<{ incidentes: IncidenteMundo[] }>("GET", "/api/mundo/estado")).datos;
    final = estado.incidentes?.find((i) => i.id === incId && i.resultado);
    if (final) break;
    const nuevas = (await agentes<Propuesta[]>("GET", `/api/centrales/${duena}/bandeja`)).datos.filter(
      (p) => p.incidente_id === incId && p.estado === "pendiente" && !vistos.has(p.id),
    );
    for (const p of nuevas) {
      vistos.add(p.id);
      // D32: el re-objetivo también sale solo tras la ventana; el operador puede frenarlo.
      console.log(`      Propuesta nueva (${p.autonomia}): ${textoPropuesta(p)} — ${p.motivo}`);
      if (await preguntarEnTerminal(`Frenas: ${textoPropuesta(p)}`)) {
        const d = await agentes("POST", `/api/centrales/${duena}/propuestas/${p.id}/decision`, { resultado: "frenada", cambio: "Frenada en el ensayo", operador });
        console.log(`      decisión → HTTP ${d.estado}`);
      }
    }
    await esperar(2000);
  }
  const exp2 = (await agentes("GET", `/api/incidentes/${incId}`)).datos;
  const terreno = (exp2?.senales ?? []).filter((s: any) => s.puerta === "terreno").length;
  tiempos.push({ tramo: "confirmación → final", s: seg(tDecision) });
  reg.registrar(
    final ? `5. Final del criminal simulado: ${final.resultado}` : `5. Sin final en ${opciones.esperaFinalS} s (el operador cierra igual)`,
    !!final,
    [
      `avistamientos (señales terreno): ${terreno}`,
      final?.en_escena?.length ? `en la escena: ${final.en_escena.join(", ")}` : "",
      final ? "" : "El auto simulado puede tardar más en salir del radio (8 km): en la demo se cierra a mano.",
    ],
    { aviso: true },
  );

  // 6. Privacidad: lo que ve otra central sumada (Carabineros, o Las Condes si la dueña es Carabineros).
  const CENTRAL_OTRA = ["carabineros", ...centrales].find((c) => c !== duena) ?? "general";
  const otraCaso = (await agentes("GET", `/api/incidentes/${incId}/caso?central=${CENTRAL_OTRA}`)).datos;
  const otraExp = (await agentes("GET", `/api/incidentes/${incId}?central=${CENTRAL_OTRA}`)).datos;
  const otraWeb = web ? (await web("GET", `/api/argos/incidentes/${incId}/caso?central=${CENTRAL_OTRA}`)).datos : null;
  const priv = [
    ...revisarPrivacidad(otraCaso, [operador]).map((h) => `caso: ${h}`),
    ...revisarPrivacidad(otraExp, [operador]).map((h) => `expediente: ${h}`),
    ...(otraWeb ? revisarPrivacidad(otraWeb, [operador]).map((h) => `web: ${h}`) : []),
  ];
  reg.registrar(`6. Lo que ve ${CENTRAL_OTRA} no trae patentes, RUT, teléfonos, correos ni el operador de otra central`, priv.length === 0, [
    `revisado: /api/incidentes/${incId}/caso y el expediente con central=${CENTRAL_OTRA}${web ? ", y la vista del caso en la web" : ""}`,
    ...priv,
  ]);

  // 7. Cierre: lo decide el operador.
  const sinConfirmar = await agentes("POST", `/api/incidentes/${incId}/cerrar`, { central: duena, operador, motivo: "ensayo", corroborado: false });
  reg.registrar("   Cerrar sin la confirmación del operador no hace nada", sinConfirmar.estado === 400, [`HTTP ${sinConfirmar.estado}`]);
  const corroborado = final?.resultado === "atrapado";
  const motivo = final ? `Ensayo: criminal simulado ${final.resultado}` : "Ensayo: cierre manual del operador";
  if (await preguntarOperador(`Cierras el caso ${incId} (${motivo}; corroborado: ${corroborado ? "sí" : "no"})`)) {
    const c = await agentes("POST", `/api/incidentes/${incId}/cerrar`, {
      central: duena,
      operador,
      motivo,
      corroborado,
      confirmado_por_operador: true,
    });
    reg.registrar("7. El operador cierra el caso", c.estado === 200 && c.datos?.estado === "cerrado", [
      `POST /api/incidentes/${incId}/cerrar → HTTP ${c.estado}: estado=${c.datos?.estado}, corroborado=${corroborado}`,
    ]);
  } else {
    reg.registrar("7. El operador cierra el caso", false, ["El operador no lo cerró."], { aviso: true });
  }

  const total = seg(t0);
  tiempos.push({ tramo: "total (llamada → cierre)", s: total });
  reg.registrar(`Tiempo total ${total.toFixed(0)} s (meta < ${META_PERSECUCION_S} s)`, total < META_PERSECUCION_S, [
    ...tiempos.map((t) => `${t.tramo}: ${t.s.toFixed(1)} s`),
    "Incluye la espera de las respuestas del operador en la terminal.",
  ]);

  if (opciones.planB) await planB();
}

/** Plan B sin red: el replay de demo de punta a punta, con la prueba que ya existe (scripts/e2e.ts). */
async function planB(): Promise<void> {
  console.log("\n── Plan B: replay sin red (scripts/e2e.ts) ──");
  const t = Date.now();
  const reporte = resolve(dirname(opciones.reporte), "plan-b.md");
  const codigo = await new Promise<number>((ok) => {
    const hijo = spawn("bun", [resolve(dirname(new URL(import.meta.url).pathname), "e2e.ts")], {
      stdio: "inherit",
      env: { ...process.env, AGENTS_URL: opciones.agentes, E2E_REPORTE: reporte },
    });
    hijo.on("exit", (c) => ok(c ?? 1));
  });
  tiempos.push({ tramo: "plan B (replay)", s: seg(t) });
  reg.registrar(`Plan B: el replay de demo corre sin red (${seg(t).toFixed(0)} s)`, codigo === 0, [`scripts/e2e.ts salió con ${codigo}; reporte: ${reporte}`]);
}

// ─── Ensayo contra el MCP (Claude / ChatGPT) ────────────────────────────────

interface ToolMcp {
  name: string;
  annotations?: { readOnlyHint?: boolean };
}

/** Tools que declara backend/mcp/src/server.ts, con si son de solo lectura. */
function toolsEsperadas(): Map<string, boolean> {
  const ruta = resolve(dirname(new URL(import.meta.url).pathname), "../../mcp/src/server.ts");
  const fuente = readFileSync(ruta, "utf8");
  const re = /(?:server\.registerTool|registerAppTool)\(\s*(?:server,\s*)?"([a-z_]+)"/g;
  const marcas = [...fuente.matchAll(re)].map((m) => ({ nombre: m[1], desde: m.index! }));
  const esperadas = new Map<string, boolean>();
  marcas.forEach((m, i) => {
    const tramo = fuente.slice(m.desde, marcas[i + 1]?.desde ?? fuente.length);
    esperadas.set(m.nombre, /annotations:\s*SOLO_LECTURA|readOnlyHint:\s*true/.test(tramo));
  });
  return esperadas;
}

function clienteMcp(url: string) {
  let id = 0;
  let sesion: string | null = null;
  async function rpc(method: string, params?: unknown): Promise<any> {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        ...(sesion ? { "mcp-session-id": sesion } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    sesion = res.headers.get("mcp-session-id") ?? sesion;
    const texto = await res.text();
    if (!res.ok) throw new Error(`${method} → HTTP ${res.status}: ${texto.slice(0, 200)}`);
    const cuerpos = res.headers.get("content-type")?.includes("text/event-stream")
      ? texto.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)))
      : [JSON.parse(texto)];
    const r = cuerpos.find((c) => c.id === id);
    if (!r) throw new Error(`${method}: sin respuesta con id ${id}`);
    if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error).slice(0, 200)}`);
    return r.result;
  }
  return {
    async iniciar() {
      const r = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "argos-ensayo", version: "1" } });
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(sesion ? { "mcp-session-id": sesion } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }).catch(() => null);
      return r;
    },
    async tools(): Promise<ToolMcp[]> {
      return (await rpc("tools/list")).tools;
    },
    async llamar(nombre: string, args: Record<string, unknown> = {}): Promise<{ error: boolean; datos: any; texto: string; ms: number }> {
      const t = Date.now();
      const r = await rpc("tools/call", { name: nombre, arguments: args });
      const texto = (r.content ?? []).map((c: any) => c.text ?? "").join("\n");
      return { error: r.isError === true, datos: r.structuredContent ?? null, texto, ms: Date.now() - t };
    },
  };
}

const CLAVES_PERIODO = /^(periodo|semana|semanas|ventana|actualizado_en|consultada_en|recibido_en|hora|t_simulada|fecha|desde|hasta)$/;

/**
 * ¿La salida de una tool trae fuente y período? Busca hasta 3 niveles (en una lista, su primer
 * elemento: cada llamada de llamadas_recientes trae su fuente). Un período numérico (semanas: 2)
 * no cuenta: no dice cuáles.
 */
function fuenteYPeriodo(datos: unknown): { fuente: string | null; periodo: string | null } {
  let fuente: string | null = null;
  let periodo: string | null = null;
  const corto = (v: unknown, n: number) => (typeof v === "string" ? v : JSON.stringify(v)).slice(0, n);
  const visitar = (v: unknown, prof: number, ruta: string) => {
    if (prof > 3 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) return visitar(v[0], prof + 1, `${ruta}[0]`);
    for (const [k, x] of Object.entries(v)) {
      if (!fuente && /^fuentes?$/.test(k) && x) fuente = `${ruta}${k}: ${corto(x, 90)}`;
      if (!periodo && CLAVES_PERIODO.test(k) && x && typeof x !== "number" && typeof x !== "boolean") periodo = `${ruta}${k}: ${corto(x, 70)}`;
    }
    for (const [k, x] of Object.entries(v)) visitar(x, prof + 1, `${ruta}${k}.`);
  };
  visitar(datos, 0, "");
  return { fuente, periodo };
}

async function ensayoMcp(url: string): Promise<void> {
  const mcp = clienteMcp(url);
  const t0 = Date.now();
  const info = await mcp.iniciar().catch((e) => {
    console.error(`No responde el MCP en ${url}: ${e}`);
    process.exit(2);
  });
  reg.registrar("El MCP responde", true, [`${url} → ${info.serverInfo?.name} ${info.serverInfo?.version ?? ""}`]);

  // Tools publicadas contra las de backend/mcp/src/server.ts.
  const publicadas = await mcp.tools();
  const esperadas = toolsEsperadas();
  const nombres = new Set(publicadas.map((t) => t.name));
  const faltan = [...esperadas.keys()].filter((n) => !nombres.has(n));
  const sobran = [...nombres].filter((n) => !esperadas.has(n));
  const malMarcadas = publicadas.filter((t) => esperadas.has(t.name) && (t.annotations?.readOnlyHint === true) !== esperadas.get(t.name));
  reg.registrar(`Tools publicadas: ${publicadas.length} (server.ts declara ${esperadas.size})`, faltan.length === 0 && sobran.length === 0, [
    `lectura: ${publicadas.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name).join(", ")}`,
    `escritura: ${publicadas.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name).join(", ")}`,
    faltan.length ? `faltan en el despliegue (¿falta desplegar dev?): ${faltan.join(", ")}` : "",
    sobran.length ? `publicadas que server.ts ya no declara: ${sobran.join(", ")}` : "",
  ], { aviso: true });
  reg.registrar("readOnlyHint igual que en server.ts", malMarcadas.length === 0, malMarcadas.map((t) => `${t.name}: readOnlyHint=${t.annotations?.readOnlyHint}`));
  const lectura = new Set(publicadas.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name));

  /** Llama una tool de solo lectura (nunca una de escritura) y revisa fuente, período, simulado y privacidad. */
  async function leer(paso: string, nombre: string, args: Record<string, unknown>, revisar?: (d: any) => string | null) {
    if (!lectura.has(nombre)) return reg.registrar(`${paso}: ${nombre}`, false, ["no está publicada como solo lectura: no se llama"], { aviso: true }), null;
    const r = await mcp.llamar(nombre, args).catch((e) => ({ error: true, datos: null, texto: String(e), ms: 0 }));
    const { fuente, periodo } = fuenteYPeriodo(r.datos);
    const priv = revisarPrivacidad(r.datos);
    const extra = r.error ? null : revisar?.(r.datos) ?? null;
    reg.registrar(`${paso}: ${nombre} (${(r.ms / 1000).toFixed(1)} s)`, !r.error && !!fuente && priv.length === 0 && !extra, [
      r.error ? `error: ${r.texto.slice(0, 200)}` : "",
      fuente ?? "fuente: SIN FUENTE",
      periodo ?? "período: SIN PERÍODO",
      r.datos && "simulado" in r.datos ? `simulado: ${JSON.stringify(r.datos.simulado).slice(0, 80)}` : "",
      ...priv.map((p) => `privacidad: ${p}`),
      extra ?? "",
    ]);
    if (!r.error && !periodo) reg.registrar(`   ${nombre}: falta el período en la salida`, false, ["El modelo no puede citar «semana N/AAAA»: revisar en backend/mcp."], { aviso: true });
    return r.error ? null : r.datos;
  }

  console.log("\n── Solo lectura, en el orden de la demo ──");
  await leer("Momento 1, plan del turno", "plan_despliegue", { unidades_vecinales: "las condes" });
  const ciudad = await leer("Sala de situación", "estado_ciudad", { comunas: ["las condes", "vitacura"] });
  // Restos de un replay: incidentes simulados abiertos y unidades que no son del mundo vivo
  // (las del mundo vivo terminan en -rN: lc-r1, cb-r2). Una llamada en el mismo lugar puede
  // unirse a ellos o proponer una unidad del replay, que no se mueve.
  const activos: any[] = ciudad?.incidentes_activos ?? [];
  const delReplay = activos.filter((i) => (i.unidades_pedidas ?? []).some((u: string) => !/-r\d+$/.test(u)));
  reg.registrar("Sin restos de un replay en la sala", delReplay.length === 0, [
    ...delReplay.map((i) => `${i.id} (${i.tipo}, ${i.comuna}, última señal ${i.ultima_senal_en}): unidades ${i.unidades_pedidas.join(", ")}`),
    delReplay.length ? "Antes de la demo en vivo, ciérralos con cerrar_caso (lo decide el operador)." : "",
  ], { aviso: true });
  await leer("Llamadas que entraron", "llamadas_recientes", { cantidad: 3 });
  await leer(
    "Momento 2, propuesta para el portonazo",
    "proponer_respuesta",
    { tipo: "portonazo", lugar: "kennedy con manquehue", huida: "por Kennedy hacia el poniente", vehiculo: "sedán gris", personas: 2, arma: "si" },
    (d) => (d.requiere_confirmacion === true && d.simulado === true ? null : `requiere_confirmacion=${d.requiere_confirmacion}, simulado=${d.simulado}`),
  );
  await leer("Patrullas en ronda (panel)", "patrullas", {}, (d) => (d.simulado ? null : "no dice que es simulado"));
  await leer("Bandeja de Las Condes", "bandeja_central", { central: "las condes" });
  const abierto = (ciudad?.incidentes ?? ciudad?.incidentes_activos ?? [])[0]?.id;
  if (abierto) await leer("Expediente como lo ve Carabineros", "ver_incidente", { incidente: abierto, central: "carabineros", eventos: 10 });
  else reg.registrar("Expediente: ver_incidente", true, ["no hay incidentes abiertos: no se llama"]);
  await leer("Panel del caso de demo", "estado_caso", {});
  tiempos.push({ tramo: "solo lectura", s: seg(t0) });

  if (opciones.escribir) await escribirMcp(mcp, new Set(publicadas.map((t) => t.name)));
  const total = seg(t0);
  tiempos.push({ tramo: "total", s: total });
  reg.registrar(`Tiempo total ${total.toFixed(0)} s (meta < ${META_S} s)`, total < META_S, tiempos.map((t) => `${t.tramo}: ${t.s.toFixed(1)} s`));
}

/** Escrituras por el MCP: replay de demo → decisión → cierre. Solo con --escribir. */
async function escribirMcp(mcp: ReturnType<typeof clienteMcp>, publicadas: Set<string>): Promise<void> {
  console.log("\n── Escrituras (--escribir) ──");
  console.log(
    "AVISO: iniciar_replay REINICIA la demo para TODAS las centrales del MCP " +
      `${opciones.mcp}: archiva los incidentes simulados y borra lo simulado de bandejas y vigías.`,
  );
  const produccion = esProduccion(opciones.mcp);
  if (produccion) console.log("AVISO: es PRODUCCIÓN. No lo corras mientras alguien ensaya o presenta.");
  // Contra producción, --confirmar no basta: la persona responde en la terminal.
  const seguir = produccion ? await preguntarEnTerminal("Sigues con las escrituras en PRODUCCIÓN") : await preguntarOperador("Sigues con las escrituras");
  if (!seguir) {
    reg.registrar("Escrituras", false, ["El operador no siguió: no se escribió nada."], { aviso: true });
    return;
  }
  for (const n of ["iniciar_replay", "avanzar_replay", "bandeja_central", "decidir_propuesta", "cerrar_caso"]) {
    if (!publicadas.has(n)) return void reg.registrar("Escrituras", false, [`falta la tool ${n} en el MCP`]);
  }
  const t = Date.now();
  const ini = await mcp.llamar("iniciar_replay", {});
  reg.registrar("iniciar_replay", !ini.error, [ini.error ? ini.texto.slice(0, 200) : `siguiente: ${ini.datos?.siguiente?.hora}`]);
  if (ini.error) return;

  // Avanza evento a evento hasta que Las Condes tenga una propuesta pendiente.
  let pendiente: any = null;
  for (let i = 0; i < 40 && !pendiente; i++) {
    const a = await mcp.llamar("avanzar_replay", {});
    if (a.error) return void reg.registrar("avanzar_replay", false, [a.texto.slice(0, 200)]);
    await esperar(1500); // La Queue entrega en lotes de hasta 2 s.
    const b = await mcp.llamar("bandeja_central", { central: "las condes" });
    pendiente = (b.datos?.pendientes ?? []).find((p: any) => p.estado === "pendiente") ?? null;
    if (!a.datos?.siguiente && !pendiente) break;
  }
  reg.registrar("avanzar_replay hasta la primera propuesta de Las Condes", !!pendiente, [
    pendiente ? `${pendiente.id}: ${pendiente.unidad} ${pendiente.rol} → ${pendiente.destino?.nombre ?? pendiente.destino ?? "?"}` : "sin propuesta pendiente",
  ]);
  if (pendiente && (await preguntarOperador(`Apruebas ${pendiente.id} (${pendiente.unidad} ${pendiente.rol})`))) {
    const d = await mcp.llamar("decidir_propuesta", { confirmado_por_operador: true, central: "las condes", propuesta_id: pendiente.id, resultado: "aprobar" });
    reg.registrar("decidir_propuesta con la confirmación del operador", !d.error, [d.error ? d.texto.slice(0, 200) : `${d.datos?.decision?.resultado} a las ${d.datos?.decision?.hora}`]);
  }
  for (let i = 0; i < 60; i++) {
    const a = await mcp.llamar("avanzar_replay", {});
    if (a.error || !a.datos?.siguiente) break;
  }
  await esperar(2000);
  const incidente = pendiente?.incidente_id as string | undefined;
  const inc = await mcp.llamar("ver_incidente", { ...(incidente ? { incidente } : {}), central: "general", eventos: 5 });
  reg.registrar("ver_incidente al final del replay", !inc.error, [inc.error ? inc.texto.slice(0, 200) : `${inc.datos?.incidente?.id ?? ""} ${inc.datos?.incidente?.estado ?? ""}`]);
  if (!inc.error && (await preguntarOperador("Cierras el caso del replay (no corroborado)"))) {
    const c = await mcp.llamar("cerrar_caso", {
      confirmado_por_operador: true,
      incidente: inc.datos?.incidente?.id ?? incidente,
      central: "las condes",
      motivo: "Ensayo: fin del replay",
      corroborado: false,
    });
    reg.registrar("cerrar_caso con la confirmación del operador", !c.error, [c.error ? c.texto.slice(0, 200) : `${c.datos?.incidente?.id}: ${c.datos?.incidente?.estado}`]);
  }
  tiempos.push({ tramo: "escrituras (replay → cierre)", s: seg(t) });
}

// ─── Reporte ────────────────────────────────────────────────────────────────

function escribirReporte(): void {
  const objetivo = opciones.mcp ? `MCP ${opciones.mcp}${opciones.escribir ? " (con escrituras)" : " (solo lectura)"}` : `hack-agents ${opciones.agentes}${opciones.web ? ` y web ${opciones.web}` : ""}`;
  const lineas = [
    `# Ensayo de la demo (#27)`,
    "",
    `- Fecha: ${new Date().toISOString()}`,
    `- Objetivo: ${objetivo}`,
    `- Resultado: ${reg.fallas ? `${reg.fallas} falla(s)` : "sin fallas"}${reg.avisos ? `, ${reg.avisos} aviso(s)` : ""}`,
    "",
    "| Paso | Estado |",
    "|---|---|",
    ...reg.pasos.map((p) => `| ${p.paso.replace(/\|/g, "/")} | ${p.ok ? "OK" : p.aviso ? "AVISO" : "FALLA"} |`),
    "",
    "## Tiempos",
    "",
    ...tiempos.map((t) => `- ${t.tramo}: ${t.s.toFixed(1)} s`),
    "",
    "## Evidencia",
    "",
    ...reg.pasos.flatMap((p) => [`**${p.paso}**`, "", ...p.evidencia.filter(Boolean).map((e) => `- ${e}`), ""]),
  ];
  mkdirSync(dirname(opciones.reporte), { recursive: true });
  writeFileSync(opciones.reporte, lineas.join("\n"));
  console.log(`\nReporte: ${opciones.reporte}`);
}

async function main(): Promise<void> {
  if (opciones.escribir && !opciones.mcp) {
    console.error("--escribir es solo para --mcp: contra hack-agents local el ensayo ya escribe (es local).");
    process.exit(2);
  }
  console.log(`Ensayo de la demo contra ${opciones.mcp ? `el MCP ${opciones.mcp}` : `hack-agents ${opciones.agentes}`}\n`);
  if (opciones.mcp) await ensayoMcp(opciones.mcp);
  else await ensayoLocal();
  escribirReporte();
  console.log(reg.fallas ? `\n${reg.fallas} paso(s) fallaron.` : `\nTodo bien${reg.avisos ? ` (${reg.avisos} aviso(s) para revisar)` : ""}.`);
  process.exit(reg.fallas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
