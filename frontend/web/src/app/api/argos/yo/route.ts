// Solo para `next dev` (ver src/argos/local.ts). En Cloudflare lo atiende worker.ts.
import { argosLocal } from "@/argos/local";

export function GET(request: Request) {
  return argosLocal(request);
}
