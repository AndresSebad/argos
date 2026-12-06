// Borra los casos cerrados SIMULADOS de hechos_cerrados (#31, T17), para dejar la demo como al
// principio. Los casos reales (simulada = 0) no se tocan, ni la tabla `hechos` de ingest.
//
//   bun run casos:borrar-simulados             D1 local de hack-agents y de hack-mcp
//   bun run casos:borrar-simulados --remote    D1 "leystop" desplegada
//   bun run casos:borrar-simulados --preview   D1 "leystop-preview"
//
// En local cada Worker guarda su propia D1 (.wrangler/ de su carpeta): por eso se borra en las dos.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SQL_CREAR_HECHOS_CERRADOS } from "../src/incidente/hechos";

const args = process.argv.slice(2);
const remoto = args.includes("--remote") || args.includes("--preview");
const preview = args.includes("--preview");

// Se crea la tabla si falta, para que el DELETE no falle cuando nadie ha cerrado un caso.
const sql = `${SQL_CREAR_HECHOS_CERRADOS.replace(/\s+/g, " ")}; DELETE FROM hechos_cerrados WHERE simulada = 1;`;

const carpetas = remoto ? ["."] : [".", "../mcp"];
for (const carpeta of carpetas) {
  const cmd = ["bunx", "wrangler", "d1", "execute", "DB", remoto ? "--remote" : "--local", "--command", sql];
  if (preview) cmd.push("--env", "preview");
  console.log(`→ ${remoto ? (preview ? "D1 preview" : "D1 desplegada") : `D1 local de ${carpeta === "." ? "hack-agents" : "hack-mcp"}`}`);
  const p = spawnSync(cmd[0], cmd.slice(1), { cwd: fileURLToPath(new URL(`../${carpeta}`, import.meta.url)), stdio: "inherit" });
  if (p.status !== 0) process.exit(p.status ?? 1);
}
console.log("Listo: se borraron los casos cerrados simulados. Los reales siguen.");
