// Puerta de voz con Twilio Voice (D29): Twilio transcribe con <Gather input="speech"> y este worker
// (argos-voz) entiende lo dicho (reglas y, si hay clave, Mistral) y arma el crimen (crimen.ts).
//
//   POST /voz/entrante          Webhook "A call comes in" del número. Revisa la lista blanca y pregunta qué pasó.
//   POST /voz/twilio/que        Respuesta a "¿qué pasó?". Pregunta dónde.
//   POST /voz/twilio/donde      Respuesta a "¿dónde?". Registra el crimen y pide huida, vehículo y arma.
//   POST /voz/twilio/comuna     Solo si la esquina es ambigua: la comuna.
//   POST /voz/twilio/detalles   Huida, vehículo y arma. Actualiza el crimen y corta.
//
// También sirve para llamadas salientes: la tool MCP llamar_denunciante le pide a argos-voz (por RPC,
// ver index.ts) que Twilio llame a un número de la lista blanca, y Twilio sigue el mismo flujo desde
// /voz/entrante.
// En trial así no hay llamada internacional: Twilio llama a un número verificado del mismo país.
//
// Funciona en cuentas trial: no usa <ConversationRelay>, <Stream> ni <Record>, que ahí están bloqueados.
// Toda petición debe venir firmada por Twilio (X-Twilio-Signature con TWILIO_AUTH_TOKEN). Sin
// TWILIO_AUTH_TOKEN ni VOZ_NUMEROS, la línea dice que no está configurada y corta: por defecto no entra nada.
//
// Privacidad (Ley 21.719): el número que llama solo se compara con la lista blanca. El id de la
// llamada es el CallSid de Twilio. No se graba audio; el texto pasa por sinDatosPersonales.

import { normalizar } from "../../shared/texto";
import { faltantes, type CrimenLlamada, type EntradaLlamada } from "../../shared/voz/contrato";
import {
  NOMBRES_COMUNAS,
  almacenD1,
  armarCrimen,
  geocodificadorMapbox,
  numerosPermitidos,
  soloDigitos,
  type Almacen,
  type Geocodificador,
} from "./crimen";
import { extraerLlamada, type Extraccion, type LlmEnv, type TextosLlamada } from "./llm";

/** Un error que se le puede mostrar al operador tal cual (el MCP lo devuelve como texto). */
export class ErrorLlamada extends Error {}

export interface TwilioEnv extends LlmEnv {
  /** D1 `argos`: tabla crimenes_llamada (la escribe este Worker, la lee argos-mcp). */
  DB: D1Database;
  /** Token público de Mapbox, para el geocodificador. */
  MAPBOX_TOKEN?: string;
  /** Lista blanca: números separados por coma, en cualquier formato ("+56 9 1234 5678, ..."). Secret. */
  VOZ_NUMEROS?: string;
  /** argos-agents por service binding: el crimen entra al mundo vivo. Si falta, solo se guarda aquí. */
  AGENTS?: Fetcher;
  /** Auth Token de la cuenta de Twilio, para validar X-Twilio-Signature. Solo como secret. */
  TWILIO_AUTH_TOKEN?: string;
  /** Account SID (AC...), para llamar con la API de Calls. Secret. */
  TWILIO_ACCOUNT_SID?: string;
  /** Número de Twilio desde el que se llama (+1...). Si falta, se usa el primero de la cuenta. */
  TWILIO_NUMERO?: string;
  /** URL pública de este Worker (la que alcanza Twilio), para las llamadas salientes. */
  VOZ_URL_PUBLICA?: string;
}

/** Idioma del reconocimiento de voz (Google STT vía Twilio) y de la voz que habla. */
const IDIOMA_STT = "es-CL";
const IDIOMA_VOZ = "es-MX";
const MAX_INTENTOS = 2;
const SALUDO_BUZON = /\b(FORWARDED TO VOICE ?MAIL|RECORD YOUR MESSAGE|AT THE TONE|BUZON DE VOZ|DEJE SU MENSAJE|DESPUES DEL TONO|NO ESTA DISPONIBLE)\b/;
const PISTAS = [
  "portonazo", "encerrona", "turbazo", "motochorro", "lanzazo", "asalto", "robo", "balacera",
  "Kennedy", "Manquehue", "Apoquindo", "Tobalaba", "Vitacura", "Las Condes", "Providencia",
  "Ñuñoa", "Santiago", "Costanera", "Américo Vespucio", "esquina",
].join(",");

// ---- Firma de Twilio ----

/**
 * X-Twilio-Signature: Base64(HMAC-SHA1(authToken, url + cada parámetro POST como clave+valor,
 * ordenados por clave)). https://www.twilio.com/docs/usage/security#validating-requests
 */
export async function firmaTwilio(authToken: string, url: string, params: Record<string, string>): Promise<string> {
  const datos = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const clave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authToken),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const firma = new Uint8Array(await crypto.subtle.sign("HMAC", clave, new TextEncoder().encode(datos)));
  let binario = "";
  for (const b of firma) binario += String.fromCharCode(b);
  return btoa(binario);
}

function igualesSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---- Lo que se entiende de lo que dijo la persona ----

// Las más largas primero: "Estación Central" antes que "Central".
const COMUNAS_POR_LARGO = [...NOMBRES_COMUNAS].sort((a, b) => b.length - a.length);

/** Quita puntuación que agrega el reconocimiento de voz ("Kennedy con Manquehue."). */
export function limpiar(texto: string | null | undefined): string {
  return (texto ?? "").replace(/[.,;:¿?¡!"]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Separa la comuna del lugar: "Kennedy con Manquehue en Las Condes" → lugar "Kennedy con
 * Manquehue", comuna "Las Condes". Si no dice comuna, la devuelve null.
 */
export function separarComuna(texto: string): { lugar: string; comuna: string | null } {
  const limpio = limpiar(texto);
  const n = normalizar(limpio);
  for (const comuna of COMUNAS_POR_LARGO) {
    const c = normalizar(comuna);
    const i = n.search(new RegExp(`(^| )${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`));
    if (i < 0) continue;
    // Lo que va antes de la comuna, sin el conector ("en", "de la comuna de").
    const antes = limpio
      .slice(0, i)
      .replace(/\s*(,|\b(en|de)(\s+la)?(\s+comuna)?(\s+de)?)\s*$/i, "")
      .trim();
    return { lugar: antes || limpio, comuna };
  }
  return { lugar: limpio, comuna: null };
}

/** Si la persona dijo que vio un arma (o que no). */
export function armaDe(texto: string, previo: EntradaLlamada["arma"] = "no_se_sabe"): EntradaLlamada["arma"] {
  const t = normalizar(texto);
  if (/\b(SIN ARMAS?|NO (VI|VIMOS|TENIA|TENIAN|HABIA|LLEVABA|LLEVABAN|ANDABA|ANDABAN)( NINGUN| NINGUNA| UN| UNA)? ARMAS?|NINGUN ARMA|NO SE VIO (NINGUN |UN )?ARMA|DESARMAD)/.test(t)) return "no";
  if (/\b(ARMAS?|PISTOLAS?|REVOLVER|CUCHILLOS?|ESCOPETAS?|FUSIL|DISPAR\w*|BALAZOS?|BALACERA|ARMADOS?)\b/.test(t)) return "si";
  return previo;
}

const VEHICULOS =
  /\b(auto|autos|sedan|camioneta|moto|motos|motocicleta|furgon|camion|taxi|jeep|suv|bicicleta|scooter|hatchback|station)\b/;

/** "Se fueron en un sedán gris por Kennedy" → vehículo "sedan gris", huida "por Kennedy". */
export function detallesDe(texto: string): { vehiculo: string | null; huida: string | null } {
  const t = limpiar(texto)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  const v = t.match(VEHICULOS);
  const vehiculo = v
    ? t
        .slice(v.index)
        .split(/\s(?:hacia|por|rumbo|en direccion|direccion|y se|y huy|y arranc|y escap|con\s+(?:una?\s+)?(?:arma|pistola|cuchillo))\b/)[0]
        .trim()
        .slice(0, 120)
    : null;
  const h = t.match(/\b(hacia|por|rumbo a|en direccion a|direccion)\s.+/);
  const huida = h ? h[0].split(/\s(?:en una?\s|y (?:no |si )?(?:vi|tenia|llevaba|andaba))/)[0].trim().slice(0, 200) : null;
  return { vehiculo, huida };
}

// ---- TwiML ----

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function twiml(cuerpo: string): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${cuerpo}</Response>`, {
    headers: { "Content-Type": "text/xml; charset=utf-8" },
  });
}

/**
 * Voz masculina en español, generativa (la más natural de Amazon Polly en Twilio; en beta pública).
 * Si fallara, volver a "Polly.Andres-Neural" o probar "Polly.Pedro-Generative" (es-US).
 */
const VOZ = "Polly.Andres-Generative";
const decir = (texto: string) => `<Say voice="${VOZ}" language="${IDIOMA_VOZ}">${xml(texto)}</Say>`;

type Paso = "que" | "donde" | "comuna" | "detalles";

const PREGUNTAS: Record<Paso, string> = {
  que: "Hola, te habla Argos, el servicio de seguridad por comuna. Cuéntame qué pasó.",
  donde: "¿Dónde ocurrió? Dime una esquina, por ejemplo Kennedy con Manquehue, y la comuna si la sabes.",
  comuna: "Hay varias esquinas con ese nombre. ¿En qué comuna fue?",
  detalles: "¿Hacia dónde huyeron, en qué vehículo, con la patente si la viste, y viste algún arma?",
};

function rutaPaso(paso: Paso, extra: Record<string, string> = {}, intento = 0): string {
  const qs = new URLSearchParams({ ...extra, ...(intento ? { intento: String(intento) } : {}) }).toString();
  return `/voz/twilio/${paso}${qs ? `?${qs}` : ""}`;
}

/** Pregunta con <Gather>. Si no hay respuesta, vuelve al mismo paso (hasta MAX_INTENTOS) y corta. */
function preguntar(paso: Paso, extra: Record<string, string> = {}, intento = 0, antes = ""): Response {
  if (intento > MAX_INTENTOS) {
    return twiml(decir("No te escuché. Vuelve a llamar a Argos cuando puedas. Adiós.") + "<Hangup/>");
  }
  const accion = xml(rutaPaso(paso, extra));
  const reintento = xml(rutaPaso(paso, extra, intento + 1));
  return twiml(
    (antes ? decir(antes) : "") +
      `<Gather input="speech" language="${IDIOMA_STT}" speechTimeout="auto" hints="${xml(PISTAS)}" ` +
      `action="${accion}" method="POST">${decir(PREGUNTAS[paso])}</Gather>` +
      `<Redirect method="POST">${reintento}</Redirect>`,
  );
}

function dondeDicho(c: CrimenLlamada): string {
  return c.lugar.nombre ? `${c.lugar.nombre}${c.lugar.comuna ? `, ${c.lugar.comuna}` : ""}` : c.lugar.texto;
}

// ---- Handler ----

/** Rutas de Twilio: /voz/entrante y /voz/twilio/*. */
export function esRutaTwilio(pathname: string): boolean {
  return pathname === "/voz/entrante" || pathname.startsWith("/voz/twilio/");
}

export interface DepsTwilio {
  almacen: Almacen;
  geocodificar?: Geocodificador;
  reenviar?: (c: CrimenLlamada) => Promise<void>;
  ahora?: () => Date;
  /** Extracción con LLM (Mistral). Si falta o devuelve null, se usan las reglas. */
  extraer?: (t: TextosLlamada) => Promise<Extraccion | null>;
}

export function depsTwilio(env: TwilioEnv): DepsTwilio {
  return {
    extraer: env.LLM_API_KEY ? (t) => extraerLlamada(env, t) : undefined,
    almacen: almacenD1(env.DB),
    geocodificar: env.MAPBOX_TOKEN ? geocodificadorMapbox(env.MAPBOX_TOKEN) : undefined,
    reenviar: env.AGENTS
      ? async (c) => {
          const r = await env.AGENTS!.fetch("https://agents/voz/crimen", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(c),
          });
          if (!r.ok) throw new Error(`argos-agents respondió ${r.status}`);
        }
      : undefined,
  };
}

async function guardar(e: EntradaLlamada, deps: DepsTwilio, categoria?: string | null): Promise<CrimenLlamada> {
  const id = `LLA-${e.conversation_id}`;
  const anterior = await deps.almacen.obtener(id);
  const crimen = await armarCrimen(e, anterior, deps.ahora?.() ?? new Date(), deps.geocodificar, categoria ?? anterior?.categoria ?? undefined);
  await deps.almacen.guardar(crimen);
  if (deps.reenviar) {
    try {
      await deps.reenviar(crimen);
    } catch (err) {
      console.error("twilio: no se pudo reenviar a argos-agents", crimen.id, String(err));
    }
  }
  return crimen;
}

/** Lo que la persona dijo en los pasos anteriores, que viaja en la URL de cada paso (firmada por Twilio). */
function textosDe(url: URL): { que: string; donde: string } {
  return { que: url.searchParams.get("que") ?? "", donde: url.searchParams.get("donde") ?? "" };
}

/** Entrada para armarCrimen a partir de lo ya registrado en esta llamada. */
function desdePrevio(c: CrimenLlamada, cambios: Partial<EntradaLlamada>): EntradaLlamada {
  return {
    conversation_id: c.conversation_id,
    tipo: c.tipo,
    lugar: c.lugar.texto,
    comuna: c.lugar.comuna,
    huida: c.huida,
    vehiculo: c.vehiculo,
    personas: c.personas,
    arma: c.arma,
    descripcion: c.descripcion,
    ...cambios,
  };
}

export async function manejarTwilio(request: Request, env: TwilioEnv, deps: DepsTwilio = depsTwilio(env)): Promise<Response> {
  const url = new URL(request.url);
  const token = env.TWILIO_AUTH_TOKEN;
  const permitidos = numerosPermitidos(env.VOZ_NUMEROS);
  if (!token || permitidos.size === 0) {
    return twiml(decir("Esta línea de Argos todavía no está configurada. Adiós.") + "<Hangup/>");
  }
  if (request.method !== "POST") return new Response("Método no permitido", { status: 405 });

  // Una petición sin formulario no es de Twilio: se rechaza igual que una sin firma.
  const form = await request.formData().catch(() => null);
  if (!form) return new Response("Firma de Twilio no válida", { status: 403 });
  const params: Record<string, string> = {};
  form.forEach((v, k) => {
    if (typeof v === "string") params[k] = v;
  });
  const firma = request.headers.get("x-twilio-signature") ?? "";
  if (!igualesSeguro(firma, await firmaTwilio(token, request.url, params))) {
    return new Response("Firma de Twilio inválida", { status: 403 });
  }
  // La lista blanca se revisa en cada paso, no solo al inicio. El número no se guarda. En una
  // llamada saliente (llamar_denunciante) la persona es To; en una entrante, From.
  const persona = params.Direction?.startsWith("outbound") ? params.To : params.From;
  if (!permitidos.has(soloDigitos(persona ?? ""))) {
    return twiml(decir("Este número no está autorizado para registrar denuncias en Argos. Adiós.") + "<Hangup/>");
  }
  const callSid = params.CallSid;
  if (!callSid) return new Response("Falta CallSid", { status: 400 });

  const dicho = limpiar(params.SpeechResult);
  const intento = Number(url.searchParams.get("intento") ?? 0);
  const paso = url.pathname === "/voz/entrante" ? "entrante" : url.pathname.slice("/voz/twilio/".length);
  const id = `LLA-${callSid}`;

  if (paso === "entrante") {
    const contestadoPor = params.AnsweredBy;
    if (contestadoPor?.startsWith("machine_") || contestadoPor === "fax") return twiml("<Hangup/>");
    return preguntar("que");
  }

  if (paso === "que") {
    if (!dicho) return preguntar("que", {}, intento + 1);
    if (SALUDO_BUZON.test(normalizar(dicho))) return twiml("<Hangup/>");
    return preguntar("donde", { que: dicho.slice(0, 400) });
  }

  if (paso === "donde") {
    const que = url.searchParams.get("que") ?? "";
    if (!que) return preguntar("que");
    if (!dicho) return preguntar("donde", { que }, intento + 1);
    const sep = separarComuna(dicho);
    const llm = await deps.extraer?.({ que, donde: dicho });
    const crimen = await guardar(
      {
        conversation_id: callSid,
        tipo: (llm?.tipo ?? que).slice(0, 80),
        lugar: (llm?.lugar ?? (sep.lugar || dicho)).slice(0, 200),
        comuna: llm?.comuna ?? sep.comuna,
        huida: llm?.huida ?? null,
        vehiculo: llm?.vehiculo ?? null,
        personas: llm?.personas ?? null,
        arma: llm && llm.arma !== "no_se_sabe" ? llm.arma : armaDe(que),
        descripcion: que,
      },
      deps,
      llm?.categoria,
    );
    const textos = { que, donde: dicho.slice(0, 300) };
    if (crimen.lugar.opciones?.length) return preguntar("comuna", textos, 0, `Anoté ${crimen.tipo}.`);
    const ubicado =
      crimen.lugar.precision === "sin_ubicar"
        ? "Todavía no lo ubico en el mapa, pero quedó registrado."
        : crimen.lugar.precision === "comuna"
          ? "Quedó en el mapa al centro de la comuna, aproximado."
          : "Las centrales ya lo ven en el mapa.";
    return preguntar("detalles", textos, 0, `Registrado: ${crimen.tipo} en ${dondeDicho(crimen)}. ${ubicado}`);
  }

  const previo = await deps.almacen.obtener(id);
  if (!previo) return preguntar("que");

  if (paso === "comuna") {
    if (!dicho) return preguntar("comuna", textosDe(url), intento + 1);
    const { comuna } = separarComuna(`x en ${dicho}`);
    const crimen = await guardar(desdePrevio(previo, { comuna: comuna ?? dicho.slice(0, 60) }), deps);
    const ubicado = crimen.lugar.precision === "sin_ubicar" ? "Todavía no lo ubico en el mapa." : `Quedó en ${dondeDicho(crimen)}.`;
    return preguntar("detalles", textosDe(url), 0, ubicado);
  }

  if (paso === "detalles") {
    if (!dicho) return preguntar("detalles", textosDe(url), intento + 1);
    const reglas = detallesDe(dicho);
    const t = textosDe(url);
    const llm = t.que ? await deps.extraer?.({ que: t.que, donde: t.donde, detalles: dicho }) : null;
    const crimen = await guardar(
      desdePrevio(previo, {
        ...(llm
          ? {
              tipo: llm.tipo.slice(0, 80),
              // El lugar solo cambia si el LLM ve uno; si no, se conserva (y su punto).
              ...(llm.lugar ? { lugar: llm.lugar.slice(0, 200) } : {}),
              ...(llm.comuna ? { comuna: llm.comuna } : {}),
              ...(llm.personas ? { personas: llm.personas } : {}),
            }
          : {}),
        huida: llm?.huida ?? reglas.huida ?? previo.huida,
        vehiculo: llm?.vehiculo ?? reglas.vehiculo ?? previo.vehiculo,
        arma: llm && llm.arma !== "no_se_sabe" ? llm.arma : armaDe(dicho, previo.arma),
      }),
      deps,
      llm?.categoria,
    );
    const falta = faltantes(crimen).filter((f) => !f.startsWith("la comuna"));
    const cierre = falta.length
      ? `Quedó registrado. El operador va a revisar lo que falta: ${falta.join(", ")}.`
      : "Quedó registrado con todos los datos.";
    return twiml(decir(`${cierre} Gracias, Argos ya está trabajando en esto. Adiós.`) + "<Hangup/>");
  }

  return new Response("Paso desconocido", { status: 404 });
}

// ---- Llamada saliente (tool llamar_denunciante) ----

/** "+56 9 1111 2222" → "+569 …2222": para mostrar a quién se llamó sin repetir el número. */
export function enmascarar(numero: string): string {
  const d = soloDigitos(numero);
  return `+${d.slice(0, Math.max(0, d.length - 8))} …${d.slice(-4)}`;
}

export interface LlamadaSaliente {
  llamada_sid: string;
  estado: string;
  a: string;
  desde: string;
}

/**
 * Pide a Twilio que llame a un número de la lista blanca (VOZ_NUMEROS). Al contestar, Twilio pide
 * /voz/entrante y sigue el mismo flujo que una llamada entrante. Sin `numero`, llama al primero.
 */
export async function llamarDenunciante(
  env: TwilioEnv,
  urlPublica: string,
  numero?: string,
  f: typeof fetch = fetch,
): Promise<LlamadaSaliente> {
  const sid = env.TWILIO_ACCOUNT_SID;
  const token = env.TWILIO_AUTH_TOKEN;
  const lista = (env.VOZ_NUMEROS ?? "").split(",").map((n) => n.trim()).filter((n) => soloDigitos(n).length >= 8);
  if (!sid || !token || !lista.length) {
    throw new ErrorLlamada(
      "La llamada saliente no está configurada: faltan los secrets TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN o VOZ_NUMEROS.",
    );
  }
  const destino = numero ? lista.find((n) => soloDigitos(n) === soloDigitos(numero)) : lista[0];
  if (!destino) {
    throw new ErrorLlamada("Ese número no está en la lista blanca de la demo (VOZ_NUMEROS): solo se llama a esos.");
  }
  const auth = `Basic ${btoa(`${sid}:${token}`)}`;
  const api = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}`;

  let desde = env.TWILIO_NUMERO;
  if (!desde) {
    const r = await f(`${api}/IncomingPhoneNumbers.json?PageSize=1`, { headers: { authorization: auth } });
    if (!r.ok) throw new ErrorLlamada(`Twilio rechazó la consulta del número (${r.status}). Revisa TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN.`);
    const cuerpo = (await r.json()) as { incoming_phone_numbers?: { phone_number: string }[] };
    desde = cuerpo.incoming_phone_numbers?.[0]?.phone_number;
    if (!desde) throw new ErrorLlamada("La cuenta de Twilio no tiene un número. Configura TWILIO_NUMERO.");
  }

  const r = await f(`${api}/Calls.json`, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      To: `+${soloDigitos(destino)}`,
      From: desde,
      Url: `${urlPublica.replace(/\/$/, "")}/voz/entrante`,
      Method: "POST",
      MachineDetection: "Enable",
    }).toString(),
  });
  const cuerpo = (await r.json().catch(() => ({}))) as { sid?: string; status?: string; message?: string; code?: number };
  if (!r.ok || !cuerpo.sid) {
    throw new ErrorLlamada(
      `Twilio no pudo llamar (${r.status}${cuerpo.code ? `, código ${cuerpo.code}` : ""}): ${cuerpo.message ?? "sin detalle"}.`,
    );
  }
  return { llamada_sid: cuerpo.sid, estado: cuerpo.status ?? "queued", a: enmascarar(destino), desde };
}
