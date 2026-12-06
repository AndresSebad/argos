// Graba el plan del turno del mundo vivo (#30): corre plan_despliegue en hack-mcp y guarda su
// salida en data/planes/las-condes-vitacura.json, con el período fijo. Así la demo no cambia
// cuando llega la próxima semana de Ley STOP. Solo lee: no despacha nada.
//
//   bun scripts/grabar-plan.ts                 # contra hack-mcp de producción
//   MCP_URL=http://localhost:8787/mcp bun scripts/grabar-plan.ts
//
// Tres llamadas, las mismas que haría el director de seguridad en el chat:
// - Carabineros reparte sus móviles entre las comunas (nivel comuna).
// - Cada central municipal (y Carabineros dentro de la comuna que le tocó) reparte entre las
//   unidades vecinales de la comuna.
// `personas` es la cantidad de móviles de la flota del mundo vivo (src/mundo/flota.ts).

import { writeFileSync } from "node:fs";
import { FLOTA } from "../src/mundo/flota";
import type { PlanDespliegue, SalidaPlan } from "../src/mundo/plan";

const MCP_URL = process.env.MCP_URL ?? "https://hack-mcp.andres-seba-ai.workers.dev/mcp";
const DESTINO = new URL("../data/planes/las-condes-vitacura.json", import.meta.url);

const COMUNAS = [
  { codigo: "13114", nombre: "las condes", central: "municipal-13114" },
  { codigo: "13132", nombre: "vitacura", central: "municipal-13132" },
] as const;

async function llamar(nombre: string, argumentos: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await fetch(MCP_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: nombre, arguments: argumentos } }),
  });
  if (!r.ok) throw new Error(`${nombre}: HTTP ${r.status}`);
  const texto = await r.text();
  const linea = texto.split("\n").find((l) => l.startsWith("data: "));
  const cuerpo = JSON.parse(linea ? linea.slice(6) : texto);
  if (cuerpo.error || cuerpo.result?.isError) throw new Error(`${nombre}: ${JSON.stringify(cuerpo.error ?? cuerpo.result)}`);
  return cuerpo.result.structuredContent ?? JSON.parse(cuerpo.result.content[0].text);
}

/** Solo lo que usa posicionesIniciales, más la fuente: sin redondeos propios. */
function recortar(argumentos: Record<string, unknown>, s: Record<string, unknown>): SalidaPlan {
  const zonas = s.zonas as SalidaPlan["zonas"];
  return {
    argumentos,
    nivel: s.nivel as string,
    personas: s.personas as number,
    zonas: zonas.map((z) => ({
      id: z.id,
      zona: z.zona,
      casos: z.casos,
      daño: z.daño,
      ...(z.centro ? { centro: z.centro } : {}),
      reparto_actual: z.reparto_actual,
      nuestro_plan: z.nuestro_plan,
    })),
    fuente: s.fuente,
  };
}

const moviles = (central: string) => FLOTA.filter((s) => s.central === central).length;

const catalogo = await llamar("catalogo_datos", {});
const ultima = (catalogo.semanas as { ultima: { id: number; anno: number; numero: number; nombre: string } }).ultima;

const argsCb = { comunas: COMUNAS.map((c) => c.nombre), personas: moviles("carabineros") };
const carabineros = recortar(argsCb, await llamar("plan_despliegue", argsCb));

const comunas: PlanDespliegue["comunas"] = [];
let semanas = 0;
for (const c of COMUNAS) {
  const args = { unidades_vecinales: c.nombre, personas: moviles(c.central) };
  const s = await llamar("plan_despliegue", args);
  semanas = Math.max(semanas, ((s.fuente as { casos?: { semanas?: number } }).casos?.semanas ?? 0));
  comunas.push({ comuna: c.codigo, plan: recortar(args, s) });
}
if (semanas < 1) throw new Error("plan_despliegue no informó semanas con datos");

const desde = ultima.numero - (semanas - 1);
const texto = semanas === 1 ? `semana ${ultima.numero}/${ultima.anno}` : `semanas ${desde} a ${ultima.numero}/${ultima.anno}`;

const plan: PlanDespliegue = {
  id: "plan-las-condes-vitacura",
  nota:
    "Salida de plan_despliegue (hack-mcp) grabada con scripts/grabar-plan.ts. Período fijo: la demo no cambia " +
    "con la próxima semana de Ley STOP. Casos por unidad vecinal ESTIMADOS (ver fuente.reparto). Móviles simulados.",
  grabado_en: new Date().toISOString(),
  periodo: {
    semana_id_desde: ultima.id - (semanas - 1),
    semana_id_hasta: ultima.id,
    texto,
  },
  fuente: `Carabineros de Chile (Ley STOP), ${texto}`,
  carabineros,
  comunas,
  simulada: true,
};

writeFileSync(DESTINO, `${JSON.stringify(plan, null, 2)}\n`);
console.log(`Plan grabado en ${DESTINO.pathname}: ${plan.fuente}`);
