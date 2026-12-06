// Graba la respuesta real de cada escenario en fixtures/<id>.json, para que la vitrina funcione
// sin servidor: `bun run vitrina:grabar [url]` (por defecto, producción; sus datos son públicos).
import { writeFile } from "node:fs/promises";
import { ESCENARIOS, rpc, URL_PRODUCCION } from "./escenarios";

const url = process.argv[2] ?? URL_PRODUCCION;
for (const e of ESCENARIOS) {
  const resultado = await rpc(url, "tools/call", { name: e.tool, arguments: e.argumentos });
  const archivo = new URL(`./fixtures/${e.id}.json`, import.meta.url);
  const grabado = { grabado_en: new Date().toISOString(), desde: url, tool: e.tool, argumentos: e.argumentos, resultado };
  await writeFile(archivo, JSON.stringify(grabado, null, 2) + "\n");
  console.log(`ok  ${e.id}: ${e.tool} ${resultado.isError ? "(con error)" : ""}`);
}
