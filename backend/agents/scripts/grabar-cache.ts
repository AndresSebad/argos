// Graba la caché del replay: data/cache/<escenario>.json. Dueño: replay.
//
//   bun scripts/grabar-cache.ts            # usa los guiones de data/cache/guiones.ts
//   LLM_MODEL=otro bun scripts/grabar-cache.ts
//
// Recorre cada llamada de cada escenario empaquetado como lo hace la CentralAgent: un
// segmento por vez, extraerDatos() con toda la transcripción hasta ese segmento. Cuando los
// datos ya alcanzan para la Señal, arma la primera Señal (construirSenal) y la clasificación
// de apertura que pide el orquestador (solicitudClasificacion). Cada llamada pasa por
// conCache() en modo "vivo" con un R2 falso que anota la clave y la respuesta: así la clave es
// exactamente la misma que se pedirá en el replay. La respuesta sale del guion, no de la red.
//
// Qué cubre: la extracción del copiloto (LLM) y la clasificación de apertura (Jev). Lo demás
// (desempate "mismo hecho", especialistas, hack-api) usa el fallback determinista de cada
// cliente: el replay da siempre el mismo resultado igual.
//
// Cuándo regenerar: si cambia el texto de un escenario, el prompt del copiloto
// (src/copiloto/extraer.ts), LIMITES_COPILOTO.max_tokens_salida, el modelo (LLM_MODEL en
// wrangler.jsonc), las preguntas de clasificación (src/orquestador/clasificar.ts) o
// cómo se arma la Señal de la llamada (src/copiloto/llamada.ts). test/replay.test.ts revisa
// la forma de la caché; las claves se revisan corriendo el replay y mirando `origen: "cache"`.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GUIONES } from "../data/cache/guiones";
import { ESCENARIOS_EMPAQUETADOS } from "../data/escenarios/index";
import { CONFIG } from "../src/config";
import type { EstadoLlamada, Senal } from "../src/contrato";
import { preguntarJev, type EnvJev, type RespuestaJevCruda } from "../src/clientes/jev";
import type { EnvLLM } from "../src/clientes/llm";
import { extraerDatos } from "../src/copiloto/extraer";
import { agregarSegmento, construirSenal, LIMITES_COPILOTO, nuevaLlamada, textos } from "../src/copiloto/llamada";
import { listaParaSenal } from "../src/copiloto/preguntas";
import { solicitudClasificacion } from "../src/orquestador/clasificar";
import { validarEscenario } from "../src/replay/esquema";
import { horaSimulada, idLlamada } from "../src/replay/linea";

const MODELO_LLM = process.env.LLM_MODEL ?? "inkling-2-mini";
const CARPETA = fileURLToPath(new URL("../data/cache/", import.meta.url));

/** R2 falso: no tiene nada guardado y anota lo que se guarda. */
function grabadora(destino: Record<string, unknown>) {
  const prefijo = CONFIG.cache.prefijo_r2;
  return {
    get: async () => null,
    put: async (clave: string, valor: string) => {
      const limpia = clave.slice(prefijo.length).replace(/\.json$/, "");
      destino[limpia] = JSON.parse(valor);
      return null;
    },
  } as unknown as Pick<R2Bucket, "get" | "put">;
}

/** fetch falso que responde como /chat/completions con el JSON dado. */
function fetchCon(respuesta: unknown): typeof fetch {
  const contenido = JSON.stringify(respuesta);
  return (async () =>
    new Response(
      JSON.stringify({
        model: MODELO_LLM,
        choices: [{ message: { content: contenido } }],
        usage: { prompt_tokens: 600, completion_tokens: Math.ceil(contenido.length / 4) },
      }),
      { headers: { "content-type": "application/json" } },
    )) as typeof fetch;
}

async function grabarEscenario(id: string, crudo: unknown): Promise<Record<string, unknown>> {
  const escenario = validarEscenario(crudo);
  const guion = GUIONES[id] ?? {};
  const cache: Record<string, unknown> = {};
  const ARCHIVO = grabadora(cache);
  const envLLM: EnvLLM = { MODO: "vivo", ARCHIVO, LLM_BASE_URL: "http://grabar.local", LLM_API_KEY: "grabar", LLM_MODEL: MODELO_LLM };

  for (const [indice, paso] of escenario.pasos.entries()) {
    if (paso.tipo !== "llamada") continue;
    const g = guion[indice];
    if (!g) {
      console.warn(`${id}: la llamada del paso ${indice} no tiene guion; queda con las reglas`);
      continue;
    }
    if (g.copiloto.length !== paso.segmentos.length) {
      throw new Error(`${id}: el guion del paso ${indice} tiene ${g.copiloto.length} respuestas y la llamada ${paso.segmentos.length} segmentos`);
    }

    // El ID de la llamada no entra en lo que se le pregunta a Jev ni al LLM.
    let llamada: EstadoLlamada = nuevaLlamada({
      id: idLlamada(escenario.id, indice),
      central: paso.central,
      t: horaSimulada(escenario.inicio, paso.segundo),
      simulada: true,
    });
    let primera: Senal | null = null;

    for (const [k, segmento] of paso.segmentos.entries()) {
      const t = horaSimulada(escenario.inicio, paso.segundo + segmento.segundo);
      llamada = agregarSegmento(llamada, segmento.texto, t);
      const r = await extraerDatos(envLLM, textos(llamada), {
        max_tokens: LIMITES_COPILOTO.max_tokens_salida,
        fetch: fetchCon(g.copiloto[k]),
      });
      if (r.origen !== "red") throw new Error(`${id}: el guion del segmento ${k + 1} no pasó la validación: ${r.error}`);
      if (!primera && listaParaSenal(r.datos)) primera = await construirSenal({ llamada, datos: r.datos, n: 0, t });
    }

    if (primera && g.jev_apertura) {
      const respuesta: RespuestaJevCruda = g.jev_apertura;
      const envJev: EnvJev = { MODO: "vivo", ARCHIVO, AI: { run: (async () => respuesta) as unknown as Ai["run"] } };
      await preguntarJev(envJev, solicitudClasificacion([primera]));
    }
  }
  return Object.fromEntries(Object.entries(cache).sort(([a], [b]) => a.localeCompare(b)));
}

for (const [id, crudo] of Object.entries(ESCENARIOS_EMPAQUETADOS)) {
  const cache = await grabarEscenario(id, crudo);
  const archivo = join(CARPETA, `${id}.json`);
  writeFileSync(archivo, `${JSON.stringify(cache, null, 2)}\n`);
  const llm = Object.keys(cache).filter((c) => c.startsWith("llm/")).length;
  const jev = Object.keys(cache).filter((c) => c.startsWith("jev/")).length;
  console.log(`${id}: ${llm} respuestas del LLM y ${jev} de Jev → ${archivo}`);
}
