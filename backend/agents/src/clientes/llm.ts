// LLM de la plataforma: Inkling 2 Mini (Thinking Machines) por un endpoint OpenAI-compatible
// (POST {LLM_BASE_URL}/chat/completions). Solo lo usan los especialistas y el copiloto.
//
// Reglas:
// - Salida JSON pedida por prompt y validada con zod. No dependemos del tool calling del
//   proveedor: el bucle de herramientas también va por JSON (ver bucleHerramientas).
// - Límite de turnos y de tokens (Presupuesto): el modelo puede entrar en loop.
// - Reintento acotado si el JSON no es válido.
// - Cada llamada pasa por la caché por hash: en replay no hay red.
// - Si no hay respuesta válida, se usa el fallback de quien llama. Nunca se inventa.

import { z } from "zod";
import { CONFIG } from "../config";
import type { OrigenRespuesta } from "../contrato";
import type { Env } from "../env";
import { conCache, type EnvCache } from "./cache";

export type EnvLLM = EnvCache & Partial<Pick<Env, "LLM_BASE_URL" | "LLM_MODEL" | "LLM_API_KEY">>;

export interface MensajeChat {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface RespuestaChat {
  texto: string;
  tokens_entrada: number;
  tokens_salida: number;
  modelo: string;
}

export interface OpcionesChat {
  max_tokens?: number;
  temperatura?: number;
  /** Pide response_format json_object (si el proveedor lo acepta). */
  json?: boolean;
  /** Razonamiento de Inkling. No entra en la clave de la caché. Por defecto CONFIG.llm.reasoning_effort. */
  razonamiento?: NivelRazonamiento;
  /** Tope de la llamada en ms. No entra en la clave de la caché. Por defecto CONFIG.llm.timeout_ms. */
  timeout_ms?: number;
  /** Para pruebas: reemplaza fetch. */
  fetch?: typeof fetch;
}

export type NivelRazonamiento = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** Turnos y tokens que le quedan a un agente. Se comparte entre llamadas del mismo agente. */
export class Presupuesto {
  turnos = 0;
  tokens = 0;

  constructor(
    readonly max_turnos: number = CONFIG.llm.max_turnos,
    readonly max_tokens: number = CONFIG.llm.max_tokens_total,
  ) {}

  /** Null si puede seguir; si no, el motivo. */
  agotado(): string | null {
    if (this.turnos >= this.max_turnos) return `Se alcanzó el límite de ${this.max_turnos} turnos`;
    if (this.tokens >= this.max_tokens) return `Se alcanzó el límite de ${this.max_tokens} tokens`;
    return null;
  }

  registrar(r: Pick<RespuestaChat, "tokens_entrada" | "tokens_salida">): void {
    this.turnos += 1;
    this.tokens += r.tokens_entrada + r.tokens_salida;
  }
}

export interface ResultadoLLM<T> {
  valor: T;
  /** "red", "cache" o "fallback" (sin respuesta válida). */
  origen: OrigenRespuesta;
  turnos: number;
  tokens: number;
  /** Por qué se usó el fallback, si se usó. */
  error: string | null;
  /** Clave de caché de la entrada ("<servicio>/<sha256>"). Sirve para registrar fixtures. */
  clave: string;
}

// ─── Chat crudo ──────────────────────────────────────────────────────────────

/** Una llamada a /chat/completions, sin caché. Lanza si falla. */
export async function chat(env: EnvLLM, mensajes: MensajeChat[], opciones: OpcionesChat = {}): Promise<RespuestaChat> {
  if (!env.LLM_BASE_URL) throw new Error("Falta LLM_BASE_URL");
  if (!env.LLM_API_KEY) throw new Error("Falta el secreto LLM_API_KEY");
  const modelo = env.LLM_MODEL || "inkling-2-mini";
  const cuerpo: Record<string, unknown> = {
    model: modelo,
    messages: mensajes,
    max_tokens: opciones.max_tokens ?? CONFIG.llm.max_tokens_salida,
    temperature: opciones.temperatura ?? CONFIG.llm.temperatura,
    reasoning_effort: opciones.razonamiento ?? CONFIG.llm.reasoning_effort,
  };
  if (opciones.json && CONFIG.llm.usar_response_format) cuerpo.response_format = { type: "json_object" };

  const hacerFetch = opciones.fetch ?? fetch;
  const respuesta = await hacerFetch(`${env.LLM_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.LLM_API_KEY}` },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(opciones.timeout_ms ?? CONFIG.llm.timeout_ms),
  });
  if (!respuesta.ok) throw new Error(`LLM respondió ${respuesta.status}`);
  const datos = (await respuesta.json()) as {
    model?: string;
    choices?: { message?: { content?: string | null } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const texto = datos.choices?.[0]?.message?.content ?? "";
  return {
    texto,
    tokens_entrada: datos.usage?.prompt_tokens ?? estimarTokens(mensajes.map((m) => m.content).join("")),
    tokens_salida: datos.usage?.completion_tokens ?? estimarTokens(texto),
    modelo: datos.model ?? modelo,
  };
}

/** chat() con caché por hash. Devuelve null si no hay respuesta (replay sin caché o error). */
export async function chatConCache(
  env: EnvLLM,
  mensajes: MensajeChat[],
  opciones: OpcionesChat = {},
  empaquetada?: Readonly<Record<string, unknown>>,
): Promise<{ respuesta: RespuestaChat | null; origen: OrigenRespuesta; clave: string }> {
  const { fetch: _f, razonamiento: _r, timeout_ms: _t, ...resto } = opciones;
  const r = await conCache<RespuestaChat | null>(env, {
    servicio: "llm",
    entrada: { modelo: env.LLM_MODEL ?? "", mensajes, ...resto },
    llamar: () => chat(env, mensajes, opciones),
    fallback: () => null,
  }, empaquetada);
  return { respuesta: r.valor, origen: r.origen, clave: r.clave };
}

// ─── JSON validado ───────────────────────────────────────────────────────────

export interface OpcionesJson<T> {
  /** Esquema de la salida. Se incluye en el prompt como JSON Schema. */
  esquema: z.ZodType<T>;
  sistema: string;
  usuario: string;
  /** Mensajes previos (ej. la transcripción anterior). */
  historial?: MensajeChat[];
  /** Respuesta si no hay salida válida. Debe ser honesta: nulls, no inventos. */
  fallback: () => T;
  presupuesto?: Presupuesto;
  max_tokens?: number;
  opciones?: Omit<OpcionesChat, "json" | "max_tokens">;
  /** Caché empaquetada para pruebas (por defecto: la del paquete). */
  empaquetada?: Readonly<Record<string, unknown>>;
}

/** Pide una salida JSON que cumpla `esquema`. Reintenta una vez si no es válida. */
export async function pedirJson<T>(env: EnvLLM, op: OpcionesJson<T>): Promise<ResultadoLLM<T>> {
  const presupuesto = op.presupuesto ?? new Presupuesto();
  const inicio = { turnos: presupuesto.turnos, tokens: presupuesto.tokens };
  const mensajes: MensajeChat[] = [
    { role: "system", content: `${op.sistema}\n\n${instruccionJson(op.esquema)}` },
    ...(op.historial ?? []),
    { role: "user", content: op.usuario },
  ];
  let clave = "";
  const resultado = (valor: T, origen: OrigenRespuesta, error: string | null): ResultadoLLM<T> => ({
    valor,
    origen,
    turnos: presupuesto.turnos - inicio.turnos,
    tokens: presupuesto.tokens - inicio.tokens,
    error,
    clave,
  });

  let ultimoError = "Sin respuesta del LLM";
  for (let intento = 0; intento <= CONFIG.llm.reintentos; intento++) {
    const agotado = presupuesto.agotado();
    if (agotado) return resultado(op.fallback(), "fallback", agotado);

    const { respuesta, origen, clave: claveLlamada } = await chatConCache(env, mensajes, {
      ...op.opciones,
      json: true,
      max_tokens: op.max_tokens,
    }, op.empaquetada);
    clave = claveLlamada;
    if (!respuesta) return resultado(op.fallback(), "fallback", ultimoError);
    presupuesto.registrar(respuesta);

    const validado = validarJson(respuesta.texto, op.esquema);
    if (validado.ok) return resultado(validado.valor, origen, null);

    ultimoError = validado.error;
    mensajes.push(
      { role: "assistant", content: respuesta.texto },
      { role: "user", content: `Tu respuesta no es válida: ${validado.error}. Responde solo el JSON corregido.` },
    );
  }
  return resultado(op.fallback(), "fallback", ultimoError);
}

// ─── Bucle de herramientas por JSON ──────────────────────────────────────────

export interface Herramienta<A = unknown> {
  descripcion: string;
  argumentos: z.ZodType<A>;
  /** Devuelve algo serializable a JSON. Debe ser idempotente o estar cacheado. */
  ejecutar: (argumentos: A) => Promise<unknown>;
}

export interface PasoBucle {
  herramienta: string;
  argumentos: unknown;
  resultado: unknown;
}

export interface ResultadoBucle<T> extends ResultadoLLM<T> {
  pasos: PasoBucle[];
}

export interface OpcionesBucle<T> {
  sistema: string;
  usuario: string;
  /** Cada herramienta tiene sus propios argumentos. */
  herramientas: Record<string, Herramienta<any>>;
  /** Esquema de la respuesta final. */
  esquemaFinal: z.ZodType<T>;
  fallback: () => T;
  presupuesto?: Presupuesto;
  /**
   * Freno externo (especialista detenido o vencido). Se revisa antes de cada turno y después
   * de cada herramienta: si devuelve true, el bucle termina con el fallback y no pide otro turno.
   */
  debeParar?: () => boolean;
}

const pasoSchema = z.union([
  z.object({ herramienta: z.string(), argumentos: z.unknown() }),
  z.object({ final: z.unknown() }),
]);

/**
 * Bucle agente → herramienta → agente, por JSON y sin tool calling del proveedor.
 * En cada turno el modelo responde {"herramienta": nombre, "argumentos": {...}} o
 * {"final": {...}}. Termina con la respuesta final o cuando se agota el presupuesto.
 */
export async function bucleHerramientas<T>(env: EnvLLM, op: OpcionesBucle<T>): Promise<ResultadoBucle<T>> {
  const presupuesto = op.presupuesto ?? new Presupuesto();
  const inicio = { turnos: presupuesto.turnos, tokens: presupuesto.tokens };
  const pasos: PasoBucle[] = [];
  const lista = Object.entries(op.herramientas)
    .map(([nombre, h]) => `- ${nombre}: ${h.descripcion}. Argumentos: ${esquemaTexto(h.argumentos)}`)
    .join("\n");
  const mensajes: MensajeChat[] = [
    {
      role: "system",
      content:
        `${op.sistema}\n\nHerramientas:\n${lista}\n\n` +
        `Responde SOLO con un objeto JSON. Para usar una herramienta: {"herramienta": "<nombre>", "argumentos": {...}}. ` +
        `Para terminar: {"final": <respuesta>}, donde <respuesta> cumple este JSON Schema: ${esquemaTexto(op.esquemaFinal)}. ` +
        `Si no sabes un dato, usa null. No inventes.`,
    },
    { role: "user", content: op.usuario },
  ];
  let clave = "";
  const terminar = (valor: T, origen: OrigenRespuesta, error: string | null): ResultadoBucle<T> => ({
    valor,
    origen,
    turnos: presupuesto.turnos - inicio.turnos,
    tokens: presupuesto.tokens - inicio.tokens,
    error,
    clave,
    pasos,
  });

  let origenFinal: OrigenRespuesta = "red";
  while (true) {
    if (op.debeParar?.()) return terminar(op.fallback(), "fallback", "detenido");
    const agotado = presupuesto.agotado();
    if (agotado) return terminar(op.fallback(), "fallback", agotado);

    const { respuesta, origen, clave: claveLlamada } = await chatConCache(env, mensajes, { json: true });
    if (!respuesta) return terminar(op.fallback(), "fallback", "Sin respuesta del LLM");
    clave = claveLlamada;
    if (origen === "cache") origenFinal = "cache";
    presupuesto.registrar(respuesta);
    mensajes.push({ role: "assistant", content: respuesta.texto });

    const paso = validarJson(respuesta.texto, pasoSchema);
    if (!paso.ok) {
      mensajes.push({ role: "user", content: `Respuesta no válida: ${paso.error}. Responde solo el JSON.` });
      continue;
    }
    if ("final" in paso.valor) {
      const final = op.esquemaFinal.safeParse(paso.valor.final);
      if (final.success) return terminar(final.data, origenFinal, null);
      mensajes.push({ role: "user", content: `La respuesta final no cumple el esquema: ${resumirError(final.error)}.` });
      continue;
    }
    const herramienta = op.herramientas[paso.valor.herramienta];
    if (!herramienta) {
      mensajes.push({ role: "user", content: `No existe la herramienta "${paso.valor.herramienta}".` });
      continue;
    }
    const args = herramienta.argumentos.safeParse(paso.valor.argumentos);
    if (!args.success) {
      mensajes.push({ role: "user", content: `Argumentos no válidos: ${resumirError(args.error)}.` });
      continue;
    }
    let resultadoHerramienta: unknown;
    try {
      resultadoHerramienta = await herramienta.ejecutar(args.data);
    } catch (e) {
      resultadoHerramienta = { error: e instanceof Error ? e.message : String(e) };
    }
    pasos.push({ herramienta: paso.valor.herramienta, argumentos: args.data, resultado: resultadoHerramienta });
    if (op.debeParar?.()) return terminar(op.fallback(), "fallback", "detenido");
    mensajes.push({ role: "user", content: `Resultado de ${paso.valor.herramienta}: ${JSON.stringify(resultadoHerramienta)}` });
  }
}

// ─── Utilidades puras ────────────────────────────────────────────────────────

/** Saca el primer objeto o arreglo JSON de un texto (quita ```json y texto alrededor). */
export function extraerJson(texto: string): unknown {
  const limpio = texto.replace(/```(?:json)?/gi, "").trim();
  try {
    return JSON.parse(limpio);
  } catch {
    // sigue abajo
  }
  const inicio = limpio.search(/[{[]/);
  if (inicio < 0) throw new Error("No hay JSON en la respuesta");
  const abre = limpio[inicio];
  const cierra = abre === "{" ? "}" : "]";
  const fin = limpio.lastIndexOf(cierra);
  if (fin <= inicio) throw new Error("JSON incompleto");
  return JSON.parse(limpio.slice(inicio, fin + 1));
}

/** Extrae y valida. No lanza. */
export function validarJson<T>(texto: string, esquema: z.ZodType<T>): { ok: true; valor: T } | { ok: false; error: string } {
  let crudo: unknown;
  try {
    crudo = extraerJson(texto);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "JSON no válido" };
  }
  const r = esquema.safeParse(crudo);
  return r.success ? { ok: true, valor: r.data } : { ok: false, error: resumirError(r.error) };
}

function resumirError(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "(raíz)"}: ${i.message}`)
    .join("; ");
}

function esquemaTexto(esquema: z.ZodType): string {
  try {
    return JSON.stringify(z.toJSONSchema(esquema, { unrepresentable: "any" }));
  } catch {
    return "(objeto JSON)";
  }
}

function instruccionJson(esquema: z.ZodType): string {
  return (
    `Responde SOLO con un objeto JSON válido, sin texto antes ni después, que cumpla este JSON Schema: ${esquemaTexto(esquema)}. ` +
    `Si un dato no aparece, usa null. No inventes.`
  );
}

/** Estimación gruesa: 1 token ≈ 4 caracteres. Solo si el proveedor no informa `usage`. */
export function estimarTokens(texto: string): number {
  return Math.ceil(texto.length / 4);
}
