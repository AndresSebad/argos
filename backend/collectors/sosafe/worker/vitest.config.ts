import { defineConfig } from "vitest/config";

// Lógica pura en Node: grilla, cliente de la API, dedup y descifrado. El Durable Object y el
// router son delgados y llaman a estos módulos (ver README). La D1 y el fetch se stubean.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: ["**/node_modules/**"],
  },
});
