// Prueba de punta a punta de la ventana de veto (D32, #71): una llamada termina con la patrulla
// despachada y la ruta cortada sin que nadie toque nada; el operador puede cambiar o frenar
// dentro de la ventana; la cuenta del operador no sale a otra central.
//
//   bun run dev -- --var MODO_DIOS_CLAVE:e2e-dios   # en otra terminal (:8790)
//   bun run e2e:veto
//
// Variables: AGENTS_URL (por defecto http://localhost:8790). Corre contra wrangler dev local:
// abre incidentes y decide propuestas, así que nunca contra producción.
//
// Qué revisa, con evidencia de las rutas HTTP (cada crimen en otra comuna, para que no se unan;
// conviene un wrangler dev recién levantado, con las patrullas libres):
//  A. Sin intervención: POST /voz/crimen (portonazo con arma en Kennedy con Manquehue) → la
//     patrulla más cercana y el corte de ruta quedan en ventana de veto (~15 s) y se ejecutan
//     solos: decisión con decidido_por "sistema", el móvil en "ida" y el aviso a las otras
//     centrales armado.
//  B. Cambiar: otro crimen; dentro de la ventana, GET .../alternativas y POST .../decision con
//     resultado "cambiada" y `alternativa` → se ejecuta la versión cambiada (cambio_a), no la original.
//  C. Frenar: otro crimen; dentro de la ventana, POST .../decision con resultado "frenada" y
//     motivo → no se ejecuta, no se arma aviso y la misma unidad no vuelve a proponerse.
//  D. Privacidad: la cuenta del operador que cambió o frenó la ve su central y no otra.
//  E. CONFIG.autonomia en "aprobacion": no se puede forzar por HTTP (CONFIG es código); lo cubren
//     los tests de vitest (test/autonomia.test.ts, test/supervisor.test.ts). Aquí solo se avisa.

import { clienteHttp, crimenDeEnsayo, esperar, registro, revisarPrivacidad } from "./comun";

const BASE = (process.env.AGENTS_URL ?? "http://localhost:8790").replace(/\/+$/, "");
const VETO_S = 15;
/** Lo más que se espera a que algo pase (propuesta, ejecución del sistema). */
const PLAZO_MS = (VETO_S + 25) * 1000;
const OPERADOR = "operador-e2e-veto";

const pedir = clienteHttp(BASE);
const r = registro();

interface Propuesta {
  id: string;
  central: string;
  unidad: string | null;
  rol: string;
  accion: string;
  autonomia: string;
  estado: string;
  motivo: string;
  vence_en: string | null;
  creada_en?: string;
  incidente_id: string;
}
interface Decision {
  propuesta_id: string;
  central: string;
  operador: string | null;
  resultado: string;
  rechazada?: boolean;
  cambio: string | null;
  cambio_a?: { unidad: string; punto: string; margen_s: number | null } | null;
  decidido_por?: string;
}
interface Movil {
  id: string;
  central: string;
  fase: string;
  estado: string;
}

/**
 * Un lugar por escenario, en comunas distintas y a más de 1,2 km (D18): cada crimen abre su propio
 * incidente y la patrulla más cercana suele ser de otra central.
 */
const LUGARES = {
  kennedy: { texto: "Kennedy con Manquehue", nombre: "Av. Kennedy con Manquehue", comuna: "Las Condes", lat: -33.398, lon: -70.571 },
  providencia: { texto: "Providencia con Pedro de Valdivia", nombre: "Av. Providencia con Pedro de Valdivia", comuna: "Providencia", lat: -33.4265, lon: -70.611 },
  dehesa: { texto: "La Dehesa con El Rodeo", nombre: "Av. La Dehesa con El Rodeo", comuna: "Lo Barnechea", lat: -33.356, lon: -70.518 },
} as const;

function crimen(conv: string, lugar: keyof typeof LUGARES) {
  const base = crimenDeEnsayo(conv);
  return { ...base, lugar: { ...base.lugar, ...LUGARES[lugar] } };
}

/** Abre un crimen y espera la propuesta de la patrulla más cercana. */
async function abrir(lugar: keyof typeof LUGARES) {
  const conv = `conv_veto_${lugar}_${Date.now()}`;
  const t0 = Date.now();
  const res = await pedir("POST", "/voz/crimen", crimen(conv, lugar));
  const incId: string | undefined = res.datos?.incidente_id;
  let propuestas: Propuesta[] = [];
  while (incId && Date.now() - t0 < PLAZO_MS) {
    propuestas = (await pedir("GET", `/api/incidentes/${incId}`)).datos?.propuestas ?? [];
    if (propuestas.some((p) => p.id === res.datos.propuesta_cercana)) break;
    await esperar(400);
  }
  const cercana = propuestas.find((p) => p.id === res.datos?.propuesta_cercana);
  return { res, incId: incId ?? "", cercana, propuestas, t0 };
}

async function vista(incId: string, central = "general") {
  return (await pedir("GET", `/api/incidentes/${incId}?central=${central}`)).datos as { propuestas: Propuesta[]; decisiones: Decision[] };
}

async function caso(incId: string, central = "general") {
  return (await pedir("GET", `/api/incidentes/${incId}/caso?central=${central}`)).datos;
}

async function movil(id: string | null): Promise<Movil | undefined> {
  const e = await pedir<{ moviles: Movil[] }>("GET", "/api/mundo/estado");
  return e.datos.moviles.find((m) => m.id === id);
}

/** Espera hasta 12 s a que el móvil salga (la ruta por calle de Mapbox tarda hasta 4 s por tramo). */
async function enMision(id: string | null): Promise<Movil | undefined> {
  const t0 = Date.now();
  let m = await movil(id);
  while (m && m.fase !== "ida" && m.fase !== "escena" && Date.now() - t0 < 12_000) {
    await esperar(500);
    m = await movil(id);
  }
  return m;
}

/** Propuestas ejecutadas con esa unidad en otros incidentes abiertos ("incidente/propuesta"). */
async function misionesDe(unidad: string | null, salvo: string): Promise<string[]> {
  const lista = ((await pedir("GET", "/api/incidentes")).datos ?? []) as { id: string }[];
  const out: string[] = [];
  for (const { id } of lista.filter((x) => x.id !== salvo)) {
    const v = await vista(id);
    for (const p of v.propuestas ?? []) if (p.unidad === unidad && p.estado === "confirmada") out.push(`${id}/${p.id}`);
    for (const d of v.decisiones ?? []) if (d.cambio_a?.unidad === unidad && !d.rechazada) out.push(`${id}/${d.propuesta_id}`);
  }
  return out;
}

/** Espera la decisión de una propuesta (la del sistema al vencer la ventana, por ejemplo). */
async function esperarDecision(incId: string, propuestaId: string, hastaMs = PLAZO_MS): Promise<Decision | undefined> {
  const t0 = Date.now();
  while (Date.now() - t0 < hastaMs) {
    const d = (await vista(incId)).decisiones?.find((x) => x.propuesta_id === propuestaId);
    if (d) return d;
    await esperar(500);
  }
  return undefined;
}

const seg = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

async function main(): Promise<void> {
  const salud = await pedir("GET", "/health").catch(() => null);
  if (!salud || salud.estado !== 200) {
    console.error(`No responde ${BASE}/health. Corre "bun run dev" primero.`);
    process.exit(2);
  }
  if (!/localhost|127\.0\.0\.1/.test(BASE)) {
    console.error(`Esta prueba abre incidentes y decide propuestas: solo contra wrangler dev local, no ${BASE}.`);
    process.exit(2);
  }

  // ─── A. Sin intervención ──────────────────────────────────────────────────
  console.log("\nA. Sin intervención: el sistema ejecuta al vencer la ventana");
  const a = await abrir("kennedy");
  r.registrar("POST /voz/crimen abre el incidente y propone la patrulla más cercana", a.res.estado === 200 && !!a.cercana, [
    `HTTP ${a.res.estado}: incidente=${a.incId}, propuesta=${a.res.datos?.propuesta_cercana} en ${seg(Date.now() - a.t0)}`,
    a.cercana ? `${a.cercana.unidad} (${a.cercana.central}) ${a.cercana.rol}/${a.cercana.accion}, autonomía ${a.cercana.autonomia}, vence ${a.cercana.vence_en}` : "",
  ]);
  if (!a.cercana) return fin();
  const ventana = a.cercana.vence_en && a.cercana.creada_en ? (Date.parse(a.cercana.vence_en) - Date.parse(a.cercana.creada_en)) / 1000 : NaN;
  r.registrar("La propuesta queda en ventana de veto de ~15 s", a.cercana.autonomia === "veto" && Math.abs(ventana - VETO_S) <= 1, [
    `ventana: ${ventana.toFixed(1)} s desde que se propuso (la propuesta llegó ${seg(Date.parse(a.cercana.creada_en ?? "") - a.t0)} después de la llamada)`,
  ]);
  const dA = await esperarDecision(a.incId, a.cercana.id);
  const tA = Date.now() - a.t0;
  const desdePropuesta = Date.now() - Date.parse(a.cercana.creada_en ?? "");
  r.registrar("Sin intervención, el sistema la ejecuta al vencer la ventana", dA?.decidido_por === "sistema" && !dA.rechazada && desdePropuesta >= (VETO_S - 1) * 1000, [
    dA ? `decisión ${dA.resultado}, decidido_por=${dA.decidido_por}, operador=${dA.operador}, a los ${seg(tA)} de la llamada` : "sin decisión",
  ]);
  const mA = await enMision(a.cercana.unidad);
  r.registrar("La patrulla sale: el móvil pasa a ida hacia el lugar", mA?.fase === "ida" || mA?.fase === "escena", [`${mA?.id}: fase=${mA?.fase}, estado=${mA?.estado}`]);
  const casoA = await caso(a.incId);
  const avisosA = (casoA?.avisos ?? []).filter((x: any) => x.propuesta_id === a.cercana!.id);
  r.registrar("Queda armado el aviso a las otras centrales del caso", avisosA.length > 0, [
    `${avisosA.length} aviso(s): ${avisosA.map((x: any) => `${x.origen} → ${x.destino}`).join(", ")}`,
  ]);
  // El corte de ruta: una propuesta "ruta.cortar" (interceptar) del caso, ejecutada sin intervención.
  const tCorte = Date.now();
  let corte: Propuesta | undefined;
  let dCorte: Decision | undefined;
  while (Date.now() - tCorte < PLAZO_MS) {
    const v = await vista(a.incId);
    corte = v.propuestas.find((p) => p.accion === "ruta.cortar" && p.id !== a.cercana?.id);
    dCorte = corte ? v.decisiones.find((d) => d.propuesta_id === corte!.id) : undefined;
    if (dCorte) break;
    await esperar(1000);
  }
  const mCorte = corte ? await enMision(corte.unidad) : undefined;
  r.registrar(
    "La ruta queda cortada sin intervención (ruta.cortar ejecutada por el sistema)",
    !!corte && dCorte?.decidido_por === "sistema" && !dCorte.rechazada && (mCorte?.fase === "ida" || mCorte?.fase === "escena"),
    [
      corte ? `${corte.id}: ${corte.unidad} (${corte.central}) ${corte.rol}, ${corte.motivo.slice(0, 120)}` : "sin propuesta de corte",
      dCorte ? `decisión ${dCorte.resultado}, decidido_por=${dCorte.decidido_por}` : "sin decisión",
      mCorte ? `${mCorte.id}: fase=${mCorte.fase}` : "",
    ],
  );

  // ─── B. Cambiar dentro de la ventana ──────────────────────────────────────
  console.log("\nB. Cambiar dentro de la ventana: se ejecuta la versión cambiada");
  const b = await abrir("providencia");
  if (!b.cercana) {
    r.registrar("Hay una propuesta que cambiar", false, [`HTTP ${b.res.estado}: ${JSON.stringify(b.res.datos).slice(0, 200)}`]);
  } else {
    const p = b.cercana;
    // Las alternativas crecen cuando llega el plan táctico (sus puntos): se espera, sin pasar de
    // los últimos 4 s de la ventana.
    let alt = await pedir("GET", `/api/incidentes/${b.incId}/alternativas?central=${p.central}&propuesta=${p.id}`);
    let otra: any;
    while (alt.estado === 200) {
      const opciones: any[] = alt.datos?.opciones ?? [];
      otra = opciones.find((o) => o.unidad !== alt.datos?.original?.unidad) ?? opciones.find((o) => o.punto !== alt.datos?.original?.punto);
      if (otra || !p.vence_en || Date.parse(p.vence_en) - Date.now() < 4000) break;
      await esperar(1000);
      alt = await pedir("GET", `/api/incidentes/${b.incId}/alternativas?central=${p.central}&propuesta=${p.id}`);
    }
    const opciones: any[] = alt.datos?.opciones ?? [];
    r.registrar("GET .../alternativas trae otras unidades y puntos con el margen recalculado", alt.estado === 200 && !!otra, [
      `HTTP ${alt.estado}: ${alt.datos?.unidades?.length ?? 0} unidades, ${alt.datos?.puntos?.length ?? 0} puntos, ${opciones.length} opciones`,
      otra ? `elegida: ${otra.unidad} → ${otra.punto}, llega en ${otra.eta_unidad_s} s (${otra.eta_fuente})` : JSON.stringify(alt.datos).slice(0, 200),
    ]);
    if (otra) {
      const quedan = p.vence_en ? (Date.parse(p.vence_en) - Date.now()) / 1000 : NaN;
      const d = await pedir("POST", `/api/centrales/${p.central}/propuestas/${p.id}/decision`, {
        resultado: "cambiada",
        operador: OPERADOR,
        alternativa: { unidad: otra.unidad, punto: otra.punto },
      });
      r.registrar("Cambiar dentro de la ventana registra la versión cambiada", d.estado === 200 && d.datos?.cambio_a?.unidad === otra.unidad, [
        `quedaban ${quedan.toFixed(1)} s; HTTP ${d.estado}: resultado=${d.datos?.resultado}, cambio_a=${JSON.stringify(d.datos?.cambio_a ?? d.datos)}`.slice(0, 300),
      ]);
      const mOtra = await enMision(otra.unidad);
      // La original puede salir por otro incidente de esta prueba: su fase es solo evidencia.
      const mOriginal = otra.unidad !== p.unidad ? await movil(p.unidad) : undefined;
      r.registrar("Se ejecuta la versión cambiada: sale la unidad elegida", mOtra?.fase === "ida" || mOtra?.fase === "escena", [
        `${mOtra?.id}: fase=${mOtra?.fase}`,
        mOriginal ? `${mOriginal.id} (la propuesta): fase=${mOriginal.fase}` : "mismo móvil, otro punto",
      ]);
      const vB = await vista(b.incId);
      const sistema = vB.decisiones.filter((x) => x.propuesta_id === p.id && x.decidido_por === "sistema");
      r.registrar("El sistema no la vuelve a ejecutar al vencer la ventana", sistema.length === 0, [`decisiones del sistema sobre ${p.id}: ${sistema.length}`]);

      // D. La cuenta del operador: la ve su central, no otra.
      const propia = await caso(b.incId, p.central);
      const otraCentral = p.central === "carabineros" ? "municipal-13114" : "carabineros";
      const [ajenaCaso, ajenaVista, ajenaEventos] = await Promise.all([
        caso(b.incId, otraCentral),
        vista(b.incId, otraCentral),
        pedir("GET", `/api/incidentes/${b.incId}/eventos?desde=0&central=${otraCentral}`).then((x) => x.datos),
      ]);
      const general = await caso(b.incId, "general");
      const ve = (propia?.decisiones ?? []).some((x: any) => x.operador === OPERADOR);
      const fugas = [
        ...revisarPrivacidad(ajenaCaso, [OPERADOR]).map((h) => `caso: ${h}`),
        ...revisarPrivacidad(ajenaVista, [OPERADOR]).map((h) => `vista: ${h}`),
        ...revisarPrivacidad(ajenaEventos, [OPERADOR]).map((h) => `eventos: ${h}`),
        ...revisarPrivacidad(general, [OPERADOR]).map((h) => `general: ${h}`),
      ];
      r.registrar("La cuenta del operador la ve su central y no otra (ni la vista general)", ve && fugas.length === 0, [
        `${p.central} la ve: ${ve ? "sí" : "no"}; ${otraCentral} y general: ${fugas.length ? fugas.join("; ") : "no la ven"}`,
      ]);
    }
  }

  // ─── C. Frenar dentro de la ventana ───────────────────────────────────────
  console.log("\nC. Frenar dentro de la ventana: no se ejecuta ni se vuelve a proponer");
  const c = await abrir("dehesa");
  if (!c.cercana) {
    r.registrar("Hay una propuesta que frenar", false, [`HTTP ${c.res.estado}: ${JSON.stringify(c.res.datos).slice(0, 200)}`]);
  } else {
    const p = c.cercana;
    const quedan = p.vence_en ? (Date.parse(p.vence_en) - Date.now()) / 1000 : NaN;
    const d = await pedir("POST", `/api/centrales/${p.central}/propuestas/${p.id}/decision`, {
      resultado: "frenada",
      operador: OPERADOR,
      cambio: "La unidad está atendiendo otro procedimiento",
    });
    r.registrar("Frenar con motivo dentro de la ventana", d.estado === 200 && d.datos?.rechazada === true, [
      `quedaban ${quedan.toFixed(1)} s; HTTP ${d.estado}: resultado=${d.datos?.resultado}, rechazada=${d.datos?.rechazada}, motivo=${d.datos?.cambio}`,
    ]);
    // Se espera más que la ventana: el sistema no la ejecuta y el replan no la vuelve a proponer.
    await esperar((VETO_S + 5) * 1000);
    const vC = await vista(c.incId);
    const decisiones = vC.decisiones.filter((x) => x.propuesta_id === p.id);
    const m = await movil(p.unidad);
    // Si el móvil salió, que sea por otro incidente de esta prueba y no por este.
    const otras = m?.fase === "ida" ? await misionesDe(p.unidad, c.incId) : [];
    r.registrar(
      "No se ejecuta: el sistema no decide y el móvil no sale por este caso",
      decisiones.every((x) => x.decidido_por !== "sistema") && (m?.fase !== "ida" || otras.length > 0),
      [
        `decisiones sobre ${p.id}: ${decisiones.map((x) => `${x.resultado}/${x.decidido_por}`).join(", ")}`,
        `${m?.id}: fase=${m?.fase}${otras.length ? ` (por ${otras.join(", ")})` : ""}`,
      ],
    );
    const casoC = await caso(c.incId);
    const avisosC = (casoC?.avisos ?? []).filter((x: any) => x.propuesta_id === p.id);
    r.registrar("Frenar no arma aviso", avisosC.length === 0, [`avisos de ${p.id}: ${avisosC.length}`]);
    const repropuesta = vC.propuestas.filter((x) => x.id !== p.id && x.unidad === p.unidad && (x.estado === "pendiente" || x.estado === "confirmada"));
    r.registrar("La unidad frenada no vuelve a proponerse en el replan", repropuesta.length === 0, [
      `propuestas del caso: ${vC.propuestas.map((x) => `${x.unidad ?? "aviso"}:${x.estado}`).join(", ")}`,
    ]);
  }

  // ─── E. CONFIG.autonomia en aprobacion ────────────────────────────────────
  r.registrar(
    "Con CONFIG.autonomia en aprobacion vuelve a esperar al operador",
    false,
    ["No se fuerza por HTTP (CONFIG es código, no una var de wrangler). Lo prueban test/autonomia.test.ts y test/supervisor.test.ts (bun run test)."],
    { aviso: true },
  );

  fin();
}

function fin(): never {
  console.log(r.fallas ? `\n${r.fallas} paso(s) fallaron, ${r.avisos} aviso(s).` : `\nTodo bien${r.avisos ? ` (${r.avisos} aviso(s) a revisar a mano)` : ""}.`);
  process.exit(r.fallas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
