// Prueba de punta a punta del mundo vivo y el crimen por llamada (D22, D28, D29, D30; #38, #39).
//
//   bun run dev -- --var MODO_DIOS_CLAVE:e2e-dios   # en otra terminal (:8790)
//   bun run e2e:mundo
//
// Variables: AGENTS_URL (por defecto http://localhost:8790), MODO_DIOS_CLAVE (por defecto e2e-dios).
//
// Qué revisa, con evidencia de las rutas HTTP:
//  1. /api/mundo/estado: los móviles se mueven (dos lecturas a horas distintas cambian).
//  2. POST /voz/crimen con un CrimenLlamada en Kennedy con Manquehue, con arma.
//  3. En < 15 s: incidente con rutas probables, la patrulla más cercana en la bandeja de su
//     central y Carabineros sumado.
//  4. La central dueña confirma: el móvil pasa a "ida".
//  5. Corrección (versión 2, "eran tres"): actualiza el mismo incidente.
//  6. /api/mundo/estado no trae la ruta real; /api/mundo/dios con clave sí (sin clave, 401).

const BASE = (process.env.AGENTS_URL ?? "http://localhost:8790").replace(/\/+$/, "");
const CLAVE_DIOS = process.env.MODO_DIOS_CLAVE ?? "e2e-dios";
const PLAZO_MS = 15_000;

interface Movil {
  id: string;
  central: string;
  lat: number;
  lon: number;
  fase: string;
  estado: string;
}
interface Propuesta {
  id: string;
  central: string;
  unidad: string | null;
  estado: string;
  motivo: string;
  incidente_id: string;
}

let fallas = 0;
function registrar(paso: string, ok: boolean, evidencia: string[]): void {
  if (!ok) fallas++;
  console.log(`${ok ? "OK   " : "FALLA"} ${paso}`);
  for (const e of evidencia) console.log(`      ${e}`);
}

async function pedir<T = any>(metodo: "GET" | "POST", ruta: string, cuerpo?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { ...(cuerpo === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await res.text();
  let datos: unknown = texto;
  try {
    datos = JSON.parse(texto);
  } catch {}
  return { estado: res.status, datos: datos as T };
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const salud = await pedir("GET", "/health").catch(() => null);
  if (!salud || salud.estado !== 200) {
    console.error(`No responde ${BASE}/health. Corre "bun run dev" primero.`);
    process.exit(2);
  }

  // ─── 1. Móviles en movimiento ─────────────────────────────────────────────
  const e1 = await pedir<{ moviles: Movil[] }>("GET", "/api/mundo/estado");
  await esperar(4000);
  const e2 = await pedir<{ moviles: Movil[] }>("GET", "/api/mundo/estado");
  const antes = new Map(e1.datos.moviles.map((m) => [m.id, m]));
  const movidos = e2.datos.moviles.filter((m) => {
    const a = antes.get(m.id);
    return a && (a.lat !== m.lat || a.lon !== m.lon);
  });
  registrar("Los móviles del mundo vivo se mueven", e1.estado === 200 && movidos.length > 0, [
    `${e1.datos.moviles.length} móviles; ${movidos.length} cambiaron de posición en 4 s`,
    ...movidos.slice(0, 2).map((m) => `${m.id}: ${antes.get(m.id)!.lat},${antes.get(m.id)!.lon} → ${m.lat},${m.lon} (${m.fase})`),
  ]);

  // ─── 2. Crimen por llamada ────────────────────────────────────────────────
  const conv = `conv_e2e_${Date.now()}`;
  const ahora = new Date().toISOString();
  const crimen = {
    id: `LLA-${conv}`,
    conversation_id: conv,
    recibido_en: ahora,
    actualizado_en: ahora,
    version: 1,
    tipo: "portonazo",
    categoria: "Robo violento de vehículo motorizado",
    gravedad: 10,
    lugar: { texto: "Kennedy con Manquehue", nombre: "Av. Kennedy con Manquehue", comuna: "Las Condes", lat: -33.398, lon: -70.571, precision: "esquina" },
    huida: "por Kennedy hacia el poniente",
    vehiculo: "sedán gris",
    personas: 2,
    arma: "si",
    descripcion: "Le quitaron el auto con un arma y huyeron por Kennedy.",
    fuente: "Llamada a la central (agente de voz ElevenLabs)",
    simulado: true,
  };
  const t0 = Date.now();
  const r1 = await pedir("POST", "/voz/crimen", crimen);
  registrar("POST /voz/crimen abre el crimen", r1.estado === 200 && r1.datos.estado === "nuevo" && !!r1.datos.incidente_id, [
    `HTTP ${r1.estado} en ${((Date.now() - t0) / 1000).toFixed(1)} s: estado=${r1.datos.estado}, incidente=${r1.datos.incidente_id}, propuesta_cercana=${r1.datos.propuesta_cercana}`,
    `texto: ${r1.datos.texto}`,
  ]);
  const incId: string = r1.datos.incidente_id;

  // ─── 3. Incidente con rutas, patrulla más cercana y Carabineros ──────────
  let exp: any = null;
  let cercana: Propuesta | undefined;
  let enBandeja = false;
  while (Date.now() - t0 < PLAZO_MS) {
    exp = (await pedir("GET", `/api/incidentes/${incId}`)).datos;
    const rutas = exp?.prediccion?.rutas ?? [];
    const centrales: string[] = (exp?.incidente?.centrales ?? []).map((c: any) => c.central);
    cercana = (exp?.propuestas ?? []).find((p: Propuesta) => p.id === r1.datos.propuesta_cercana);
    if (cercana) {
      const b = await pedir<Propuesta[]>("GET", `/api/centrales/${cercana.central}/bandeja`);
      enBandeja = b.datos.some((p) => p.id === cercana!.id);
    }
    if (rutas.length && enBandeja && centrales.includes("carabineros")) break;
    await esperar(500);
  }
  const seg = ((Date.now() - t0) / 1000).toFixed(1);
  const rutas = exp?.prediccion?.rutas ?? [];
  const centrales: string[] = (exp?.incidente?.centrales ?? []).map((c: any) => c.central);
  registrar(`Incidente con rutas probables (${seg} s)`, rutas.length > 0, [
    `${rutas.length} rutas: ${rutas.map((r: any) => `${r.id} p=${r.probabilidad}`).join(", ")}`,
    `fuente tiempos: ${exp?.plan?.fuente_tiempos ?? "sin plan"}`,
  ]);
  registrar("Patrulla más cercana en la bandeja de la central dueña", !!cercana && enBandeja && cercana.estado === "pendiente", [
    cercana ? `${cercana.id}: ${cercana.unidad} → ${cercana.central} (${cercana.estado})` : "sin propuesta",
    cercana ? `motivo: ${cercana.motivo}` : "",
  ]);
  registrar("Carabineros sumado", centrales.includes("carabineros"), [`centrales: ${centrales.join(", ")}`]);
  registrar("Todo dentro de 15 s", Date.now() - t0 < PLAZO_MS, [`${seg} s`]);

  // ─── 4. Confirmar: el móvil pasa a ida ────────────────────────────────────
  if (cercana) {
    const d = await pedir("POST", `/api/centrales/${cercana.central}/propuestas/${cercana.id}/decision`, {
      resultado: "confirmada",
      operador: "operador-e2e",
    });
    const est = await pedir<{ moviles: Movil[] }>("GET", "/api/mundo/estado");
    const m = est.datos.moviles.find((x) => x.id === cercana!.unidad);
    registrar("La central dueña confirma y el móvil pasa a ida", d.estado === 200 && m?.fase === "ida", [
      `decision HTTP ${d.estado}: ${d.datos?.resultado ?? JSON.stringify(d.datos)}`,
      `${m?.id}: fase=${m?.fase}, estado=${m?.estado}`,
    ]);
  } else {
    registrar("La central dueña confirma y el móvil pasa a ida", false, ["no hubo propuesta que confirmar"]);
  }

  // ─── 5. Corrección ────────────────────────────────────────────────────────
  const v2 = { ...crimen, version: 2, actualizado_en: new Date().toISOString(), personas: 3, descripcion: "Corrección: eran tres." };
  const r2 = await pedir("POST", "/voz/crimen", v2);
  const exp2 = (await pedir("GET", `/api/incidentes/${incId}`)).datos;
  const senales = (exp2?.senales ?? []).filter((s: any) => s.fuente_raiz === crimen.id);
  registrar("La corrección (versión 2) actualiza el mismo incidente", r2.estado === 200 && r2.datos.estado === "correccion" && r2.datos.incidente_id === incId, [
    `HTTP ${r2.estado}: estado=${r2.datos.estado}, incidente=${r2.datos.incidente_id}`,
    `señales de la llamada en el incidente: ${senales.length}; ocupantes en la última=${senales.at(-1)?.datos?.ocupantes ?? "?"}`,
  ]);
  const rep = await pedir("POST", "/voz/crimen", v2);
  registrar("Una versión repetida se ignora", rep.datos.estado === "ignorado", [`estado=${rep.datos.estado}`]);

  // ─── 6. La verdad no sale; el modo dios sí ────────────────────────────────
  const pub = await pedir("GET", "/api/mundo/estado");
  const textoPub = JSON.stringify(pub.datos);
  const filtra = /"(huida|linea|ruta_inicial|ruta_final|posicion_ahora)"/.test(textoPub);
  registrar("/api/mundo/estado no trae la ruta real", pub.estado === 200 && !filtra, [
    `claves de la verdad en la respuesta: ${filtra ? "sí" : "no"}; incidentes abiertos: ${pub.datos.incidentes?.length}`,
  ]);
  const sin = await pedir("GET", "/api/mundo/dios", undefined, { "x-modo-dios": "otra" });
  const con = await pedir("GET", "/api/mundo/dios", undefined, { "x-modo-dios": CLAVE_DIOS });
  const verdad = (con.datos?.crimenes ?? []).find((c: any) => c.crimen_id === crimen.id);
  registrar("/api/mundo/dios con clave trae la ruta real", sin.estado === 401 && con.estado === 200 && !!verdad?.huida?.linea?.length, [
    `sin clave: HTTP ${sin.estado}; con clave: HTTP ${con.estado}`,
    verdad?.huida
      ? `huida: ${verdad.huida.ruta_inicial} → ${verdad.huida.ruta_final}, ${verdad.huida.largo_m} m, ${verdad.huida.linea.length} puntos`
      : "sin huida",
  ]);

  console.log(fallas ? `\n${fallas} paso(s) fallaron.` : "\nTodo bien.");
  process.exit(fallas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
