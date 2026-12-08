import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  categoriaDe,
  comunaDe,
  manejarVoz,
  numerosPermitidos,
  sinDatosPersonales,
  tokenLlamada,
  ubicar,
  type Almacen,
  type DepsVoz,
  type VozEnv,
} from "../src/voz";
import type { CrimenLlamada, RespuestaAlAgente } from "../src/voz-contrato";

const SECRETO = "secreto-de-prueba";
const NUESTRO = "+56 9 1111 2222";
const env = { DB: {} as D1Database, VOZ_SECRETO: SECRETO, VOZ_NUMEROS: `${NUESTRO}, +1 (415) 555-0100` } satisfies VozEnv;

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

function deps(extra: Partial<DepsVoz> = {}): DepsVoz & { almacen: ReturnType<typeof memoria> } {
  return { almacen: memoria(), ahora: () => new Date("2026-12-06T21:04:00Z"), ...extra } as DepsVoz & {
    almacen: ReturnType<typeof memoria>;
  };
}

const post = (ruta: string, cuerpo: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://mcp.test${ruta}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(cuerpo),
  });

const conBearer = { authorization: `Bearer ${SECRETO}` };

async function llamadaBase(conversation_id = "conv_1") {
  return {
    conversation_id,
    token_llamada: await tokenLlamada(SECRETO, conversation_id),
    tipo: "portonazo",
    lugar: "Kennedy con Manquehue",
    huida: "por Kennedy hacia el poniente",
    vehiculo: "sedán gris",
    personas: 2,
    arma: "si",
  };
}

describe("lista blanca", () => {
  test("normaliza los números a dígitos", () => {
    const p = numerosPermitidos(env.VOZ_NUMEROS);
    assert.ok(p.has("56911112222"));
    assert.ok(p.has("14155550100"));
  });

  test("sin configuración, la puerta está cerrada", async () => {
    const r = await manejarVoz(post("/voz/crimen", {}, conBearer), { DB: env.DB }, deps());
    assert.equal(r.status, 503);
  });

  test("un número de la lista recibe token; otro no", async () => {
    const pedir = async (caller_id: string) => {
      const r = await manejarVoz(
        post(`/voz/inicio?clave=${SECRETO}`, { caller_id, conversation_id: "conv_9", call_sid: "CA1" }),
        env,
        deps(),
      );
      assert.equal(r.status, 200);
      return (await r.json()) as { type: string; dynamic_variables: { autorizado: string; token_llamada: string } };
    };
    const si = await pedir("+56911112222");
    assert.equal(si.type, "conversation_initiation_client_data");
    assert.equal(si.dynamic_variables.autorizado, "si");
    assert.equal(si.dynamic_variables.token_llamada, await tokenLlamada(SECRETO, "conv_9"));
    const no = await pedir("+56933334444");
    assert.equal(no.dynamic_variables.autorizado, "no");
    assert.equal(no.dynamic_variables.token_llamada, "");
  });

  test("el webhook de inicio exige la clave", async () => {
    const r = await manejarVoz(post("/voz/inicio?clave=otra", { caller_id: NUESTRO, conversation_id: "c" }), env, deps());
    assert.equal(r.status, 401);
  });
});

describe("registrar_crimen", () => {
  test("sin el secreto responde 401", async () => {
    const r = await manejarVoz(post("/voz/crimen", await llamadaBase()), env, deps());
    assert.equal(r.status, 401);
  });

  test("con un token de otra llamada responde 401 y no guarda nada", async () => {
    const d = deps();
    const cuerpo = { ...(await llamadaBase("conv_1")), token_llamada: await tokenLlamada(SECRETO, "conv_2") };
    const r = await manejarVoz(post("/voz/crimen", cuerpo, conBearer), env, d);
    assert.equal(r.status, 401);
    assert.equal(d.almacen.datos.size, 0);
  });

  test("registra el crimen ubicado, con gravedad y lo reenvía", async () => {
    const reenviados: CrimenLlamada[] = [];
    const d = deps({ reenviar: async (c) => void reenviados.push(c) });
    const r = await manejarVoz(post("/voz/crimen", await llamadaBase(), conBearer), env, d);
    assert.equal(r.status, 200);
    const resp = (await r.json()) as RespuestaAlAgente;
    assert.equal(resp.registrado, true);
    assert.equal(resp.crimen_id, "LLA-conv_1");
    assert.deepEqual(resp.faltan, []);
    const c = d.almacen.datos.get("LLA-conv_1")!;
    assert.equal(c.categoria, "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
    assert.equal(c.gravedad, 6);
    assert.equal(c.lugar.precision, "lugar_conocido");
    assert.equal(c.lugar.comuna, "Las Condes");
    assert.equal(c.simulado, true); // contrato con hack-agents
    assert.equal(reenviados.length, 1);
  });

  test("una corrección actualiza el mismo crimen", async () => {
    const d = deps();
    await manejarVoz(post("/voz/crimen", await llamadaBase(), conBearer), env, d);
    const r = await manejarVoz(post("/voz/crimen", { ...(await llamadaBase()), personas: 3 }, conBearer), env, d);
    const resp = (await r.json()) as RespuestaAlAgente;
    assert.match(resp.mensaje, /^Actualizado/);
    assert.equal(d.almacen.datos.size, 1);
    const c = d.almacen.datos.get("LLA-conv_1")!;
    assert.equal(c.personas, 3);
    assert.equal(c.version, 2);
  });

  test("pide lo que falta y no inventa", async () => {
    const d = deps();
    const { huida, vehiculo, ...sinDatos } = await llamadaBase();
    const r = await manejarVoz(post("/voz/crimen", { ...sinDatos, arma: undefined }, conBearer), env, d);
    const resp = (await r.json()) as RespuestaAlAgente;
    assert.deepEqual(resp.faltan, ["hacia dónde huyeron", "en qué vehículo y su patente", "si vio un arma"]);
    const c = d.almacen.datos.get("LLA-conv_1")!;
    assert.equal(c.huida, null);
    assert.equal(c.vehiculo, null);
    assert.equal(c.arma, "no_se_sabe");
  });

  test("si falla el reenvío a hack-agents, el crimen igual queda registrado", async () => {
    const d = deps({ reenviar: async () => { throw new Error("caído"); } });
    const r = await manejarVoz(post("/voz/crimen", await llamadaBase(), conBearer), env, d);
    assert.equal(r.status, 200);
    assert.equal(d.almacen.datos.size, 1);
  });

  test("sin tipo ni lugar responde 400 con lo que falta", async () => {
    const { tipo, lugar, ...resto } = await llamadaBase();
    const r = await manejarVoz(post("/voz/crimen", resto, conBearer), env, deps());
    assert.equal(r.status, 400);
    const resp = (await r.json()) as RespuestaAlAgente;
    assert.deepEqual(resp.faltan.sort(), ["lugar", "tipo"]);
  });
});

describe("privacidad", () => {
  test("conserva patentes, RUT y teléfonos para identificar el delito", () => {
    assert.equal(sinDatosPersonales("sedán gris patente BBCL-12"), "sedán gris patente BBCL-12");
    assert.equal(sinDatosPersonales("auto AB1234"), "auto AB1234");
    assert.equal(sinDatosPersonales("RUT 12.345.678-9"), "RUT 12.345.678-9");
    assert.equal(sinDatosPersonales("llamar al +56 9 1234 5678"), "llamar al +56 9 1234 5678");
    assert.equal(sinDatosPersonales("dos tipos en un auto gris"), "dos tipos en un auto gris");
  });

  test("el número que llama no queda en el crimen", async () => {
    const d = deps();
    await manejarVoz(post("/voz/crimen", await llamadaBase(), conBearer), env, d);
    assert.doesNotMatch(JSON.stringify([...d.almacen.datos.values()]), /1111|2222/);
  });
});

describe("tipo y ubicación", () => {
  test("categoría de Carabineros desde el tipo", () => {
    assert.equal(categoriaDe("Portonazo"), "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
    assert.equal(categoriaDe("un motochorro"), "ROBOS POR SORPRESA");
    assert.equal(categoriaDe("me robaron el auto"), null);
    assert.equal(categoriaDe("robo de auto"), "ROBOS DE VEHÍCULOS Y SUS ACCESORIOS");
    assert.equal(categoriaDe("algo raro"), null);
  });

  test("comuna por los límites BCN", () => {
    assert.equal(comunaDe(-70.57118, -33.39793), "Las Condes");
    assert.equal(comunaDe(-70.59404, -33.40195), "Vitacura");
    assert.equal(comunaDe(-71.5, -33.0), null);
  });

  test("lugar conocido solo con coincidencia completa", async () => {
    const { lugarConocido } = await import("../src/voz");
    assert.equal(lugarConocido("Av. Kennedy con Manquehue")?.id, "kennedy-manquehue");
    assert.equal(lugarConocido("kennedy y manquehue")?.id, "kennedy-manquehue");
    assert.equal(lugarConocido("Apoquindo con Tobalaba"), null);
    assert.equal(lugarConocido("Manquehue"), null);
  });

  test("esquinas de OSM, aunque una calle pase sobre la otra", async () => {
    const { buscarEsquina } = await import("../src/voz");
    const r1 = buscarEsquina("Apoquindo con Tobalaba");
    assert.equal(r1?.tipo, "esquina");
    if (r1?.tipo === "esquina") assert.ok(Math.abs(r1.lat - -33.4182) < 0.001 && Math.abs(r1.lon - -70.6015) < 0.001);
    // Manquehue pasa sobre Kennedy: no comparten nodo en OSM.
    const r2 = buscarEsquina("Av. Kennedy y Manquehue");
    assert.equal(r2?.tipo, "esquina");
    if (r2?.tipo === "esquina") assert.ok(Math.abs(r2.lat - -33.3979) < 0.001 && Math.abs(r2.lon - -70.5713) < 0.001);
    assert.equal(buscarEsquina("Tobalaba"), null);
    assert.equal(buscarEsquina("Calle Inventada con Otra Inventada"), null);
  });

  test("una esquina tiene prioridad sobre el geocodificador", async () => {
    const l = await ubicar("Apoquindo con Tobalaba", null, async () => ({ lon: -70.557, lat: -33.477, nombre: "Tobalaba, Peñalolén" }));
    assert.equal(l.precision, "esquina");
    assert.equal(l.lat, -33.418);
  });

  test("lugar desconocido: usa el geocodificador y redondea a ~100 m", async () => {
    const l = await ubicar("Costanera Center", "Providencia", async () => ({
      lon: -70.601234,
      lat: -33.417654,
      nombre: "Av. Apoquindo & Av. Tobalaba",
    }));
    assert.equal(l.precision, "geocodificado");
    assert.equal(l.lat, -33.418);
    assert.equal(l.lon, -70.601);
  });

  test("si el geocodificador cae fuera de la RM, queda sin ubicar", async () => {
    const l = await ubicar("Calle inventada 123", null, async () => ({ lon: -71.5, lat: -33.0, nombre: "x" }));
    assert.equal(l.precision, "sin_ubicar");
    assert.equal(l.lat, null);
  });
});
