import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Pruebas de lógica pura en Node. Las clases Agent y Workflow no se prueban aquí:
// son delgadas y llaman a módulos puros (ver README). También corren las pruebas del motor
// táctico compartido (../shared/tactico), que no tiene node_modules propio.
export default defineConfig({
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
