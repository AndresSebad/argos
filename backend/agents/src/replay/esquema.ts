// Validación de un escenario de replay con zod. Dueño: replay.
// El formato del escenario es provisional (POR DEFINIR D22): sigue a `Escenario` de contrato.ts.
// Pendiente: mover escenarioSchema a src/contrato.ts (archivo de la base), junto a senalSchema.

import { z } from "zod";
import type { DatosDecision, Escenario, PasoEscenario, Unidad } from "../contrato";
import { senalSchema } from "../contrato";

/** Hora ISO 8601 con zona ("2026-12-05T21:04:00-03:00"). */
const horaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, "Hora ISO con zona");

/** Segundos desde el inicio del escenario. */
const segundoSchema = z.number().min(0);

export const unidadSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/, "ID en minúsculas: [a-z0-9_-]"),
  fuerza: z.enum(["seguridad_municipal", "carabineros", "pdi"]),
  central: z.string().min(1),
  comuna: z.string().nullable(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  estado: z.enum(["disponible", "asignada", "en_ruta", "ocupada", "fuera_de_servicio"]),
  actualizada_en: horaSchema,
  simulada: z.literal(true),
}) satisfies z.ZodType<Unidad>;

const datosDecisionSchema = z
  .object({
    resultado: z.enum(["confirmada", "cambiada"]),
    operador: z.string().min(1),
    cambio: z.string().nullable().optional(),
  })
  .refine((d) => d.resultado !== "cambiada" || (d.cambio ?? "").trim().length > 0, {
    message: "Si la decisión cambia la propuesta, di qué cambió",
    path: ["cambio"],
  }) satisfies z.ZodType<DatosDecision>;

const pasoSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("senal"),
    segundo: segundoSchema,
    senal: senalSchema.extend({ simulada: z.literal(true) }),
  }),
  z.object({
    tipo: z.literal("llamada"),
    segundo: segundoSchema,
    central: z.string().min(1),
    segmentos: z.array(z.object({ segundo: segundoSchema, texto: z.string().min(1) })).min(1),
    audio: z.string().nullable(),
  }),
  z.object({ tipo: z.literal("gps"), segundo: segundoSchema, unidad: unidadSchema }),
  z.object({
    tipo: z.literal("decision"),
    segundo: segundoSchema,
    central: z.string().min(1),
    propuesta_rol: z.enum(["seguir", "observar", "interceptar", "cubrir"]),
    decision: datosDecisionSchema,
  }),
]) satisfies z.ZodType<PasoEscenario>;

/** Escenario completo. Todo lo simulado lleva `simulada: true`. */
export const escenarioSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "ID en minúsculas con guiones"),
  nombre: z.string().min(1),
  descripcion: z.string().min(1),
  inicio: horaSchema,
  unidades: z.array(unidadSchema),
  pasos: z.array(pasoSchema).min(1),
}) satisfies z.ZodType<Escenario>;

/** Valida un escenario. Lanza con un mensaje claro si no es válido. */
export function validarEscenario(valor: unknown): Escenario {
  const r = escenarioSchema.safeParse(valor);
  if (r.success) return r.data;
  const primero = r.error.issues[0];
  const donde = primero?.path.join(".") || "(raíz)";
  throw new Error(`Escenario no válido en ${donde}: ${primero?.message ?? "error"}`);
}
