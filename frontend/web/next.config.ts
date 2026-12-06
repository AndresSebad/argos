import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const API_URL = process.env.API_URL ?? "http://localhost:8080";
// hack-agents en local (`wrangler dev --port 8796` en backend/agents) o el servidor falso de
// scripts/agentes-falsos.ts, que responde lo mismo con los fixtures de fixtures/argos.
const ARGOS_AGENTS_URL = process.env.ARGOS_AGENTS_URL ?? "http://localhost:8796";

export default function nextConfig(phase: string): NextConfig {
  return {
    // Argos ocupa toda la pantalla: el indicador de dev tapa el panel.
    devIndicators: false,
    turbopack: {
      rules: {
        "*.css": {
          loaders: ["@tailwindcss/turbopack"],
          as: "*.css",
        },
      },
    },
    // Solo en `next dev`. En Cloudflare, worker.ts atiende /api/argos/* (hack-agents y la D1 de
    // SoSafe) y envía el resto de /api/* al Worker de la API. En dev, las rutas de Next de
    // /api/argos/{sosafe,yo} y de la decisión (src/app/api/argos) van antes: los rewrites están en
    // `fallback`, que se evalúa después de las rutas dinámicas.
    async rewrites() {
      if (phase !== PHASE_DEVELOPMENT_SERVER) return [];
      return {
        beforeFiles: [],
        afterFiles: [],
        fallback: [
          { source: "/api/argos/:path*", destination: `${ARGOS_AGENTS_URL}/api/:path*` },
          { source: "/api/:path*", destination: `${API_URL}/api/:path*` },
        ],
      };
    },
  };
}
