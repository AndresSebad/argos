// argos-agents falso para probar Argos en `next dev` sin levantar el orquestador. Responde las rutas
// que usa la web con los fixtures de fixtures/argos (armados con el contrato Tablero y VistaCaso a
// partir de respuestas reales de argos-agents), con las horas corridas a ahora y las patrullas
// moviéndose. Las decisiones cambian el estado de la propuesta en memoria.
//
//   node scripts/agentes-falsos.ts            # puerto 8796 (el de argos-agents en local)
//   PUERTO=8796 node scripts/agentes-falsos.ts
//
// Todo es simulado. No es la fuente de la demo: la demo usa argos-agents.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const PUERTO = Number(process.env.PUERTO ?? 8796);
const leer = (n: string) => JSON.parse(readFileSync(new URL(`../fixtures/argos/${n}`, import.meta.url), "utf8"));

const tablero = leer("tablero.json");
const casos: Record<string, ReturnType<typeof leer>> = {
  general: leer("caso-general.json"),
  "municipal-13114": leer("caso-municipal-13114.json"),
};
const ciudad = leer("ciudad.json");
const bandejas: { id: string; central: string; incidente_id: string; estado: string }[] = leer("bandejas.json");
const inicio = Date.now();
// Las horas del fixture se corren para que el incidente se haya abierto hace ~2 min.
const corrimiento = inicio - Date.parse(tablero.generado_en);
const decisiones: Record<string, unknown>[] = [];
const estados = new Map<string, string>();

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
function correr<T>(v: T): T {
  if (typeof v === "string" && ISO.test(v)) return new Date(Date.parse(v) + corrimiento).toISOString() as T;
  if (Array.isArray(v)) return v.map(correr) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, correr(x)])) as T;
  return v;
}

/** Cada patrulla da vueltas chicas alrededor de su punto del fixture (~150 m). */
function mover<T extends { id: string; lat: number; lon: number }>(u: T, i: number): T {
  const t = (Date.now() - inicio) / 1000;
  const a = t / 40 + i;
  return { ...u, lat: +(u.lat + 0.0013 * Math.sin(a)).toFixed(6), lon: +(u.lon + 0.0016 * Math.cos(a)).toFixed(6) };
}

const estadoDe = (p: { id: string; estado: string }) => estados.get(p.id) ?? p.estado;

function verTablero() {
  const t = correr(structuredClone(tablero));
  t.generado_en = new Date().toISOString();
  t.moviles = t.moviles.map(mover);
  for (const inc of t.incidentes) inc.pendientes = inc.pendientes.filter((p: { id: string }) => estadoDe({ id: p.id, estado: "pendiente" }) === "pendiente");
  return t;
}

function verCaso(central: string) {
  // Sin fixture para esa central: la general con puede_confirmar para sus propuestas.
  const base = structuredClone(casos[central] ?? casos.general);
  const c = correr(base);
  c.audiencia = central;
  c.generado_en = new Date().toISOString();
  if (!casos[central]) {
    c.propuestas = c.propuestas.filter((p: { central: string }) => central === "general" || p.central === central);
    for (const p of c.propuestas) p.puede_confirmar = central !== "general" && p.estado === "pendiente";
  }
  for (const p of c.propuestas) {
    p.estado = estadoDe(p);
    if (p.estado !== "pendiente") p.puede_confirmar = false;
  }
  // Como argos-agents: las vencidas aparte y la cuenta del operador solo para su central.
  c.propuestas_vencidas = c.propuestas.filter((p: { estado: string }) => p.estado === "vencida");
  c.propuestas = c.propuestas.filter((p: { estado: string }) => p.estado !== "vencida");
  c.unidades = c.unidades.map(mover);
  c.decisiones = decisiones.map((d) => ({ ...d, operador: d.central === central ? d.operador : null }));
  c.avisos = c.avisos ?? [];
  return c;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PUERTO}`);
  const ruta = url.pathname.replace(/\/+$/, "");
  const enviar = (datos: unknown, estado = 200) => {
    res.writeHead(estado, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(datos));
  };
  try {
    if (req.method === "GET" && ruta === "/health") return enviar({ ok: true, servicio: "argos-agents (falso)", modo: "fixtures" });
    if (req.method === "GET" && ruta === "/api/tablero") return enviar(verTablero());
    if (req.method === "GET" && ruta === "/api/ciudad") return enviar(correr(ciudad));
    const caso = /^\/api\/incidentes\/([\w-]+)\/caso$/.exec(ruta);
    if (req.method === "GET" && caso) {
      if (caso[1] !== tablero.incidentes[0]?.id) return enviar({ error: `No existe el incidente ${caso[1]}` }, 404);
      return enviar(verCaso(url.searchParams.get("central") ?? "general"));
    }
    const bandeja = /^\/api\/centrales\/([\w-]+)\/bandeja$/.exec(ruta);
    if (req.method === "GET" && bandeja) {
      return enviar(correr(bandejas.filter((p) => p.central === bandeja[1] && estadoDe(p) === "pendiente")));
    }
    const decision = /^\/api\/centrales\/([\w-]+)\/propuestas\/([\w-]+)\/decision$/.exec(ruta);
    if (req.method === "POST" && decision) {
      let cuerpo = "";
      for await (const trozo of req) cuerpo += trozo;
      const d = JSON.parse(cuerpo || "null");
      if (!d || !["confirmada", "cambiada", "frenada", "rechazada"].includes(d.resultado) || !String(d.operador ?? "").trim()) {
        return enviar({ error: "Cuerpo no válido" }, 400);
      }
      const p = bandejas.find((x) => x.id === decision[2]);
      if (!p || p.central !== decision[1]) return enviar({ error: `La propuesta ${decision[2]} no está en la bandeja de ${decision[1]}` }, 404);
      if (estadoDe(p) !== "pendiente") return enviar({ error: `La propuesta ${p.id} ya está ${estadoDe(p)}` }, 409);
      estados.set(p.id, d.resultado);
      const registrada = {
        propuesta_id: p.id,
        incidente_id: p.incidente_id,
        central: p.central,
        operador: String(d.operador).trim(),
        resultado: d.resultado,
        cambio: d.cambio ?? null,
        hora: new Date().toISOString(),
        version_plan: 9,
      };
      decisiones.push(registrada);
      return enviar(registrada);
    }
    // El servidor falso no tiene motor táctico: no inventa tiempos para «Cambiar».
    if (req.method === "GET" && /^\/api\/incidentes\/[\w-]+\/alternativas$/.test(ruta)) {
      return enviar({ error: "El servidor falso no calcula alternativas: usa argos-agents (wrangler dev) para «Cambiar»." }, 501);
    }
    return enviar({ error: `Ruta no encontrada: ${req.method} ${ruta}` }, 404);
  } catch (error) {
    console.error(error);
    return enviar({ error: "Error del servidor falso" }, 500);
  }
});

server.listen(PUERTO, () => console.log(`argos-agents falso en http://localhost:${PUERTO} (fixtures de fixtures/argos)`));
