import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { depurar, type EnvArgos, manejarArgos } from "./servidor.ts";
import type { BaseD1 } from "./sosafe.ts";

const leer = (nombre: string) => readFileSync(new URL(`../../fixtures/argos/${nombre}`, import.meta.url), "utf8");

/** argos-agents falso: guarda lo que le piden y responde con `responder`. */
function agentes(responder: (req: Request) => Response | Promise<Response>) {
  const pedidos: { metodo: string; ruta: string; cuerpo: unknown }[] = [];
  const env: EnvArgos = {
    AGENTS: {
      async fetch(req) {
        const u = new URL(req.url);
        pedidos.push({ metodo: req.method, ruta: u.pathname + u.search, cuerpo: req.method === "POST" ? await req.clone().json() : null });
        return responder(req);
      },
    },
  };
  return { env, pedidos };
}

const pedir = (ruta: string, init?: RequestInit) => new Request(`https://argos-web.test${ruta}`, init);
const silencio = async <T>(fn: () => Promise<T>) => {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
};

describe("manejarArgos", () => {
  test("no toca otras rutas", async () => {
    const { env } = agentes(() => Response.json({}));
    assert.equal(await manejarArgos(pedir("/api/health"), env), null);
    assert.equal(await manejarArgos(pedir("/api/argosx"), env), null);
    assert.equal(await manejarArgos(pedir("/mcp"), env), null);
  });

  test("reenvía tablero, caso (con central y t), bandeja y ciudad", async () => {
    const { env, pedidos } = agentes(() => new Response(leer("tablero.json"), { headers: { "content-type": "application/json" } }));
    for (const r of [
      "/api/argos/tablero",
      "/api/argos/incidentes/inc_aae3gne1ehs4/caso?central=municipal-13114&t=2026-12-06T09:00:00Z&otro=x",
      "/api/argos/centrales/carabineros/bandeja",
      "/api/argos/ciudad/",
    ]) {
      const res = (await manejarArgos(pedir(r), env))!;
      assert.equal(res.status, 200, r);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
    assert.deepEqual(
      pedidos.map((p) => p.ruta),
      [
        "/api/tablero",
        "/api/incidentes/inc_aae3gne1ehs4/caso?central=municipal-13114&t=2026-12-06T09%3A00%3A00Z",
        "/api/centrales/carabineros/bandeja",
        "/api/ciudad",
      ],
    );
  });

  test("reenvía las alternativas de una propuesta y exige central y propuesta", async () => {
    const { env, pedidos } = agentes(() => Response.json({ opciones: [] }));
    const ok = (await manejarArgos(pedir("/api/argos/incidentes/inc_1/alternativas?central=municipal-13114&propuesta=pro_1"), env))!;
    assert.equal(ok.status, 200);
    assert.equal(pedidos[0].ruta, "/api/incidentes/inc_1/alternativas?central=municipal-13114&propuesta=pro_1");
    const falta = (await manejarArgos(pedir("/api/argos/incidentes/inc_1/alternativas?central=municipal-13114"), env))!;
    assert.equal(falta.status, 400);
    assert.equal(pedidos.length, 1);
  });

  test("borra la verdad del criminal y las patentes", async () => {
    const sucio = {
      incidentes: [{ id: "inc_1", vehiculo: { color: "gris", patente: "BBCL23" }, huida: { direccion: "norte" } }],
      criminal: { posicion_ahora: [1, 2] },
      semilla: 42,
    };
    const { env } = agentes(() => Response.json(sucio));
    const res = (await manejarArgos(pedir("/api/argos/tablero"), env))!;
    const texto = await res.text();
    assert.doesNotMatch(texto, /patente|criminal|semilla|posicion_ahora|BBCL23/);
    assert.deepEqual(JSON.parse(texto), { incidentes: [{ id: "inc_1", vehiculo: { color: "gris" }, huida: { direccion: "norte" } }] });
    assert.deepEqual(depurar([{ cambio_en_m: 740, ruta_inicial: "R1", ruta_final: "R2", ok: 1 }]), [{ ok: 1 }]);
  });

  test("decisión: el operador sale de la sesión, nunca del cuerpo", async () => {
    const { env, pedidos } = agentes(() => Response.json({ propuesta_id: "pro_1", resultado: "confirmada" }));
    const ruta = "/api/argos/centrales/municipal-13114/propuestas/pro_c1phabnp2wpj/decision";
    const post = (cuerpo: unknown, cabeceras: Record<string, string> = {}, e: EnvArgos = env) =>
      manejarArgos(
        pedir(ruta, { method: "POST", body: JSON.stringify(cuerpo), headers: { "content-type": "application/json", ...cabeceras } }),
        e,
      );
    const access = { "x-argos-operador": "ana@muni.cl" };

    const sinAccess = (await post({ resultado: "confirmada", operador: "Ana" }))!;
    assert.equal(sinAccess.status, 401);
    assert.match((await sinAccess.json()).error, /iniciar sesión/);
    assert.equal(pedidos.length, 0, "sin identidad no llega a argos-agents");

    assert.equal((await post({ resultado: "rechazada", operador: "Intruso", motivo: "sin unidad" }, access))!.status, 200);
    assert.deepEqual(pedidos[0], {
      metodo: "POST",
      ruta: "/api/centrales/municipal-13114/propuestas/pro_c1phabnp2wpj/decision",
      cuerpo: { resultado: "rechazada", operador: "ana@muni.cl", cambio: "sin unidad" },
    });

    // Local (next dev, wrangler dev): solo con ARGOS_LOCAL=1.
    assert.equal((await post({ resultado: "confirmada" }, {}, { ...env, ARGOS_LOCAL: "1" }))!.status, 200);
    assert.equal((pedidos[1].cuerpo as { operador: string }).operador, "operador-local");
    await post({ resultado: "confirmada" }, {}, { ...env, ARGOS_LOCAL: "1", ARGOS_OPERADOR_LOCAL: "Turno A" });
    assert.equal((pedidos[2].cuerpo as { operador: string }).operador, "Turno A");

    const get = (await manejarArgos(pedir(ruta), env))!;
    assert.equal(get.status, 405);
    const malo = (await manejarArgos(pedir(ruta, { method: "POST", body: "no es json", headers: access }), env))!;
    assert.equal(malo.status, 400);
  });

  test("liberar: solo POST, con sesión y por la central del operador", async () => {
    const { env, pedidos } = agentes(() => Response.json({ id: "cb-r2", estado: "en_ruta" }));
    const ruta = "/api/argos/centrales/carabineros/moviles/cb-r2/liberar";
    const post = (cabeceras: Record<string, string>, e: EnvArgos = env) =>
      manejarArgos(pedir(ruta, { method: "POST", body: "{}", headers: cabeceras }), e);
    assert.equal((await post({}))!.status, 401);
    assert.equal(pedidos.length, 0);
    const ana = { "x-argos-operador": "ana@muni.cl" };
    assert.equal((await post(ana))!.status, 200);
    assert.deepEqual(pedidos[0], { metodo: "POST", ruta: "/api/centrales/carabineros/moviles/cb-r2/liberar", cuerpo: { operador: "ana@muni.cl" } });
    const otra = (await post(ana, { ...env, ARGOS_CENTRALES: JSON.stringify({ "ana@muni.cl": "municipal-13114" }) }))!;
    assert.equal(otra.status, 403);
    assert.equal(pedidos.length, 1);
    assert.equal((await manejarArgos(pedir(ruta), env))!.status, 405);
  });

  test("yo: el correo de la sesión, el operador local o 401", async () => {
    const yo = (cabeceras: Record<string, string>, env: EnvArgos) => manejarArgos(pedir("/api/argos/yo", { headers: cabeceras }), env);
    const conAccess = (await yo({ "x-argos-operador": "ana@muni.cl" }, {}))!;
    assert.deepEqual(await conAccess.json(), { operador: "ana@muni.cl", rol: null, modo: "demo", central: null });
    assert.equal((await yo({}, {}))!.status, 401);
    assert.deepEqual(await (await yo({}, { ARGOS_LOCAL: "1" }))!.json(), { operador: "operador-local", rol: null, modo: "demo", central: null });
    const mapa = { ARGOS_CENTRALES: JSON.stringify({ "Ana@Muni.cl": "municipal-13114" }) };
    assert.deepEqual(await (await yo({ "x-argos-operador": "ana@muni.cl" }, mapa))!.json(), {
      operador: "ana@muni.cl",
      rol: null,
      modo: "asignada",
      central: "municipal-13114",
    });
    assert.deepEqual(await (await yo({ "x-argos-operador": "otro@x.cl" }, mapa))!.json(), {
      operador: "otro@x.cl",
      rol: null,
      modo: "sin_asignar",
      central: null,
    });
    const local = { ARGOS_LOCAL: "1", ARGOS_CENTRAL_LOCAL: "municipal-13114" };
    assert.equal((await (await yo({}, local))!.json()).central, "municipal-13114");
  });

  test("con ARGOS_CENTRALES cada operador decide y ve solo como su central o la general", async () => {
    const { env, pedidos } = agentes(() => Response.json({ ok: true }));
    const e: EnvArgos = { ...env, ARGOS_CENTRALES: JSON.stringify({ "ana@muni.cl": "municipal-13114" }) };
    const ana = { "x-argos-operador": "ana@muni.cl", "content-type": "application/json" };
    const otro = { "x-argos-operador": "otro@x.cl", "content-type": "application/json" };
    const decidir = (central: string, cabeceras: Record<string, string>) =>
      manejarArgos(pedir(`/api/argos/centrales/${central}/propuestas/pro_1/decision`, { method: "POST", body: JSON.stringify({ resultado: "confirmada" }), headers: cabeceras }), e);

    const ajena = (await decidir("carabineros", ana))!;
    assert.equal(ajena.status, 403);
    assert.match((await ajena.json()).error, /opera municipal-13114/);
    assert.equal((await decidir("municipal-13114", otro))!.status, 403);
    assert.equal(pedidos.length, 0, "no llega a argos-agents");
    assert.equal((await decidir("municipal-13114", ana))!.status, 200);
    assert.equal(pedidos.length, 1);

    const caso = (central: string, cabeceras: Record<string, string>) =>
      manejarArgos(pedir(`/api/argos/incidentes/inc_1/caso?central=${central}`, { headers: cabeceras }), e);
    assert.equal((await caso("municipal-13132", ana))!.status, 403, "no ve la cuenta del operador de otra central");
    assert.equal((await caso("municipal-13114", ana))!.status, 200);
    assert.equal((await caso("general", otro))!.status, 200);
    assert.equal((await caso("municipal-13114", otro))!.status, 403);
    const alternativas = (await manejarArgos(pedir("/api/argos/incidentes/inc_1/alternativas?central=carabineros&propuesta=pro_1", { headers: ana }), e))!;
    assert.equal(alternativas.status, 403);

    // Un mapa mal escrito cierra: nadie decide.
    const roto = await silencio(async () =>
      manejarArgos(pedir("/api/argos/centrales/municipal-13114/propuestas/pro_1/decision", { method: "POST", body: "{}", headers: ana }), { ...env, ARGOS_CENTRALES: "{no" }),
    );
    assert.equal(roto!.status, 403);
  });

  test("errores de argos-agents: 4xx con su texto; caída o 5xx, 502 legible", async () => {
    const no = agentes(() => Response.json({ error: "La propuesta ya venció" }, { status: 409 }));
    const r409 = (await manejarArgos(pedir("/api/argos/tablero"), no.env))!;
    assert.equal(r409.status, 409);
    assert.deepEqual(await r409.json(), { error: "La propuesta ya venció" });

    const cae = agentes(() => {
      throw new Error("connection refused");
    });
    const r502 = (await silencio(() => manejarArgos(pedir("/api/argos/tablero"), cae.env)))!;
    assert.equal(r502.status, 502);
    assert.match((await r502.json()).error, /argos-agents/);

    const falla = agentes(() => new Response("boom", { status: 500 }));
    const r500 = (await silencio(() => manejarArgos(pedir("/api/argos/ciudad"), falla.env)))!;
    assert.equal(r500.status, 502);

    const sinBinding = (await manejarArgos(pedir("/api/argos/tablero"), {}))!;
    assert.equal(sinBinding.status, 502);
    assert.match((await sinBinding.json()).error, /AGENTS/);
  });

  test("si argos-agents se cuelga: 504 legible al vencer la espera y aborta la petición", async () => {
    let abortada = false;
    const colgado = agentes(
      (req) =>
        new Promise<Response>(() => {
          req.signal.addEventListener("abort", () => (abortada = true));
        }),
    );
    const espera = { leer: 30, decidir: 60 };
    const t0 = Date.now();
    const r = (await silencio(() => manejarArgos(pedir("/api/argos/tablero"), colgado.env, Date.now(), espera)))!;
    assert.equal(r.status, 504);
    assert.match((await r.json()).error, /argos-agents.*tardó/);
    assert.ok(Date.now() - t0 < 1_000);
    assert.ok(abortada);

    // También si responde la cabecera pero el cuerpo no termina de llegar.
    const lento = agentes(() => new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "application/json" } }));
    const r2 = (await silencio(() => manejarArgos(pedir("/api/argos/ciudad"), lento.env, Date.now(), espera)))!;
    assert.equal(r2.status, 504);

    const decision = (await silencio(() =>
      manejarArgos(
        pedir("/api/argos/centrales/carabineros/propuestas/pro_1/decision", {
          method: "POST",
          headers: { "x-argos-operador": "op@argos.test" },
          body: JSON.stringify({ resultado: "confirmada" }),
        }),
        colgado.env,
        Date.now(),
        espera,
      ),
    ))!;
    assert.equal(decision.status, 504);
  });

  test("cerrar: por la central de la cuenta, con motivo y confirmado por la persona", async () => {
    const { env, pedidos } = agentes(() => Response.json({ estado: "cerrado" }));
    const cerrar = (headers: Record<string, string>, cuerpo: unknown) =>
      manejarArgos(pedir("/api/argos/incidentes/inc_1/cerrar", { method: "POST", headers, body: JSON.stringify(cuerpo) }), env);
    const admin = { "x-argos-operador": "jefe@argos.cl", "x-argos-rol": "admin" };
    const operador = { "x-argos-operador": "op@x.cl", "x-argos-rol": "operador", "x-argos-central": "carabineros" };
    const datos = { central: "carabineros", motivo: "Fue una prueba" };
    assert.equal((await cerrar({}, datos))!.status, 401);
    assert.equal((await cerrar(admin, { ...datos, central: "general" }))!.status, 400);
    assert.equal((await cerrar(admin, { ...datos, motivo: "  " }))!.status, 400);
    assert.equal((await cerrar(operador, { ...datos, central: "municipal-13114" }))!.status, 403);
    assert.equal((await cerrar({ "x-argos-operador": "op@x.cl", "x-argos-rol": "operador" }, datos))!.status, 403);
    assert.equal(pedidos.length, 0);
    assert.equal((await cerrar(operador, { ...datos, operador: "otro", corroborado: "sí" }))!.status, 200);
    assert.equal(pedidos.length, 1);
    assert.match(JSON.stringify(pedidos[0]), /confirmado_por_operador/);
    assert.match(JSON.stringify(pedidos[0]), /op@x.cl/);
  });

  test("decisión demasiado grande: 413 sin llamar a argos-agents", async () => {
    const { env, pedidos } = agentes(() => Response.json({}));
    const r = (await manejarArgos(
      pedir("/api/argos/centrales/carabineros/propuestas/pro_1/decision", {
        method: "POST",
        headers: { "x-argos-operador": "op@argos.test" },
        body: JSON.stringify({ resultado: "confirmada", relleno: "x".repeat(20_000) }),
      }),
      env,
    ))!;
    assert.equal(r.status, 413);
    assert.equal(pedidos.length, 0);
  });

  test("rutas desconocidas y métodos", async () => {
    const { env } = agentes(() => Response.json({}));
    assert.equal((await manejarArgos(pedir("/api/argos/dios"), env))!.status, 404);
    assert.equal((await manejarArgos(pedir("/api/argos/tablero", { method: "POST", body: "{}" }), env))!.status, 405);
  });

  test("sosafe: lee la D1 con la ventana pedida; sin binding, lista vacía", async () => {
    const filas = JSON.parse(leer("sosafe-filas.json"));
    let desde: unknown = null;
    const SOSAFE: BaseD1 = {
      prepare: () => ({
        bind: (...v: unknown[]) => {
          desde = v.at(-1);
          return { all: async <T>() => ({ results: filas as T[] }) };
        },
      }),
    };
    const ahora = Date.parse("2026-12-06T09:00:00Z");
    const res = (await manejarArgos(pedir(`/api/argos/sosafe?desde=${ahora - 3_600_000}`), { SOSAFE }, ahora))!;
    const lista = await res.json();
    assert.equal(desde, "2026-12-06 08:00:00");
    assert.equal(lista.length, 4);
    assert.doesNotMatch(JSON.stringify(lista), /uuid|share_url|media|likes|\+56|@ejemplo/);
    const vacia = (await manejarArgos(pedir("/api/argos/sosafe"), {}))!;
    assert.deepEqual(await vacia.json(), []);
  });

  test("sosafe: si la D1 falla o tarda, 503 legible (la web sigue con la ciudad)", async () => {
    const rota: BaseD1 = {
      prepare() {
        throw new Error("no such table: reports");
      },
    };
    const colgada: BaseD1 = { prepare: () => ({ bind: () => ({ all: () => new Promise(() => {}) }) }) };
    const original = console.warn;
    console.warn = () => {};
    try {
      for (const SOSAFE of [rota, colgada]) {
        const r = (await manejarArgos(pedir("/api/argos/sosafe"), { SOSAFE }, Date.now(), { leer: 30, decidir: 60 }))!;
        assert.equal(r.status, 503);
        assert.match((await r.json()).error, /SoSafe/);
      }
    } finally {
      console.warn = original;
    }
  });
});
