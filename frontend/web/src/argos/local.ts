// Solo para `next dev`: el mismo manejador de worker.ts (src/argos/servidor.ts) con argos-agents por
// HTTP en ARGOS_AGENTS_URL en vez del service binding. Lo usan las rutas de Next de /yo y de la
// decisión, para que en local el operador también lo ponga el servidor (ARGOS_LOCAL=1) y nunca el
// cuerpo. En Cloudflare worker.ts atiende /api/argos/* antes de llegar a Next.

import { type EnvArgos, manejarArgos } from "./servidor.ts";

const AGENTES_LOCAL = process.env.ARGOS_AGENTS_URL ?? "http://localhost:8796";

const envLocal: EnvArgos = {
  AGENTS: {
    async fetch(req) {
      const u = new URL(req.url);
      const cuerpo = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
      return fetch(`${AGENTES_LOCAL}${u.pathname}${u.search}`, { method: req.method, headers: req.headers, body: cuerpo });
    },
  },
};

export async function argosLocal(request: Request): Promise<Response> {
  return (await manejarArgos(request, envLocal)) ?? Response.json({ error: "No existe." }, { status: 404 });
}
