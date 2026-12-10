// Solo para `next dev` (ver src/argos/local.ts). En Cloudflare lo atiende worker.ts. Esta ruta
// dinámica gana a los rewrites porque next.config.ts los pone en `fallback`.
import { argosLocal } from "@/argos/local";

export function POST(request: Request) {
  return argosLocal(request);
}
