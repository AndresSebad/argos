// Graba como fixtures (D20) lo que proponer_respuesta pide a Mapbox en el escenario del MCP:
// la ruta por calle de cada tramo del corredor, la matriz de cada unidad a los puntos de
// intercepción y las isócronas de 1 a 4 min desde cada lugar. Con eso la tool corre sin red.
//
//   bun run rutas:grabar            (desde backend/mcp)
//   bun run rutas:grabar -- --todo  (vuelve a pedir también las que ya están)
//
// Token: MAPBOX_TOKEN del entorno o el público (pk.) de wrangler.jsonc. Escribe en
// backend/shared/tactico/fixtures/rutas y regenera su index.ts (mismo formato que el script
// del motor).

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonica, claveDe, clienteSobre, transporteMapbox, type FixtureRuta, type Peticion, type Transporte } from "../../shared/tactico";
import { proponer } from "../src/durante";
import { CORREDORES, LUGARES } from "../src/escenario";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const FIXTURES = resolve(AQUI, "../../shared/tactico/fixtures/rutas");
const WRANGLER = resolve(AQUI, "../wrangler.jsonc");
const todo = process.argv.includes("--todo");

function token(): string {
  if (process.env.MAPBOX_TOKEN) return process.env.MAPBOX_TOKEN;
  const m = /"MAPBOX_TOKEN"\s*:\s*"(pk\.[^"]+)"/.exec(readFileSync(WRANGLER, "utf8"));
  if (!m) throw new Error("Falta MAPBOX_TOKEN (entorno o vars de wrangler.jsonc).");
  return m[1];
}

const cuenta = { grabadas: 0, ya_estaban: 0, fallidas: 0 };
const errores = new Set<string>();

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
      let r = await mapbox.pedir(p);
      // La Matrix API acepta 60 por minuto: ante un 429, espera y reintenta.
      for (let intento = 0; !r.ok && r.mensaje.includes(" 429 ") && intento < 4; intento++) {
        await new Promise((ok) => setTimeout(ok, 15_000));
        r = await mapbox.pedir(p);
      }
      if (!r.ok) {
        cuenta.fallidas += 1;
        errores.add(r.mensaje);
        return r;
      }
      const f: FixtureRuta = { clave, peticion: canonica(p), grabado_en: new Date().toISOString(), respuesta: r.respuesta };
      writeFileSync(archivo, `${JSON.stringify(f)}\n`);
      cuenta.grabadas += 1;
      return r;
    },
  };
}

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

const cliente = clienteSobre(grabador(transporteMapbox({ token: token(), proveedor: "grabar" })));
for (const l of LUGARES) {
  // Sin huida: la unidad que llega antes al lugar.
  for (const arma of ["si", "no"] as const) await proponer({ tipo: "grabación", lugar: l.id, arma, categoria: "HURTOS" }, { cliente });
  // Con huida por cada corredor: ruta por calle, puntos y matriz de cada unidad.
  for (const c of CORREDORES) {
    for (const arma of ["si", "no", "no_se_sabe"] as const) await proponer({ tipo: "grabación", lugar: l.id, huida: c.alias[0], arma }, { cliente });
  }
  // Zona de búsqueda desde el lugar (#20).
  const r = await cliente.isocronas([l.lng, l.lat], [1, 2, 3, 4]);
  if (!r.ok) errores.add(r.mensaje);
}
const total = regenerarIndice();
console.log(`Fixtures: ${total}. Grabadas ${cuenta.grabadas}, ya estaban ${cuenta.ya_estaban}, fallidas ${cuenta.fallidas}.`);
for (const e of errores) console.log(`  Error: ${e}`);
if (cuenta.fallidas) process.exitCode = 1;
