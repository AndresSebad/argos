// Validación del escenario de demo con zod. Dueño: escenario.
// El escenario es la configuración inicial del mundo (centrales, unidades, rondas) más el
// dato de la demo (lugares, corredores, eventos) y, opcionalmente, la transcripción de la
// llamada en trozos con hora y la sección `replay` (GPS, señales, decisiones y la ruta real)
// para el ReplayRunner del orquestador (#15, #50, D22, D27–D30).
// Falla al cargar si el JSON no cumple el contrato.

import { z } from "zod";

/** Hora "HH:MM" (la del replay). */
const horaSchema = z.string().regex(/^\d{1,2}:\d{2}$/, "Hora HH:MM");

/** Fecha "YYYY-MM-DD" (la fecha del caso). */
const fechaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha YYYY-MM-DD");

/** Hora ISO 8601 con zona ("2026-12-05T21:04:00-03:00"). */
const isoSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, "Hora ISO con zona");

export const FUERZAS = ["sc-las-condes", "sc-vitacura", "carabineros"] as const;
export type FuerzaId = (typeof FUERZAS)[number];

const fuerzaSchema = z.enum(FUERZAS);

const puntoSchema = z.object({
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
});

const fuenteSchema = z.object({
  nombre: z.string().min(1),
  nota: z.string().min(1),
});

const centralSchema = z.object({
  id: fuerzaSchema,
  nombre: z.string().min(1),
  fuerza: z.string().min(1),
  jurisdiccion: z.string().min(1),
});

const unidadSchema = puntoSchema.extend({
  id: z.string().min(1),
  fuerza: fuerzaSchema,
  tipo: z.enum(["camioneta", "motocicleta", "patrulla"]),
  jurisdiccion: z.string().min(1),
  estado: z.enum(["disponible", "ocupada"]),
  /** Puntos de la ronda de patrullaje (nodos de la red). */
  ronda: z.array(z.string().min(1)).min(2),
});

const lugarSchema = puntoSchema.extend({
  id: z.string().regex(/^[a-z0-9-]+$/, "ID en minúsculas"),
  nombre: z.string().min(1),
  comuna: z.string().min(1),
  alias: z.array(z.string().min(1)).default([]),
});

const corredorSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "ID en minúsculas"),
  nombre: z.string().min(1),
  alias: z.array(z.string().min(1)).default([]),
  puntos: z.array(z.string().min(1)).min(2),
});

const eventoSchema = z.object({
  hora: horaSchema,
  tipo: z.enum(["llamada", "red_social", "posicion"]),
  titulo: z.string().min(1),
  gravedad: z.enum(["critica", "alta", "media", "baja"]),
  fuente: z.string().min(1),
  texto: z.string().min(1),
  lugar: z.string().optional(),
});

const llamadaSchema = z.object({
  segundo: z.number().int().min(0),
  central: fuerzaSchema,
  segmentos: z.array(z.object({ segundo: z.number().int().min(0), texto: z.string().min(1) })).min(1),
});

// Pasos del ReplayRunner del orquestador (#50): un solo escenario para el MCP y hack-agents.
// Aquí solo se valida la forma gruesa; el contrato fino (señal, unidad, decisión, verdad) lo
// valida el orquestador con zod en backend/agents/src/replay/esquema.ts, que es su dueño. La
// llamada y las unidades iniciales no se repiten: salen de `llamada` y `unidades`.
const pasoReplaySchema = z.looseObject({
  tipo: z.enum(["senal", "gps", "decision"]),
  segundo: z.number().min(0),
  hora: z.string().regex(/^\d{2}:\d{2}:\d{2}$/, "Hora HH:MM:SS").optional(),
});

const replaySchema = z.object({
  nota: z.string().min(1).optional(),
  pasos: z.array(pasoReplaySchema).min(1),
  /** Ruta real del auto: solo para tests y para mover el auto. El motor nunca la lee. */
  verdad: z.record(z.string(), z.unknown()).optional(),
});

export const escenarioSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/, "ID en minúsculas con guiones"),
    nombre: z.string().min(1),
    descripcion: z.string().min(1),
    inicio: isoSchema,
    fecha: fechaSchema,
    simulado: z.literal(true),
    fuente: fuenteSchema,
    comunas: z.array(z.number().int().positive()).min(1),
    corredor: z.string().min(1),
    centrales: z.array(centralSchema).min(1),
    unidades: z.array(unidadSchema).min(1),
    lugares: z.array(lugarSchema).min(1),
    corredores: z.array(corredorSchema).min(1),
    eventos: z.array(eventoSchema).min(1),
    llamada: llamadaSchema.optional(),
    replay: replaySchema.optional(),
  })
  .superRefine((e, ctx) => {
    const idsLugares = new Set(e.lugares.map((l) => l.id));
    const idsCorredores = new Set(e.corredores.map((c) => c.id));
    const idsCentrales = new Set(e.centrales.map((c) => c.id));

    for (const ev of e.eventos) {
      if (ev.lugar && !idsLugares.has(ev.lugar)) {
        ctx.addIssue({ code: "custom", path: ["eventos", e.eventos.indexOf(ev), "lugar"], message: `Lugar desconocido: ${ev.lugar}` });
      }
    }
    for (const c of e.corredores) {
      for (const p of c.puntos) {
        if (!idsLugares.has(p)) {
          ctx.addIssue({ code: "custom", path: ["corredores", e.corredores.indexOf(c), "puntos"], message: `Punto de corredor desconocido: ${p}` });
        }
      }
    }
    if (!idsCorredores.has(e.corredor)) {
      ctx.addIssue({ code: "custom", path: ["corredor"], message: `Corredor desconocido: ${e.corredor}` });
    }
    for (const u of e.unidades) {
      if (!idsCentrales.has(u.fuerza)) {
        ctx.addIssue({ code: "custom", path: ["unidades", e.unidades.indexOf(u), "fuerza"], message: `Fuerza desconocida: ${u.fuerza}` });
      }
    }
    if (e.llamada && !idsCentrales.has(e.llamada.central)) {
      ctx.addIssue({ code: "custom", path: ["llamada", "central"], message: `Central desconocida: ${e.llamada.central}` });
    }
  });

export type EscenarioJson = z.infer<typeof escenarioSchema>;

/** Valida un escenario. Lanza con un mensaje claro si no es válido. */
export function validarEscenario(valor: unknown): EscenarioJson {
  const r = escenarioSchema.safeParse(valor);
  if (r.success) return r.data;
  const primero = r.error.issues[0];
  const donde = primero?.path.join(".") || "(raíz)";
  throw new Error(`Escenario no válido en ${donde}: ${primero?.message ?? "error"}`);
}
