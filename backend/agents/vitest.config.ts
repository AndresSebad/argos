import { defineConfig } from "vitest/config";

// Pruebas de lógica pura en Node. Las clases Agent y Workflow no se prueban aquí:
// son delgadas y llaman a módulos puros (ver README).
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
  },
});
