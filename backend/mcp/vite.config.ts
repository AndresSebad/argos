import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Cada panel se entrega como un único HTML (JS y CSS en línea): el host lo pide con
// resources/read y lo muestra en un iframe sin acceso a otros orígenes. singlefile admite una
// sola entrada por build, así que `build:ui` corre vite una vez por panel (PANEL=...).
const panel = process.env.PANEL ?? "mapa";

export default defineConfig({
  root: "ui",
  plugins: [viteSingleFile()],
  build: {
    outDir: "../dist-ui",
    // Sin vaciar la carpeta: si el archivo desaparece un instante, `wrangler dev` falla al recargar.
    emptyOutDir: false,
    rollupOptions: { input: `ui/${panel}.html` },
  },
});
