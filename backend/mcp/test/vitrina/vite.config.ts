import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

// Vitrina: `bun run vitrina`. Sirve los paneles de ui/ desde el código fuente (con recarga en
// caliente) y los muestra como los mostrarían Claude y ChatGPT, en escritorio y móvil.
// No necesita servidor MCP: usa las respuestas grabadas en fixtures/ (`bun run vitrina:grabar`).
const raiz = fileURLToPath(new URL("../..", import.meta.url));

// El servidor reemplaza __MAPBOX_TOKEN__ al servir el recurso; aquí lo hace Vite. El token es
// público (pk.*) y está en wrangler.jsonc.
const wrangler = readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8");
const token = process.env.MAPBOX_TOKEN ?? wrangler.match(/"MAPBOX_TOKEN":\s*"([^"]+)"/)?.[1] ?? "";
const tokenMapbox: Plugin = {
  name: "token-mapbox",
  transformIndexHtml: (html) => html.replace("__MAPBOX_TOKEN__", token),
};

export default defineConfig({
  root: raiz,
  // Igual que vite.config.ts: mapbox-gl llega por <script> desde su CDN.
  resolve: {
    alias: [{ find: /^mapbox-gl$/, replacement: fileURLToPath(new URL("../../ui/lib/mapbox-global.ts", import.meta.url)) }],
  },
  plugins: [tokenMapbox],
  server: { port: 5175, open: "/test/vitrina/" },
});
