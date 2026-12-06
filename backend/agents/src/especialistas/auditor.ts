// Auditor de afirmaciones: marca cada frase de un resumen que no tiene respaldo en el
// expediente. Es el único control que usa el LLM; las reglas lo acotan:
// - Una frase queda respaldada solo si el LLM cita IDs que existen en el expediente o si
//   todos sus datos duros (números, patentes, colores, direcciones) están en el expediente.
// - Sin LLM (replay sin caché), deciden solo las reglas.
// Dueño: playbook.

import { z } from "zod";
import type { EnvLLM } from "../clientes/llm";
import { pedirJson, Presupuesto } from "../clientes/llm";
import type { Expediente, OrigenRespuesta } from "../contrato";
import { idsEvidencia } from "./expediente";

export interface FraseAuditada {
  texto: string;
  respaldada: boolean;
  /** IDs del expediente que la respaldan. */
  evidencia: string[];
  /** Por qué quedó así. */
  motivo: string;
}

export interface ResultadoAuditoria {
  frases: FraseAuditada[];
  sin_respaldo: number;
  /** El texto con "[sin respaldo]" antes de cada frase sin respaldo. */
  texto_marcado: string;
  origen: OrigenRespuesta;
}

export const MARCA_SIN_RESPALDO = "[sin respaldo]";

/** Raíces de colores: "blanc" calza con blanco, blanca y blancos. */
const COLORES = ["gris", "blanc", "negr", "roj", "azul", "platead", "verde", "amarill", "cafe", "beige", "dorad", "naranj"];
const DIRECCIONES = ["nororiente", "norponiente", "suroriente", "surponiente", "norte", "sur", "oriente", "poniente"];

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Parte un texto en frases. */
export function partirFrases(texto: string): string[] {
  return texto
    .split(/(?<=[.!?])\s+|\n+/)
    .map((f) => f.trim())
    .filter((f) => f.length > 0);
}

/** Datos duros de una frase: números, patentes, colores y direcciones. */
export function datosDuros(frase: string): { numeros: number[]; palabras: string[] } {
  const n = normalizar(frase);
  const patentes = (frase.match(/\b[A-Z]{2,4}[\s·-]?\d{2,4}\b/g) ?? []).map((p) => normalizar(p.replace(/[\s·-]/g, "")));
  const sinPatentes = patentes.length ? n.replace(/\b[a-z]{2,4}[\s·-]?\d{2,4}\b/g, " ") : n;
  const numeros = (sinPatentes.match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => Number(x.replace(",", ".")));
  const palabras = [
    ...patentes,
    ...COLORES.filter((c) => new RegExp(`\\b${c}\\w{0,3}\\b`).test(n)),
    ...DIRECCIONES.filter((d) => new RegExp(`\\b${d}\\b`).test(n)),
  ];
  // "nororiente" contiene "oriente": no lo cuentes dos veces.
  return { numeros, palabras: palabras.filter((p, i, a) => !a.some((o, j) => j !== i && o !== p && o.includes(p))) };
}

/** Texto y números del expediente, para comparar. */
function corpus(expediente: Expediente): { texto: string; numeros: Set<number> } {
  const texto = normalizar(
    JSON.stringify({
      incidente: expediente.incidente,
      senales: expediente.senales.map((s) => ({ e: s.extracto, d: s.datos, lat: s.lat, lon: s.lon })),
      hallazgos: expediente.hallazgos.map((h) => ({ t: h.texto, d: h.datos })),
      puntos: expediente.puntos,
      propuestas: expediente.propuestas.map((p) => ({ u: p.unidad, d: p.destino, eta: p.eta, m: p.margen, r: p.rol, c: p.central })),
      plan: expediente.plan ? { rutas: expediente.plan.prediccion.rutas.map((r) => r.probabilidad) } : null,
      zona: expediente.zona ? { v: expediente.zona.velocidad_estimada, i: expediente.zona.isocronas.map((i) => i.minutos) } : null,
    }),
  );
  const numeros = new Set<number>();
  for (const m of texto.match(/-?\d+(?:\.\d+)?/g) ?? []) {
    const v = Math.abs(Number(m));
    numeros.add(v);
    numeros.add(Math.round(v));
    // Segundos a minutos, metros a km y probabilidades a porcentaje.
    if (v >= 60) numeros.add(Math.round(v / 60));
    if (v >= 1000) numeros.add(Number((v / 1000).toFixed(1)));
    if (v > 0 && v <= 1) numeros.add(Math.round(v * 100));
  }
  return { texto, numeros };
}

/** Regla: ¿todos los datos duros de la frase están en el expediente? */
export function respaldadaPorReglas(frase: string, expediente: Expediente): { ok: boolean; motivo: string } {
  const ids = idsEvidencia(expediente);
  const citados = (frase.match(/\b[a-z]{3}_[a-z0-9]{6,}\b/g) ?? []).filter((id) => ids.has(id));
  if (citados.length) return { ok: true, motivo: `Cita ${citados.join(", ")}` };
  const { numeros, palabras } = datosDuros(frase);
  if (!numeros.length && !palabras.length) return { ok: true, motivo: "Sin datos duros que verificar" };
  const c = corpus(expediente);
  const faltan = [
    ...numeros.filter((x) => !c.numeros.has(x) && !c.numeros.has(Math.round(x))).map(String),
    ...palabras.filter((p) => !c.texto.includes(p)),
  ];
  return faltan.length
    ? { ok: false, motivo: `No está en el expediente: ${faltan.join(", ")}` }
    : { ok: true, motivo: "Los datos están en el expediente" };
}

const salidaAuditor = z.object({
  frases: z.array(
    z.object({
      indice: z.number().int(),
      respaldada: z.boolean(),
      evidencia: z.array(z.string()),
    }),
  ),
});

/** Audita un texto contra el expediente. Nunca lanza. */
export async function auditarAfirmaciones(
  env: EnvLLM,
  texto: string,
  expediente: Expediente,
  presupuesto: Presupuesto = new Presupuesto(2, 8000),
): Promise<ResultadoAuditoria> {
  const frases = partirFrases(texto);
  const ids = idsEvidencia(expediente);
  const reglas = frases.map((f) => respaldadaPorReglas(f, expediente));

  const listaIds = [...ids].slice(0, 60).join(", ");
  const r = await pedirJson(env, {
    esquema: salidaAuditor,
    sistema:
      "Eres el auditor de afirmaciones. Para cada frase numerada, di si el expediente la respalda y cita los IDs " +
      "del expediente que la respaldan. Si no hay respaldo, respaldada es false. No inventes IDs.",
    usuario:
      `IDs del expediente: ${listaIds}\n` +
      `Expediente:\n${JSON.stringify({
        incidente: expediente.incidente,
        senales: expediente.senales.map((s) => ({ id: s.id, texto: s.extracto, datos: s.datos })),
        hallazgos: expediente.hallazgos.map((h) => ({ id: h.id, texto: h.texto })),
      }).slice(0, 6000)}\n` +
      `Frases:\n${frases.map((f, i) => `${i}. ${f}`).join("\n")}`,
    fallback: () => ({ frases: [] }),
    presupuesto,
  });

  const porIndice = new Map(r.valor.frases.map((f) => [f.indice, f]));
  const auditadas: FraseAuditada[] = frases.map((f, i) => {
    const regla = reglas[i];
    const llm = porIndice.get(i);
    if (!llm) return { texto: f, respaldada: regla.ok, evidencia: [], motivo: regla.motivo };
    const evidencia = llm.evidencia.filter((id) => ids.has(id));
    if (!llm.respaldada) return { texto: f, respaldada: false, evidencia: [], motivo: "El auditor no encontró respaldo" };
    if (evidencia.length || regla.ok) {
      return { texto: f, respaldada: true, evidencia, motivo: evidencia.length ? `Cita ${evidencia.join(", ")}` : regla.motivo };
    }
    return { texto: f, respaldada: false, evidencia: [], motivo: `Sin IDs válidos. ${regla.motivo}` };
  });

  return {
    frases: auditadas,
    sin_respaldo: auditadas.filter((f) => !f.respaldada).length,
    texto_marcado: auditadas.map((f) => (f.respaldada ? f.texto : `${MARCA_SIN_RESPALDO} ${f.texto}`)).join(" "),
    origen: r.origen,
  };
}
