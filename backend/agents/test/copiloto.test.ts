// Pruebas del copiloto de voz: reglas, pregunta que falta, LLM con respaldo y Señal.
// Dueño: central. Todo corre sin red.

import { describe, expect, it } from "vitest";
import { Presupuesto } from "../src/clientes/llm";
import { senalSchema, type DatosExtraidos } from "../src/contrato";
import { combinar, extraerDatos, mensajeUsuario } from "../src/copiloto/extraer";
import {
  agregarSegmento,
  comunasMencionadas,
  construirSenal,
  enCurso,
  firmaDatos,
  idSenalLlamada,
  LIMITES_COPILOTO,
  nuevaLlamada,
  terminar,
  turnoSenal,
} from "../src/copiloto/llamada";
import { armarSugerencia, campoQueFalta, listaParaSenal, PREGUNTAS, preguntaQueFalta } from "../src/copiloto/preguntas";
import { datosVacios, extraerPorReglas, plegar, sanear } from "../src/copiloto/reglas";

/** El guion de la demo (docs/research/10-voz-intake.md, sección 7). */
const GUION = [
  "¿Central Las Condes? Sí, dígame. Hola, tengo una denuncia. Se llevaron a mi primo, un portonazo...",
  "...en la Av. Kennedy, cerca de Vitacura. Viene un auto gris...",
  "...dos personas, una con un arma a la vista...",
  "...se van hacia el poniente. No sé si es un auto...",
  "...ah, perdón, no, son tres personas, no dos...",
  "...y el auto es gris oscuro, no gris claro...",
  "...Av. Kennedy, al poniente. Ya se fueron.",
];

const replay = { MODO: "replay" as const };

describe("reglas de extracción", () => {
  it("extrae el guion completo y respeta las correcciones", () => {
    const d = extraerPorReglas(GUION);
    expect(d.tipo).toBe("robo_vehiculo");
    expect(d.arma).toBe(true);
    expect(d.ocupantes).toBe(3);
    expect(d.vehiculo?.color).toBe("gris oscuro");
    expect(d.vehiculo?.descripcion).toBe("auto");
    expect(d.huida?.direccion).toBe("poniente");
    expect(d.huida?.punto).toBe("Av. Kennedy");
    expect(d.huida?.lat).toBeNull();
    expect(d.lugar).toBe("Av. Kennedy");
    expect(d.incertidumbre).toContain("vehiculo.patente");
    expect(d.incertidumbre).not.toContain("tipo");
  });

  it("no inventa: sin datos, todo null y en incertidumbre", () => {
    const d = extraerPorReglas(["Aló, buenas noches."]);
    expect(d).toEqual(datosVacios());
    expect(d.incertidumbre).toEqual(["tipo", "lugar", "arma", "vehiculo", "ocupantes", "huida"]);
  });

  it("la última mención manda y la negada no cuenta", () => {
    expect(extraerPorReglas(["tenían un arma", "no, perdón, no vi ningún arma"]).arma).toBe(false);
    expect(extraerPorReglas(["andaban sin arma"]).arma).toBe(false);
    expect(extraerPorReglas(["dos tipos", "eran cuatro tipos"]).ocupantes).toBe(4);
  });

  it("reconoce patentes chilenas", () => {
    expect(extraerPorReglas(["un Toyota Yaris blanco patente BBCD12"]).vehiculo).toEqual({
      marca_modelo: "toyota yaris",
      color: "blanco",
      patente: "BBCD12",
      descripcion: null,
    });
    expect(extraerPorReglas(["la patente es ab 12 34, una camioneta"]).vehiculo?.patente).toBe("AB1234");
    // "casa 12" no es una patente
    expect(extraerPorReglas(["una camioneta frente a la casa 12"]).vehiculo?.patente).toBeNull();
  });

  it("un color sin vehículo en el mismo segmento no es del vehículo", () => {
    const d = extraerPorReglas(["un auto", "el tipo tenía una polera roja"]);
    expect(d.vehiculo?.color).toBeNull();
  });

  it("clasifica por prioridad", () => {
    expect(extraerPorReglas(["hubo disparos en un portonazo"]).tipo).toBe("disparos");
    expect(extraerPorReglas(["me hicieron un lanzazo, me robaron el celular"]).tipo).toBe("robo_telefono");
    expect(extraerPorReglas(["lo secuestraron en una camioneta"]).tipo).toBe("secuestro");
    expect(extraerPorReglas(["se me perdió mi hijo en el parque"]).tipo).toBe("nino_perdido");
    expect(extraerPorReglas(["entraron a robar"]).tipo).toBeNull();
  });

  it("huida sin dirección queda desconocida", () => {
    expect(extraerPorReglas(["se fueron corriendo"]).huida?.direccion).toBe("desconocido");
    expect(extraerPorReglas(["arrancaron hacia el este"]).huida?.direccion).toBe("oriente");
    expect(extraerPorReglas(["se van al norponiente"]).huida?.direccion).toBe("norponiente");
  });

  it("lugar: calle con esquina, o un hito si no hay calle", () => {
    expect(extraerPorReglas(["fue en avenida Apoquindo con Manquehue, un portonazo"]).lugar).toBe(
      "avenida Apoquindo con Manquehue",
    );
    expect(extraerPorReglas(["fue frente al Parque Arauco"]).lugar).toBe("Parque Arauco");
  });

  it("sanea RUT, teléfonos y correos", () => {
    const t = sanear("mi rut es 12.345.678-9, llámame al +56 9 8765 4321 o a x@y.cl");
    expect(t).not.toMatch(/12\.345|8765|x@y/);
    expect(t).toContain("[RUT omitido]");
    expect(t).toContain("[teléfono omitido]");
  });

  it("quita el nombre de quien se presenta, sin tocar el resto", () => {
    expect(sanear("Hola, soy Carla Muñoz, vivo en Kennedy 5400, me acaban de hacer un portonazo")).toBe(
      "Hola, soy [nombre omitido], vivo en Kennedy 5400, me acaban de hacer un portonazo",
    );
    expect(sanear("me llamo carla muñoz y estoy en Apoquindo")).toBe("me llamo [nombre omitido] y estoy en Apoquindo");
    expect(sanear("mi nombre es Juan. Me robaron el auto")).toBe("mi nombre es [nombre omitido]. Me robaron el auto");
    expect(sanear("le habla José Pérez desde Vitacura")).toBe("le habla [nombre omitido] desde Vitacura");
    // "soy" o "habla" sin un nombre con mayúscula no cambian.
    expect(sanear("soy vecino de Kennedy")).toBe("soy vecino de Kennedy");
    expect(sanear("habla rápido por favor")).toBe("habla rápido por favor");
    expect(sanear("soy de Las Condes")).toBe("soy de Las Condes");
  });

  it("plegar conserva el largo", () => {
    const texto = "Ñuñoa, avenida Irarrázaval";
    expect(plegar(texto)).toHaveLength(texto.normalize("NFC").length);
  });
});

describe("pregunta que falta", () => {
  it("primero el lugar, luego el tipo", () => {
    expect(campoQueFalta(datosVacios())).toBe("lugar");
    expect(campoQueFalta({ ...datosVacios(), lugar: "Av. Kennedy" })).toBe("tipo");
  });

  it("en un portonazo sin dirección pregunta hacia dónde huyeron", () => {
    const d = extraerPorReglas(GUION.slice(0, 3));
    expect(preguntaQueFalta(d)).toBe(PREGUNTAS.huida);
    expect(preguntaQueFalta(d)).toBe("¿Hacia dónde huyeron?");
  });

  it("con el guion completo pide la patente", () => {
    expect(preguntaQueFalta(extraerPorReglas(GUION))).toBe(PREGUNTAS["vehiculo.patente"]);
  });

  it("niño perdido no pregunta por vehículo ni arma", () => {
    const d: DatosExtraidos = { ...datosVacios(), tipo: "nino_perdido", lugar: "Plaza Ñuñoa" };
    expect(preguntaQueFalta(d)).toBeNull();
  });

  it("lista para la Señal con lugar y tipo", () => {
    expect(listaParaSenal(datosVacios())).toBe(false);
    expect(listaParaSenal(extraerPorReglas(GUION.slice(0, 2)))).toBe(true);
    const s = armarSugerencia(extraerPorReglas(GUION.slice(0, 2)), "fallback");
    expect(s.lista_para_senal).toBe(true);
    expect(s.origen).toBe("fallback");
  });
});

describe("extracción con LLM", () => {
  it("en replay sin caché usa las reglas, sin red", async () => {
    const r = await extraerDatos(replay, GUION);
    expect(r.origen).toBe("fallback");
    expect(r.datos).toEqual(extraerPorReglas(GUION));
  });

  it("en vivo usa el JSON del LLM y completa sus nulls con las reglas", async () => {
    const respuestaLLM: DatosExtraidos = {
      tipo: "robo_vehiculo",
      arma: true,
      vehiculo: { marca_modelo: null, color: "gris oscuro", patente: null, descripcion: "auto" },
      ocupantes: 3,
      huida: { direccion: "poniente", punto: "Av. Kennedy", lat: -33.4, lon: -70.6, hora: null },
      lugar: null,
      incertidumbre: ["lugar", "patente parcial"],
    };
    let cuerpo: { messages: { role: string; content: string }[] } | null = null;
    const fetchFalso = (async (_url: string, init: RequestInit) => {
      cuerpo = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "```json\n" + JSON.stringify(respuestaLLM) + "\n```" } }],
          usage: { prompt_tokens: 100, completion_tokens: 50 },
        }),
      );
    }) as unknown as typeof fetch;
    const env = { MODO: "vivo" as const, LLM_BASE_URL: "https://llm.test/v1", LLM_API_KEY: "k", LLM_MODEL: "inkling" };
    const presupuesto = new Presupuesto(5, 10000);
    const r = await extraerDatos(env, GUION, { presupuesto, fetch: fetchFalso });

    expect(r.origen).toBe("red");
    expect(r.datos.lugar).toBe("Av. Kennedy"); // de las reglas
    expect(r.datos.huida?.lat).toBeNull(); // el LLM no decide coordenadas
    expect(r.datos.incertidumbre).toContain("patente parcial");
    expect(r.datos.incertidumbre).not.toContain("lugar");
    expect(presupuesto.turnos).toBe(1);
    expect(presupuesto.tokens).toBe(150);
    expect(cuerpo!.messages.at(-1)?.content).toContain("1. ¿Central Las Condes?");
  });

  it("con el presupuesto agotado no llama al LLM", async () => {
    let llamadas = 0;
    const fetchFalso = (async () => {
      llamadas += 1;
      return new Response("{}");
    }) as unknown as typeof fetch;
    const env = { MODO: "vivo" as const, LLM_BASE_URL: "https://llm.test/v1", LLM_API_KEY: "k" };
    const presupuesto = new Presupuesto(0, 10000);
    const r = await extraerDatos(env, GUION, { presupuesto, fetch: fetchFalso });
    expect(llamadas).toBe(0);
    expect(r.origen).toBe("fallback");
    expect(r.error).toMatch(/límite/);
  });

  it("el mensaje al LLM va saneado y numerado", () => {
    expect(mensajeUsuario(["hola", "mi fono es 9 1234 5678"])).toBe(
      "Transcripción de la llamada, en orden:\n1. hola\n2. mi fono es [teléfono omitido]",
    );
  });

  it("combinar: la dirección desconocida del LLM se completa con las reglas", () => {
    const reglas = extraerPorReglas(GUION);
    const llm: DatosExtraidos = {
      ...datosVacios(),
      huida: { direccion: "desconocido", punto: null, lat: null, lon: null, hora: null },
    };
    expect(combinar(llm, reglas).huida?.direccion).toBe("poniente");
  });
});

describe("llamada y Señal", () => {
  const base = () =>
    nuevaLlamada({ id: "lla_demo", central: "municipal-13114", t: "2026-12-06T21:04:00-03:00", simulada: true });

  it("agrega segmentos saneados y descarta los vacíos", () => {
    let l = base();
    l = agregarSegmento(l, "  ", "2026-12-06T21:04:01-03:00");
    expect(l.transcripcion).toHaveLength(0);
    l = agregarSegmento(l, "llamo del 9 1234 5678", "2026-12-06T21:04:02-03:00");
    expect(l.transcripcion[0].texto).toBe("llamo del [teléfono omitido]");
    expect(enCurso(l)).toBe(true);
    expect(enCurso(terminar(l, "2026-12-06T21:05:00-03:00"))).toBe(false);
  });

  it("la primera Señal sale con lugar y tipo; luego solo si cambian los datos", () => {
    const l = base();
    const d = extraerPorReglas(GUION.slice(0, 2));
    const memoria = { ultima_firma: null, actualizaciones: 0 };
    expect(turnoSenal(l, d, memoria, false)).toEqual({ emitir: false });
    expect(turnoSenal(l, d, memoria, true)).toEqual({ emitir: true, n: 0 });

    const emitida = { ...l, senal_id: "sen_x" };
    expect(turnoSenal(emitida, d, { ultima_firma: firmaDatos(d), actualizaciones: 0 }, true)).toEqual({ emitir: false });
    const d2 = extraerPorReglas(GUION);
    expect(turnoSenal(emitida, d2, { ultima_firma: firmaDatos(d), actualizaciones: 0 }, true)).toEqual({ emitir: true, n: 1 });
    expect(
      turnoSenal(emitida, d2, { ultima_firma: firmaDatos(d), actualizaciones: LIMITES_COPILOTO.max_actualizaciones }, true),
    ).toEqual({ emitir: false });
  });

  it("arma una Señal válida de la puerta llamada, con IDs deterministas", async () => {
    let l = base();
    for (const [i, s] of GUION.entries()) l = agregarSegmento(l, s, `2026-12-06T21:04:${String(i * 6).padStart(2, "0")}-03:00`);
    const datos = extraerPorReglas(GUION);
    const primera = await construirSenal({ llamada: l, datos, n: 0, t: "2026-12-06T21:04:12-03:00" });
    const otra = await construirSenal({ llamada: l, datos, n: 2, t: "2026-12-06T21:04:36-03:00" });

    expect(senalSchema.safeParse(primera).success).toBe(true);
    expect(primera.puerta).toBe("llamada");
    expect(primera.fuente).toBe("llamada");
    expect(primera.comuna).toBe("13114");
    expect(primera.comunas_posibles).toEqual([]);
    expect(primera.fuente_raiz).toBe(primera.id);
    expect(primera.ocurrio_en).toBe("2026-12-06T21:04:00-03:00");
    expect(primera.simulada).toBe(true);
    expect(primera.confianza).toBe(LIMITES_COPILOTO.confianza_llamada);
    expect(primera.id).toBe(await idSenalLlamada("lla_demo", 0));

    expect(otra.id).not.toBe(primera.id);
    expect(otra.fuente_raiz).toBe(primera.id);
    expect(otra.id).toBe((await construirSenal({ llamada: l, datos, n: 2, t: "x" })).id);
  });

  it("si la central no es municipal, la comuna queda null y van las comunas nombradas", async () => {
    let l = nuevaLlamada({ id: "lla_c", central: "carabineros", t: "2026-12-06T21:04:00-03:00", simulada: true });
    l = agregarSegmento(l, "un portonazo en Av. Kennedy, cerca de Vitacura, en Las Condes", "2026-12-06T21:04:05-03:00");
    const s = await construirSenal({ llamada: l, datos: extraerPorReglas(["x"]), n: 0, t: "t" });
    expect(s.comuna).toBeNull();
    expect(s.comunas_posibles.sort()).toEqual(["13114", "13132"]);
  });

  it("reconoce comunas sin tildes y con varias palabras", () => {
    expect(comunasMencionadas("venían de nunoa hacia lo barnechea")).toEqual(["13115", "13120"]);
  });
});
