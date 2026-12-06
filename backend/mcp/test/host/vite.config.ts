import { defineConfig } from "vite";
// Solo para probar el panel en local: `bun run host` (con `bun run dev` corriendo).
export default defineConfig({ root: __dirname, server: { port: 5174 } });
