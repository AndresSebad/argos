import { fileURLToPath } from "node:url";
import { transformWithOxc } from "vite";
import { defineConfig } from "vitest/config";

// Pruebas en Node, con bindings sustituidos para los agentes. También corren las pruebas
// del motor táctico compartido (../shared/tactico), que no tiene node_modules propio.
export default defineConfig({
  plugins: [{
    name: "decoradores-de-agentes-en-node",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes("/src/agentes/") || !code.includes("@callable(")) return;
      return transformWithOxc(code, id, { tsconfig: { compilerOptions: { experimentalDecorators: true } } });
    },
  }],
  resolve: {
    alias: [{ find: /^vitest$/, replacement: fileURLToPath(new URL("./node_modules/vitest/dist/index.js", import.meta.url)) }],
  },
  test: {
    environment: "node",
    dir: "..",
    include: ["agents/test/**/*.test.ts", "shared/**/*.test.ts"],
    exclude: ["**/node_modules/**"],
    passWithNoTests: true,
    setupFiles: [fileURLToPath(new URL("./test/setup.ts", import.meta.url))],
  },
});
