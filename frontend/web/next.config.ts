import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const API_URL = process.env.API_URL ?? "http://localhost:8080";

export default function nextConfig(phase: string): NextConfig {
  return {
    // La sala ocupa toda la pantalla: el indicador de dev tapa la línea de tiempo
    devIndicators: false,
    turbopack: {
      rules: {
        "*.css": {
          loaders: ["@tailwindcss/turbopack"],
          as: "*.css",
        },
      },
    },
    // Solo en `next dev`. En Cloudflare, worker.ts envía /api/* al Worker de la API.
    async rewrites() {
      if (phase !== PHASE_DEVELOPMENT_SERVER) return [];
      return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
    },
  };
}
