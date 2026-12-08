import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  armaDe,
  detallesDe,
  firmaTwilio,
  llamarDenunciante,
  manejarTwilio,
  separarComuna,
  type TwilioEnv,
} from "../src/voz-twilio";
import { categoriaDe, incidentesDeLlamadas, ubicar, type Almacen, type DepsVoz } from "../src/voz";
import { extraerLlamada, interpretar, type Extraccion } from "../src/voz-llm";
import type { CrimenLlamada } from "../src/voz-contrato";

const TOKEN = "token-de-prueba";
const NUESTRO = "+56911112222";
const env = { DB: {} as D1Database, TWILIO_AUTH_TOKEN: TOKEN, VOZ_NUMEROS: "+56 9 1111 2222" } satisfies TwilioEnv;

function memoria(): Almacen & { datos: Map<string, CrimenLlamada> } {
  const datos = new Map<string, CrimenLlamada>();
  return {
    datos,
    async obtener(id) {
      return datos.get(id) ?? null;
    },
    async guardar(c) {
      datos.set(c.id, c);
    },
    async recientes(n) {
      return [...datos.values()].slice(0, n);
    },
  };
}

const deps = (): DepsVoz & { almacen: ReturnType<typeof memoria> } => ({
  almacen: memoria(),
  ahora: () => new Date("2026-12-06T21:04:00Z"),
});

/** Petición como la manda Twilio: form-urlencoded y firmada. */
async function twilio(ruta: string, campos: Record<string, string>, opciones: { firma?: string; token?: string } = {}) {
  const url = `https://hack-mcp.test${ruta}`;
  const params = { CallSid: "CA123", From: NUESTRO, To: "+15550001111", ...campos };
  const firma = opciones.firma ?? (await firmaTwilio(opciones.token ?? TOKEN, url, params));
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": firma },
    body: new URLSearchParams(params).toString(),
  });
}

/** El action del <Gather> (o el <Redirect>) sin escapar, para seguir la conversación. */
function accion(xml: string): string {
  const m = xml.match(/<Gather[^>]* action="([^"]+)"/);
  assert.ok(m, `no hay Gather en ${xml}`);
  return m[1].replace(/&amp;/g, "&");
}

describe("firma de Twilio", () => {
  test("mismo algoritmo que la documentación de Twilio (url + parámetros ordenados, HMAC-SHA1, base64)", async () => {
    // Vector de https://www.twilio.com/docs/usage/security#validating-requests
    const firma = await firmaTwilio("12345", "https://example.com/myapp.php?foo=1&bar=2", {
      CallSid: "CA1234567890ABCDE",
      Caller: "+14158675310",
      Digits: "1234",
      From: "+14158675310",
      To: "+18005551212",
    });
    assert.equal(firma, "L/OH5YylLD5NRKLltdqwSvS0BnU=");
  });

  test("sin firma válida responde 403 y no guarda nada", async () => {
    const d = deps();
    const r = await manejarTwilio(await twilio("/voz/entrante", {}, { firma: "falsa" }), env, d);
    assert.equal(r.status, 403);
    const r2 = await manejarTwilio(await twilio("/voz/entrante", {}, { token: "otro" }), env, d);
    assert.equal(r2.status, 403);
  });
});

describe("puerta de voz con Twilio", () => {
  test("sin configurar dice que la línea no está configurada y corta", async () => {
    const r = await manejarTwilio(await twilio("/voz/entrante", {}), { DB: {} as D1Database }, deps());
    const xml = await r.text();
    assert.match(xml, /no está configurada/);
    assert.match(xml, /<Hangup\/>/);
  });

  test("la voz se presenta como Argos al contestar, al rechazar y al despedirse", async () => {
    const saludo = await (await manejarTwilio(await twilio("/voz/entrante", {}), env, deps())).text();
    assert.match(saludo, /te habla Argos/);
    assert.match(saludo, /<Say voice="Polly\.Andres-Generative" language="es-MX">/); // voz de hombre
    assert.match(saludo, /<Gather/);
    const rechazo = await (
      await manejarTwilio(await twilio("/voz/entrante", { From: "+56900000000" }), env, deps())
    ).text();
    assert.match(rechazo, /en Argos/);
    const sinConfigurar = await (
      await manejarTwilio(await twilio("/voz/entrante", {}), { DB: {} as D1Database }, deps())
    ).text();
    assert.match(sinConfigurar, /línea de Argos/);
  });

  test("un número fuera de la lista blanca no entra", async () => {
    const r = await manejarTwilio(await twilio("/voz/entrante", { From: "+56900000000" }), env, deps());
    const xml = await r.text();
    assert.match(xml, /no está autorizado/);
    assert.match(xml, /<Hangup\/>/);
    assert.doesNotMatch(xml, /<Gather/);
  });

  test("la llamada completa registra el crimen, lo ubica y lo actualiza con los detalles", async () => {
    const d = deps();
    let xml = await (await manejarTwilio(await twilio("/voz/entrante", {}), env, d)).text();
    assert.match(xml, /<Gather input="speech" language="es-CL"/);
    assert.equal(accion(xml), "/voz/twilio/que");

    xml = await (await manejarTwilio(await twilio(accion(xml), { SpeechResult: "Me hicieron un portonazo." }), env, d)).text();
    const donde = accion(xml);
    assert.match(donde, /^\/voz\/twilio\/donde\?que=/);
    assert.equal(d.almacen.datos.size, 0);

    xml = await (
      await manejarTwilio(await twilio(donde, { SpeechResult: "Kennedy con Manquehue, en Las Condes." }), env, d)
    ).text();
    const c1 = d.almacen.datos.get("LLA-CA123")!;
    assert.ok(c1, "se guardó el crimen");
    assert.equal(c1.fuente, "Llamada a la central (Twilio)");
    assert.equal(c1.categoria, "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
    assert.equal(c1.gravedad, 6);
    assert.notEqual(c1.lugar.precision, "sin_ubicar");
    assert.equal(c1.lugar.comuna, "Las Condes");
    assert.equal(c1.simulado, true); // contrato con hack-agents
    assert.match(xml, /Registrado: Me hicieron un portonazo/);
    const detalles = accion(xml);
    assert.match(detalles, /^\/voz\/twilio\/detalles\?que=.+&donde=/);

    xml = await (
      await manejarTwilio(
        await twilio(detalles, {
          SpeechResult: "Se fueron en un sedán gris por Kennedy hacia el poniente, tenían una pistola.",
        }),
        env,
        d,
      )
    ).text();
    const c2 = d.almacen.datos.get("LLA-CA123")!;
    assert.equal(c2.version, 2);
    assert.equal(c2.vehiculo, "sedan gris");
    assert.match(c2.huida ?? "", /^por kennedy hacia el poniente/);
    assert.equal(c2.arma, "si");
    assert.equal(c2.recibido_en, c1.recibido_en);
    assert.match(xml, /<Hangup\/>/);
  });

  test("si no escucha nada, repite la pregunta y después corta", async () => {
    const d = deps();
    let xml = await (await manejarTwilio(await twilio("/voz/twilio/que", {}), env, d)).text();
    const re = xml.match(/<Redirect method="POST">([^<]+)<\/Redirect>/)![1].replace(/&amp;/g, "&");
    assert.equal(re, "/voz/twilio/que?intento=2");
    xml = await (await manejarTwilio(await twilio("/voz/twilio/que?intento=3", {}), env, d)).text();
    assert.match(xml, /No te escuché/);
    assert.match(xml, /<Hangup\/>/);
  });

  test("escapa lo que dijo la persona dentro del TwiML", async () => {
    const xml = await (
      await manejarTwilio(await twilio("/voz/twilio/que", { SpeechResult: 'robo <con> "intimidación" & golpes' }), env, deps())
    ).text();
    assert.doesNotMatch(xml, /<con>/);
    assert.match(accion(xml), /que=robo\+%3Ccon%3E/);
  });
});

describe("lo que se entiende de la llamada", () => {
  test("separa la comuna del lugar", () => {
    assert.deepEqual(separarComuna("Kennedy con Manquehue en Las Condes."), { lugar: "Kennedy con Manquehue", comuna: "Las Condes" });
    assert.deepEqual(separarComuna("Apoquindo y Tobalaba"), { lugar: "Apoquindo y Tobalaba", comuna: null });
    assert.equal(separarComuna("en la comuna de Ñuñoa").comuna, "Ñuñoa");
  });

  test("arma", () => {
    assert.equal(armaDe("tenía un cuchillo"), "si");
    assert.equal(armaDe("no vi ningún arma"), "no");
    assert.equal(armaDe("se fueron corriendo"), "no_se_sabe");
    assert.equal(armaDe("se fueron corriendo", "si"), "si");
  });

  test("vehículo y huida", () => {
    assert.deepEqual(detallesDe("en una camioneta blanca hacia Vitacura"), {
      vehiculo: "camioneta blanca",
      huida: "hacia vitacura",
    });
    assert.deepEqual(detallesDe("a pie"), { vehiculo: null, huida: null });
  });
});

describe("llamada saliente (llamar_denunciante)", () => {
  const envSaliente = { ...env, TWILIO_ACCOUNT_SID: "AC123", VOZ_NUMEROS: "+56 9 1111 2222, +56 9 3333 4444" } satisfies TwilioEnv;

  function falsoTwilio() {
    const pedidos: { url: string; init?: RequestInit }[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      pedidos.push({ url: String(url), init });
      if (String(url).includes("IncomingPhoneNumbers")) {
        return Response.json({ incoming_phone_numbers: [{ phone_number: "+15550001111" }] });
      }
      return Response.json({ sid: "CAsaliente", status: "queued" }, { status: 201 });
    }) as typeof fetch;
    return { f, pedidos };
  }

  test("llama al primero de la lista desde el número de la cuenta y vuelve a /voz/entrante", async () => {
    const { f, pedidos } = falsoTwilio();
    const r = await llamarDenunciante(envSaliente, "https://hack-mcp.test/", undefined, f);
    assert.equal(r.llamada_sid, "CAsaliente");
    assert.equal(r.desde, "+15550001111");
    assert.equal(r.a, "+569 …2222");
    const llamada = pedidos.at(-1)!;
    assert.equal(llamada.url, "https://api.twilio.com/2010-04-01/Accounts/AC123/Calls.json");
    const cuerpo = new URLSearchParams(String(llamada.init!.body));
    assert.equal(cuerpo.get("To"), "+56911112222");
    assert.equal(cuerpo.get("From"), "+15550001111");
    assert.equal(cuerpo.get("Url"), "https://hack-mcp.test/voz/entrante");
    assert.equal(cuerpo.get("MachineDetection"), "Enable");
    assert.equal(new Headers(llamada.init!.headers).get("authorization"), `Basic ${btoa(`AC123:${TOKEN}`)}`);
  });

  test("con TWILIO_NUMERO no consulta la cuenta, y llama a otro número de la lista", async () => {
    const { f, pedidos } = falsoTwilio();
    await llamarDenunciante({ ...envSaliente, TWILIO_NUMERO: "+15559998888" }, "https://x.test", "+56933334444", f);
    assert.equal(pedidos.length, 1);
    assert.equal(new URLSearchParams(String(pedidos[0].init!.body)).get("To"), "+56933334444");
  });

  test("no llama a números fuera de la lista ni sin configurar", async () => {
    const { f, pedidos } = falsoTwilio();
    await assert.rejects(llamarDenunciante(envSaliente, "https://x.test", "+56900000000", f), /lista blanca/);
    await assert.rejects(llamarDenunciante({ ...env }, "https://x.test", undefined, f), /no está configurada/);
    assert.equal(pedidos.length, 0);
  });

  test("al contestar, la lista blanca se revisa con el número llamado (To)", async () => {
    for (const AnsweredBy of ["human", "unknown"]) {
      const saliente = { Direction: "outbound-api", From: "+15550001111", To: NUESTRO, AnsweredBy };
      const xml = await (await manejarTwilio(await twilio("/voz/entrante", saliente), env, deps())).text();
      assert.match(xml, /<Gather/);
    }
    const ajeno = { Direction: "outbound-api", From: NUESTRO, To: "+56900000000" };
    const xml2 = await (await manejarTwilio(await twilio("/voz/entrante", ajeno), env, deps())).text();
    assert.match(xml2, /no está autorizado/);
  });

  test("corta sin preguntar si Twilio detecta una contestadora o fax", async () => {
    for (const AnsweredBy of ["machine_start", "machine_end_beep", "fax"]) {
      const d = deps();
      const saliente = { Direction: "outbound-api", From: "+15550001111", To: NUESTRO, AnsweredBy };
      const xml = await (await manejarTwilio(await twilio("/voz/entrante", saliente), env, d)).text();
      assert.match(xml, /<Response><Hangup\/><\/Response>/);
      assert.equal(d.almacen.datos.size, 0);
    }
  });

  test("corta si la respuesta a qué pasó es un saludo de buzón", async () => {
    for (const SpeechResult of [
      "Your call has been forwarded to voice mail. At the tone, please record your message.",
      "Forwarded to voicemail.",
      "Please record your message.",
      "At the tone.",
      "Buzón de voz.",
      "Deje su mensaje.",
      "Después del tono.",
      "No está disponible.",
    ]) {
      const d = deps();
      const saliente = { Direction: "outbound-api", From: "+15550001111", To: NUESTRO, SpeechResult };
      const xml = await (await manejarTwilio(await twilio("/voz/twilio/que", saliente), env, d)).text();
      assert.match(xml, /<Response><Hangup\/><\/Response>/, SpeechResult);
      assert.equal(d.almacen.datos.size, 0);
    }
  });
});

describe("extracción con LLM (Mistral)", () => {
  const extraccion: Extraccion = {
    tipo: "portonazo",
    categoria: "ROBOS CON VIOLENCIA E INTIMIDACIÓN",
    lugar: "Kennedy con Manquehue",
    comuna: "Las Condes",
    huida: "por Kennedy hacia el poniente",
    vehiculo: "sedán gris",
    personas: 2,
    arma: "si",
    modelo: "prueba",
  };

  test("con LLM, el crimen toma tipo, categoría, lugar y detalles del modelo", async () => {
    const pedidos: unknown[] = [];
    const d = { ...deps(), extraer: async (t: unknown) => (pedidos.push(t), extraccion) };
    const xml = await (
      await manejarTwilio(
        await twilio("/voz/twilio/donde?que=me+hicieron+un+p%C3%B3rtico", { SpeechResult: "en kennedy con manquehue" }),
        env,
        d,
      )
    ).text();
    const c = d.almacen.datos.get("LLA-CA123")!;
    assert.equal(c.tipo, "portonazo");
    assert.equal(c.gravedad, 6);
    assert.equal(c.lugar.comuna, "Las Condes");
    assert.notEqual(c.lugar.lat, null);
    assert.equal(c.vehiculo, "sedán gris");
    assert.equal(c.arma, "si");
    assert.equal(c.descripcion, "me hicieron un pórtico");
    assert.match(xml, /Registrado: portonazo/);
    assert.deepEqual(pedidos[0], { que: "me hicieron un pórtico", donde: "en kennedy con manquehue" });
  });

  test("si el LLM falla, siguen las reglas", async () => {
    const d = { ...deps(), extraer: async () => null };
    await manejarTwilio(
      await twilio("/voz/twilio/donde?que=me+asaltaron", { SpeechResult: "Kennedy con Manquehue en Las Condes" }),
      env,
      d,
    );
    const c = d.almacen.datos.get("LLA-CA123")!;
    assert.equal(c.categoria, "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
  });

  test("interpretar valida categoría y comuna contra las listas", () => {
    const e = interpretar(
      JSON.stringify({ tipo: "robo", categoria: "robos con violencia e intimidacion", comuna: "las condes", lugar: "null", personas: 99, arma: "quizas" }),
      "m",
    )!;
    assert.equal(e.categoria, "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
    assert.equal(e.comuna, "Las Condes");
    assert.equal(e.lugar, null);
    assert.equal(e.personas, null);
    assert.equal(e.arma, "no_se_sabe");
    assert.equal(interpretar(JSON.stringify({ categoria: "INVENTADA", tipo: "x" }), "m")!.categoria, null);
    assert.equal(interpretar("no es json", "m"), null);
  });

  test("extraerLlamada llama a la API compatible con OpenAI y sin clave no hace nada", async () => {
    let cuerpo: { model: string; messages: { content: string }[] } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      assert.equal(url, "https://api.mistral.ai/v1/chat/completions");
      cuerpo = JSON.parse(String(init.body));
      return Response.json({ choices: [{ message: { content: JSON.stringify({ tipo: "portonazo", arma: "si" }) } }] });
    }) as unknown as typeof fetch;
    const e = await extraerLlamada({ LLM_API_KEY: "k" }, { que: "me hicieron un portonazo" }, f);
    assert.equal(e?.tipo, "portonazo");
    assert.equal(cuerpo!.model, "mistral-small-latest");
    assert.match(cuerpo!.messages[1].content, /portonazo/);
    assert.equal(await extraerLlamada({}, { que: "x" }, f), null);
  });
});

describe("ubicación aproximada y reglas", () => {
  test("si solo se sabe la comuna, queda al centro de la comuna como aproximado", async () => {
    const l = await ubicar("Avenida la plaza", "Las Condes");
    assert.equal(l.precision, "comuna");
    assert.equal(l.comuna, "Las Condes");
    assert.ok(l.lat! < -33.3 && l.lat! > -33.5 && l.lon! < -70.4 && l.lon! > -70.65);
  });

  test("'me asaltaron' tiene categoría", () => {
    assert.equal(categoriaDe("Me asaltaron en la universidad"), "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
  });
});

describe("llamadas en el mapa", () => {
  test("solo las que tienen punto y están en la ventana, con gravedad del mapa y distancia", async () => {
    const d = deps();
    await manejarTwilio(
      await twilio("/voz/twilio/donde?que=me+hicieron+un+portonazo", { SpeechResult: "Kennedy con Manquehue en Las Condes" }),
      env,
      d,
    );
    await manejarTwilio(
      await twilio("/voz/twilio/donde?que=algo+raro", { SpeechResult: "no sé dónde", CallSid: "CA999" }),
      env,
      d,
    );
    const crimenes = [...d.almacen.datos.values()];
    const desde = Date.parse("2026-12-06T20:00:00Z");
    const mapa = incidentesDeLlamadas(crimenes, desde, { lng: -70.578, lat: -33.404 });
    assert.equal(mapa.length, 1);
    assert.equal(mapa[0].gravedad, "alta");
    assert.equal(mapa[0].reportado_por, "Llamada a la central");
    assert.equal(mapa[0].comuna, "Las Condes");
    assert.ok(mapa[0].distancia_m! < 1500);
    assert.equal(incidentesDeLlamadas(crimenes, Date.parse("2026-12-06T22:00:00Z")).length, 0);
  });
});
