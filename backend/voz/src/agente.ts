// Puerta de voz con el agente de ElevenLabs (D29): la persona habla por WhatsApp (o desde el
// navegador) con un agente de ElevenLabs que conversa en español; el agente entiende y, en plena
// llamada, llama a la webhook tool `registrar_crimen`, que llega aquí.
//
//   POST /voz/agente/crimen   Registra o corrige el crimen de la conversación. Responde un `mensaje`
//                             para decir en voz alta y la lista `faltan`.
//
// Autenticación: `Authorization: Bearer <VOZ_SECRETO>` (secret de la tool en ElevenLabs). Sin
// VOZ_SECRETO configurado responde 503: por defecto no entra nada.
// Lista blanca: si VOZ_NUMEROS está y la tool manda `llamante` ({{system__caller_id}}, lo llena
// ElevenLabs en llamadas por teléfono o WhatsApp), solo pasan esos números. Desde el navegador no hay
// número: ahí la protección es el agente privado de ElevenLabs.
//
// El agente ya extrae (su LLM entiende la conversación completa), así que aquí no se llama a Mistral:
// solo se ubica (esquinas OSM, Mapbox), se calcula la gravedad y se guarda. Responde en ~1 s.
//
// Privacidad (Ley 21.719): el número solo se compara con la lista; no se guarda ni va a los logs.
// No se guarda audio.

import { faltantes, type CrimenLlamada, type EntradaLlamada } from "../../shared/voz/contrato";
import { GRAVEDAD } from "../../shared/gravedad";
import { FUENTE_AGENTE, numerosPermitidos, soloDigitos } from "./crimen";
import { depsTwilio, guardar, igualesSeguro, type DepsTwilio, type TwilioEnv } from "./twilio";

export interface AgenteEnv extends TwilioEnv {
  /** Secreto compartido con la tool de ElevenLabs (header Authorization: Bearer). Secret. */
  VOZ_SECRETO?: string;
  /**
   * Interruptor de la línea: "cerrada" rechaza toda llamada (el agente se despide), sin tocar
   * ElevenLabs. Se cambia en caliente con `wrangler secret put VOZ_LINEA`. Sin valor: abierta.
   */
  VOZ_LINEA?: string;
}

export const RUTA_AGENTE = "/voz/agente/crimen";

/** Lo que manda la tool. Todo texto: el LLM del agente a veces manda "" o "null" por un dato que no sabe. */
interface CuerpoTool {
  conversation_id?: unknown;
  llamante?: unknown;
  tipo?: unknown;
  categoria?: unknown;
  lugar?: unknown;
  comuna?: unknown;
  huida?: unknown;
  vehiculo?: unknown;
  personas?: unknown;
  arma?: unknown;
  descripcion?: unknown;
}

export interface RespuestaAgente {
  ok: boolean;
  /** Para decir en voz alta, con las palabras del agente. */
  mensaje: string;
  /** Datos que faltan, para preguntar uno por turno. */
  faltan: string[];
  id?: string;
  /** Si es una corrección (versión > 1). */
  version?: number;
  /** Si ya hay un punto en el mapa (exacto o aproximado). */
  en_mapa?: boolean;
}

const VACIO = /^(|null|undefined|none|no se|no sé|no sabe|desconocido|n\/a|-)$/i;

/** Texto limpio o null; "{{variable}}" sin resolver cuenta como vacío. */
function texto(v: unknown, max: number): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const t = String(v).trim();
  if (VACIO.test(t) || /^\{\{.*\}\}$/.test(t)) return null;
  return t.slice(0, max);
}

function arma(v: unknown, previo: EntradaLlamada["arma"] = "no_se_sabe"): EntradaLlamada["arma"] {
  const t = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (t === "si" || t === "sí") return "si";
  if (t === "no") return "no";
  return previo;
}

function personas(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n < 50 ? n : null;
}

/** Solo una categoría exacta de Carabineros (sin importar mayúsculas); si no, la deciden las reglas. */
function categoria(v: unknown): string | null {
  const t = texto(v, 80)?.toUpperCase();
  return t ? (Object.keys(GRAVEDAD).find((c) => c === t) ?? null) : null;
}

const json = (r: RespuestaAgente, status = 200) => Response.json(r, { status });

function donde(c: CrimenLlamada): string {
  return c.lugar.nombre ? `${c.lugar.nombre}${c.lugar.comuna ? `, ${c.lugar.comuna}` : ""}` : c.lugar.texto;
}

/** El mensaje para el agente según qué tan bien quedó ubicado. */
export function mensajeDe(c: CrimenLlamada): string {
  const hecho = c.version > 1 ? "Actualizado" : "Registrado";
  const l = c.lugar;
  if (l.opciones?.length) {
    return `${hecho}: ${c.tipo}. Hay varias esquinas con ese nombre (${l.opciones.join("; ")}). Pregunta en qué comuna fue y vuelve a llamar a la tool con la comuna.`;
  }
  if (l.precision === "sin_ubicar") {
    return `${hecho}: ${c.tipo}. Todavía no lo ubico en el mapa. Pide una esquina o un lugar conocido cercano.`;
  }
  if (l.precision === "comuna") {
    return `${hecho}: ${c.tipo}, aproximado al centro de ${l.comuna}. Pide una esquina para ubicarlo mejor.`;
  }
  return `${hecho}: ${c.tipo} en ${donde(c)}. Las centrales ya lo ven en el mapa.`;
}

export async function manejarAgente(request: Request, env: AgenteEnv, deps: DepsTwilio = depsTwilio(env)): Promise<Response> {
  const secreto = env.VOZ_SECRETO;
  if (!secreto) return new Response("La puerta del agente de voz no está configurada", { status: 503 });
  if (request.method !== "POST") return new Response("Método no permitido", { status: 405 });
  // Se acepta con o sin el prefijo "Bearer " (en el panel de ElevenLabs es fácil pegar solo el valor).
  const auth = (request.headers.get("authorization") ?? "").trim().replace(/^Bearer\s+/i, "");
  if (!igualesSeguro(auth, secreto)) {
    console.warn(`voz: 401 en el agente (header ${auth ? `de ${auth.length} caracteres` : "ausente"}, se esperan ${secreto.length})`);
    return new Response("No autorizado", { status: 401 });
  }

  const cuerpo = (await request.json().catch(() => null)) as CuerpoTool | null;
  const conversacion = texto(cuerpo?.conversation_id, 120);
  if (!cuerpo || !conversacion || !/^[\w-]+$/.test(conversacion)) {
    return json({ ok: false, mensaje: "Falta el id de la conversación ({{system__conversation_id}}).", faltan: [] }, 400);
  }

  if (env.VOZ_LINEA?.trim().toLowerCase() === "cerrada") {
    return json({
      ok: false,
      mensaje: "La línea de Argos está cerrada en este momento. Pide que vuelva a llamar más tarde, despídete y termina la llamada.",
      faltan: [],
    });
  }

  // Lista blanca: el número no se guarda; solo se compara.
  const permitidos = numerosPermitidos(env.VOZ_NUMEROS);
  const llamante = texto(cuerpo.llamante, 40);
  if (permitidos.size && llamante && !permitidos.has(soloDigitos(llamante))) {
    return json({
      ok: false,
      mensaje: "Este número no está autorizado para registrar denuncias en Argos. Despídete y termina la llamada.",
      faltan: [],
    });
  }

  const previo = await deps.almacen.obtener(`LLA-${conversacion}`);
  const tipo = texto(cuerpo.tipo, 80) ?? previo?.tipo ?? null;
  const lugar = texto(cuerpo.lugar, 200) ?? previo?.lugar.texto ?? null;
  if (!tipo || !lugar) {
    const falta = [!tipo && "qué pasó", !lugar && "dónde ocurrió (una esquina o un lugar conocido)"].filter(Boolean) as string[];
    return json({ ok: false, mensaje: `Todavía no se registra. Falta ${falta.join(" y ")}.`, faltan: falta });
  }

  const crimen = await guardar(
    {
      conversation_id: conversacion,
      tipo,
      lugar,
      // La comuna anterior solo vale si el lugar no cambió.
      comuna: texto(cuerpo.comuna, 60) ?? (previo && previo.lugar.texto === lugar ? previo.lugar.comuna : null),
      huida: texto(cuerpo.huida, 200) ?? previo?.huida ?? null,
      vehiculo: texto(cuerpo.vehiculo, 120) ?? previo?.vehiculo ?? null,
      personas: personas(cuerpo.personas) ?? previo?.personas ?? null,
      arma: arma(cuerpo.arma, previo?.arma),
      descripcion: texto(cuerpo.descripcion, 400) ?? previo?.descripcion ?? null,
    },
    deps,
    categoria(cuerpo.categoria),
    FUENTE_AGENTE,
  );
  return json({
    ok: true,
    mensaje: mensajeDe(crimen),
    faltan: faltantes(crimen),
    id: crimen.id,
    version: crimen.version,
    en_mapa: crimen.lugar.lat !== null,
  });
}
