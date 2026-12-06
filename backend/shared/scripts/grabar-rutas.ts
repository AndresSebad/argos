// Graba como fixtures las respuestas de Mapbox que el motor táctico pedirá en los escenarios
// (D20, issue #16). Con las fixtures, la demo corre sin red (RUTAS_PROVEEDOR=fixtures).
//
//   bun run rutas:grabar                         # escenarios del replay (backend/agents/data/escenarios;
//                                                # el principal es el del MCP, #50)
//   bun run rutas:grabar -- ruta/a/escenario.json
//   bun run rutas:grabar -- --todo               # vuelve a pedir también las que ya están
//
// Token: MAPBOX_TOKEN del entorno o, si no está, el público (pk.) de backend/mcp/wrangler.jsonc.
// Escribe tactico/fixtures/rutas/<clave>.json y regenera tactico/fixtures/rutas/index.ts.
// Qué se graba: tactico/rutas/grabaciones.ts (GRABACIONES).

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { claveDe, clienteSobre, transporteMapbox, type FixtureRuta, type Transporte } from "../tactico/rutas/cliente";
import { GRABACIONES, type EscenarioGrabable } from "../tactico/rutas/grabaciones";
import type { Peticion } from "../tactico/rutas/clave";
import { canonica } from "../tactico/rutas/clave";
import { ESCENARIOS_EMPAQUETADOS } from "../../agents/data/escenarios/index";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const FIXTURES = resolve(AQUI, "../tactico/fixtures/rutas");
const WRANGLER_MCP = resolve(AQUI, "../../mcp/wrangler.jsonc");

function token(): string {
  if (process.env.MAPBOX_TOKEN) return process.env.MAPBOX_TOKEN;
  const texto = existsSync(WRANGLER_MCP) ? readFileSync(WRANGLER_MCP, "utf8") : "";
  const m = /"MAPBOX_TOKEN"\s*:\s*"(pk\.[^"]+)"/.exec(texto);
  if (!m) throw new Error("Falta MAPBOX_TOKEN (entorno o vars de backend/mcp/wrangler.jsonc).");
  return m[1];
}

const args = process.argv.slice(2);
const todo = args.includes("--todo");
const rutas = args.filter((a) => !a.startsWith("--"));
const escenarios: EscenarioGrabable[] = rutas.length
  ? rutas.map((r) => JSON.parse(readFileSync(resolve(process.cwd(), r), "utf8")) as EscenarioGrabable)
  : Object.keys(ESCENARIOS_EMPAQUETADOS)
      .sort()
      .map((id) => ESCENARIOS_EMPAQUETADOS[id] as EscenarioGrabable);

const cuenta = { grabadas: 0, ya_estaban: 0, fallidas: 0 };

/** Pide a Mapbox de a pocas y reintenta un 429 (la Matrix API acepta 60 por minuto). */
function limitado(base: Transporte, concurrencia = 4): Transporte {
  let activos = 0;
  const espera: (() => void)[] = [];
  const turno = () =>
    new Promise<void>((ok) => {
      if (activos < concurrencia) {
        activos += 1;
        ok();
      } else espera.push(() => ok());
    });
  const soltar = () => {
    const sig = espera.shift();
    if (sig) sig();
    else activos -= 1;
  };
  return {
    proveedor: base.proveedor,
    async pedir(p: Peticion) {
      await turno();
      try {
        for (let intento = 0; ; intento++) {
          const r = await base.pedir(p);
          if (r.ok || !r.mensaje.includes(" 429 ") || intento >= 4) return r;
          await new Promise((ok) => setTimeout(ok, 15_000));
        }
      } finally {
        soltar();
      }
    },
  };
}

/** Lee del disco si ya está (salvo --todo); si no, pide a Mapbox y guarda. */
function grabador(mapbox: Transporte): Transporte {
  return {
    proveedor: "grabar",
    async pedir(p: Peticion) {
      const clave = claveDe(p);
      const archivo = join(FIXTURES, `${clave}.json`);
      if (!todo && existsSync(archivo)) {
        cuenta.ya_estaban += 1;
        return { ok: true, respuesta: (JSON.parse(readFileSync(archivo, "utf8")) as FixtureRuta).respuesta };
      }
      const r = await mapbox.pedir(p);
      if (!r.ok) {
        cuenta.fallidas += 1;
        return r;
      }
      const f: FixtureRuta = { clave, peticion: canonica(p), grabado_en: new Date().toISOString(), respuesta: r.respuesta };
      writeFileSync(archivo, `${JSON.stringify(f)}\n`);
      cuenta.grabadas += 1;
      return r;
    },
  };
}

/** Regenera index.ts con todas las fixtures del directorio (orden estable). */
function regenerarIndice(): number {
  const lista = readdirSync(FIXTURES)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const nombre = (i: number) => `f${i}`;
  const lineas = [
    "// Generado por bun run rutas:grabar. No editar a mano.",
    "// Respuestas de Mapbox grabadas (D20). © Mapbox, © OpenStreetMap.",
    "",
    'import type { FixtureRuta } from "../../rutas/cliente";',
    ...lista.map((f, i) => `import ${nombre(i)} from "./${f}";`),
    "",
    "export const FIXTURES_RUTAS: Record<string, FixtureRuta> = {",
    ...lista.map((f, i) => `  "${basename(f, ".json")}": ${nombre(i)} as unknown as FixtureRuta,`),
    "};",
    "",
  ];
  writeFileSync(join(FIXTURES, "index.ts"), lineas.join("\n"));
  return lista.length;
}

const cliente = clienteSobre(grabador(limitado(transporteMapbox({ token: token(), proveedor: "grabar" }))));
const errores = new Set<string>();
for (const escenario of escenarios) {
  console.log(`Escenario ${escenario.id ?? "(sin id)"}`);
  for (const g of GRABACIONES) {
    const antes = { ...cuenta };
    const e = await g.correr(cliente, escenario);
    e.forEach((x) => errores.add(x));
    console.log(
      `  ${g.nombre}: ${cuenta.grabadas - antes.grabadas} grabadas, ${cuenta.ya_estaban - antes.ya_estaban} ya estaban, ${cuenta.fallidas - antes.fallidas} fallidas`,
    );
  }
}
const total = regenerarIndice();
console.log(`Fixtures: ${total} en ${FIXTURES}. Grabadas ${cuenta.grabadas}, ya estaban ${cuenta.ya_estaban}, fallidas ${cuenta.fallidas}.`);
for (const e of errores) console.log(`  Error: ${e}`);
if (cuenta.fallidas) process.exitCode = 1;
