import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { manejarAgente, type AgenteEnv, type RespuestaAgente } from "../src/agente";
import type { DepsTwilio } from "../src/twilio";
import type { Almacen } from "../src/crimen";
import type { CrimenLlamada } from "../../shared/voz/contrato";

const SECRETO = "secreto-de-prueba";
const env = { DB: {} as D1Database, VOZ_SECRETO: SECRETO, VOZ_NUMEROS: "+56 9 1111 2222" } satisfies AgenteEnv;

function deps(): DepsTwilio & { datos: Map<string, CrimenLlamada>; reenviados: CrimenLlamada[] } {
  const datos = new Map<string, CrimenLlamada>();
  const reenviados: CrimenLlamada[] = [];
  const almacen: Almacen = {
    async obtener(id) {
      return datos.get(id) ?? null;
    },
    async guardar(c) {
      datos.set(c.id, c);
    },
  };
  return { datos, reenviados, almacen, ahora: () => new Date("2026-12-10T21:04:00Z"), reenviar: async (c) => void reenviados.push(c) };
}

function tool(cuerpo: unknown, auth = `Bearer ${SECRETO}`, metodo = "POST") {
  return new Request("https://argos-voz.test/voz/agente/crimen", {
    method: metodo,
    headers: { "content-type": "application/json", authorization: auth },
    body: metodo === "POST" ? JSON.stringify(cuerpo) : undefined,
  });
}

async function llamar(d: ReturnType<typeof deps>, cuerpo: unknown, e: AgenteEnv = env) {
  const r = await manejarAgente(tool(cuerpo), e, d);
  return { status: r.status, cuerpo: (await r.json()) as RespuestaAgente };
}

describe("agente de voz: autenticación", () => {
  test("sin VOZ_SECRETO no entra nada (503)", async () => {
    const r = await manejarAgente(tool({}), { DB: env.DB }, deps());
    assert.equal(r.status, 503);
  });

  test("secreto equivocado o ausente: 401 y no guarda", async () => {
    const d = deps();
    for (const auth of ["Bearer otro", "", "otro"]) {
      const r = await manejarAgente(tool({ conversation_id: "conv_1", tipo: "portonazo", lugar: "Kennedy con Manquehue" }, auth), env, d);
      assert.equal(r.status, 401);
    }
    assert.equal(d.datos.size, 0);
  });

  test("acepta el secreto con o sin el prefijo Bearer", async () => {
    for (const auth of [`Bearer ${SECRETO}`, SECRETO]) {
      const r = await manejarAgente(tool({ conversation_id: "conv_b", tipo: "portonazo", lugar: "Kennedy con Manquehue" }, auth), env, deps());
      assert.equal(r.status, 200);
    }
  });

  test("línea cerrada: el agente se despide y no se guarda nada", async () => {
    const d = deps();
    const { cuerpo } = await llamar(d, { conversation_id: "conv_1", tipo: "portonazo", lugar: "Kennedy con Manquehue" }, { ...env, VOZ_LINEA: "Cerrada" });
    assert.equal(cuerpo.ok, false);
    assert.match(cuerpo.mensaje, /cerrada/);
    assert.equal(d.datos.size, 0);
  });

  test("solo POST", async () => {
    const r = await manejarAgente(tool(null, `Bearer ${SECRETO}`, "GET"), env, deps());
    assert.equal(r.status, 405);
  });

  test("número fuera de la lista blanca: el agente se despide, no se guarda", async () => {
    const d = deps();
    const { cuerpo } = await llamar(d, { conversation_id: "conv_1", llamante: "+56 9 9999 0000", tipo: "portonazo", lugar: "Kennedy con Manquehue" });
    assert.equal(cuerpo.ok, false);
    assert.match(cuerpo.mensaje, /no está autorizado/);
    assert.equal(d.datos.size, 0);
  });

  test("número de la lista o sin número (navegador): pasa, y el número no se guarda", async () => {
    const d = deps();
    await llamar(d, { conversation_id: "conv_1", llamante: "+56911112222", tipo: "portonazo", lugar: "Kennedy con Manquehue" });
    await llamar(d, { conversation_id: "conv_2", llamante: "{{system__caller_id}}", tipo: "portonazo", lugar: "Kennedy con Manquehue" });
    assert.equal(d.datos.size, 2);
    assert.ok(!JSON.stringify([...d.datos.values()]).includes("1111"));
  });
});

describe("agente de voz: registrar_crimen", () => {
  test("qué y dónde bastan: queda en la esquina, con fuente del agente, y entra al mundo vivo", async () => {
    const d = deps();
    const { status, cuerpo } = await llamar(d, { conversation_id: "conv_1", tipo: "portonazo", lugar: "Kennedy con Manquehue", arma: "no_se_sabe" });
    assert.equal(status, 200);
    assert.equal(cuerpo.ok, true);
    assert.equal(cuerpo.id, "LLA-conv_1");
    assert.equal(cuerpo.en_mapa, true);
    assert.match(cuerpo.mensaje, /^Registrado: portonazo en .*Las centrales ya lo ven/);
    assert.ok(cuerpo.faltan.includes("hacia dónde huyeron"));
    const c = d.datos.get("LLA-conv_1")!;
    assert.notEqual(c.lugar.lat, null);
    assert.equal(c.fuente, "Llamada a la central (agente de voz ElevenLabs)");
    assert.equal(c.categoria, "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
    assert.equal(d.reenviados.length, 1);
  });

  test("una corrección actualiza el mismo crimen y conserva lo ya dicho", async () => {
    const d = deps();
    await llamar(d, { conversation_id: "conv_1", tipo: "portonazo", lugar: "Kennedy con Manquehue", personas: 2 });
    const { cuerpo } = await llamar(d, {
      conversation_id: "conv_1",
      huida: "por Kennedy hacia el poniente",
      vehiculo: "sedán gris",
      arma: "si",
      personas: "3",
    });
    assert.match(cuerpo.mensaje, /^Actualizado/);
    assert.equal(cuerpo.version, 2);
    assert.equal(d.datos.size, 1);
    const c = d.datos.get("LLA-conv_1")!;
    assert.equal(c.tipo, "portonazo");
    assert.notEqual(c.lugar.lat, null);
    assert.equal(c.huida, "por Kennedy hacia el poniente");
    assert.equal(c.arma, "si");
    assert.equal(c.personas, 3);
  });

  test("vacíos del LLM (\"\", \"null\", \"no sé\") no pisan lo ya dicho", async () => {
    const d = deps();
    await llamar(d, { conversation_id: "conv_1", tipo: "portonazo", lugar: "Kennedy con Manquehue", vehiculo: "sedán gris", arma: "si" });
    await llamar(d, { conversation_id: "conv_1", tipo: "", lugar: "null", vehiculo: "no sé", arma: "" });
    const c = d.datos.get("LLA-conv_1")!;
    assert.equal(c.tipo, "portonazo");
    assert.equal(c.vehiculo, "sedán gris");
    assert.equal(c.arma, "si");
  });

  test("sin qué o sin dónde: no registra y dice qué falta", async () => {
    const d = deps();
    const { cuerpo } = await llamar(d, { conversation_id: "conv_1", tipo: "portonazo" });
    assert.equal(cuerpo.ok, false);
    assert.deepEqual(cuerpo.faltan, ["dónde ocurrió (una esquina o un lugar conocido)"]);
    assert.equal(d.datos.size, 0);
  });

  test("sin id de conversación: 400", async () => {
    const { status } = await llamar(deps(), { tipo: "portonazo", lugar: "Kennedy con Manquehue" });
    assert.equal(status, 400);
  });

  test("categoría del agente: vale si es exacta; si no, deciden las reglas", async () => {
    const d = deps();
    await llamar(d, { conversation_id: "a", tipo: "me quitaron el celular", lugar: "Kennedy con Manquehue", categoria: "robos por sorpresa" });
    await llamar(d, { conversation_id: "b", tipo: "portonazo", lugar: "Kennedy con Manquehue", categoria: "CUALQUIER COSA" });
    assert.equal(d.datos.get("LLA-a")!.categoria, "ROBOS POR SORPRESA");
    assert.equal(d.datos.get("LLA-a")!.gravedad, 6);
    assert.equal(d.datos.get("LLA-b")!.categoria, "ROBOS CON VIOLENCIA E INTIMIDACIÓN");
  });

  test("solo la comuna: aproximado y pide una esquina", async () => {
    const d = deps();
    const { cuerpo } = await llamar(d, { conversation_id: "c", tipo: "portonazo", lugar: "un pasaje sin nombre", comuna: "Las Condes" });
    assert.match(cuerpo.mensaje, /aproximado al centro de Las Condes/);
    assert.equal(cuerpo.en_mapa, true);
  });

  test("nada en la respuesta dice simulado (D33)", async () => {
    const { cuerpo } = await llamar(deps(), { conversation_id: "d", tipo: "portonazo", lugar: "Kennedy con Manquehue" });
    assert.ok(!/simulad/i.test(JSON.stringify(cuerpo)));
  });
});
