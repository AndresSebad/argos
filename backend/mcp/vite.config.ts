import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// El panel se entrega como un único HTML (JS y CSS en línea): el host lo pide con
// resources/read y lo muestra en un iframe sin acceso a otros orígenes.
export default defineConfig({
  root: "ui",
  plugins: [viteSingleFile()],
  build: {
    outDir: "../dist-ui",
    emptyOutDir: true,
    rollupOptions: { input: "ui/panel.html" },
  },
});
