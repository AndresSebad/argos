// Validación de un escenario de replay con zod. Dueño: replay.
// Formato de D22 (cerrada): un JSON por escenario, que sigue a `Escenario` de contrato.ts. Cada
// paso tiene su `segundo` desde el inicio y, opcional, su `hora` "HH:MM:SS" (debe calzar). La
// llamada trae su transcripción por trozos, cada uno con hora opcional. `verdad` (opcional) es
// la ruta real del auto: solo para tests y para mover el auto; el motor nunca la lee.

import { z } from "zod";
import type { DatosDecision, Escenario, PasoEscenario, Unidad, VerdadEscenario } from "../contrato";
import { senalSchema } from "../contrato";
import { horaCorta } from "./linea";

/** Hora ISO 8601 con zona ("2026-12-05T21:04:00-03:00"). */
const horaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, "Hora ISO con zona");

/** Segundos desde el inicio del escenario. */
const segundoSchema = z.number().min(0);

/** Hora de un evento, "HH:MM:SS" en la zona del inicio (D22). */
const horaCortaSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/, "Hora HH:MM:SS");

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
    hora: horaCortaSchema.optional(),
    senal: senalSchema.extend({ simulada: z.literal(true) }),
  }),
  z.object({
    tipo: z.literal("llamada"),
    segundo: segundoSchema,
    hora: horaCortaSchema.optional(),
    central: z.string().min(1),
    segmentos: z
      .array(z.object({ segundo: segundoSchema, hora: horaCortaSchema.optional(), texto: z.string().min(1) }))
      .min(1),
    audio: z.string().nullable(),
  }),
  z.object({ tipo: z.literal("gps"), segundo: segundoSchema, hora: horaCortaSchema.optional(), unidad: unidadSchema }),
  z.object({
    tipo: z.literal("decision"),
    segundo: segundoSchema,
    hora: horaCortaSchema.optional(),
    central: z.string().min(1),
    propuesta_rol: z.enum(["seguir", "observar", "interceptar", "cubrir"]),
    decision: datosDecisionSchema,
  }),
]) satisfies z.ZodType<PasoEscenario>;

const coordenadaSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** La ruta real del auto: un segundo por punto, crecientes. El motor nunca la lee. */
export const verdadSchema = z
  .object({
    descripcion: z.string().min(1),
    polilinea: z.array(coordenadaSchema).min(2),
    segundos: z.array(segundoSchema).min(2),
    fuente: z.string().min(1),
  })
  .refine((v) => v.segundos.length === v.polilinea.length, {
    message: "Un segundo por cada punto de la polilínea",
    path: ["segundos"],
  })
  .refine((v) => v.segundos.every((s, i) => i === 0 || s >= v.segundos[i - 1]), {
    message: "Los segundos van en orden creciente",
    path: ["segundos"],
  }) satisfies z.ZodType<VerdadEscenario>;

/** Escenario completo. Todo lo simulado lleva `simulada: true`. */
export const escenarioSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/, "ID en minúsculas con guiones"),
    nombre: z.string().min(1),
    descripcion: z.string().min(1),
    inicio: horaSchema,
    unidades: z.array(unidadSchema),
    pasos: z.array(pasoSchema).min(1),
    verdad: verdadSchema.optional(),
  })
  .superRefine((e, ctx) => {
    // La hora "HH:MM:SS" de un paso o de un trozo de la llamada, si viene, calza con su segundo.
    e.pasos.forEach((p, i) => {
      if (p.hora !== undefined && p.hora !== horaCorta(e.inicio, p.segundo)) {
        ctx.addIssue({ code: "custom", path: ["pasos", i, "hora"], message: `La hora no calza con el segundo ${p.segundo}: es ${horaCorta(e.inicio, p.segundo)}` });
      }
      if (p.tipo !== "llamada") return;
      p.segmentos.forEach((s, j) => {
        const esperada = horaCorta(e.inicio, p.segundo + s.segundo);
        if (s.hora !== undefined && s.hora !== esperada) {
          ctx.addIssue({ code: "custom", path: ["pasos", i, "segmentos", j, "hora"], message: `La hora no calza: es ${esperada}` });
        }
      });
    });
  }) satisfies z.ZodType<Escenario>;

/** Valida un escenario. Lanza con un mensaje claro si no es válido. */
export function validarEscenario(valor: unknown): Escenario {
  const r = escenarioSchema.safeParse(valor);
  if (r.success) return r.data;
  const primero = r.error.issues[0];
  const donde = primero?.path.join(".") || "(raíz)";
  throw new Error(`Escenario no válido en ${donde}: ${primero?.message ?? "error"}`);
}
