import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lugarDeLlamada, novedades, pistasDeLlamada } from "./llamada.ts";
import type { IncidenteTablero, VistaCaso } from "./tipos.ts";

const inc = (id: string, extra: Partial<IncidenteTablero> = {}): IncidenteTablero => ({
  id,
  tipo: "robo_vehiculo",
  prioridad: "critica",
  gravedad: 4,
  arma: true,
  comuna_actual: "13114",
  lat: -33.398,
  lon: -70.571,
  abierto_en: "2026-12-06T12:52:27.000Z",
  ultima_senal_en: "2026-12-06T12:52:27.000Z",
  centrales: ["municipal-13114"],
  llamadas: ["LLA-conv_1"],
  ruta_principal: null,
  rutas: 0,
  pendientes: [],
  resultado: null,
  en_escena: [],
  simulada: true,
  ...extra,
});

const caso = (texto: string): VistaCaso =>
  ({
    incidente: {
      huida: { direccion: "poniente", punto: null },
      vehiculo: { color: "gris", marca_modelo: null, descripcion: "auto" },
    },
    senales: [
      { id: "sen_2", puerta: "camara", fuente: "cámara", hora: "", lat: null, lon: null, texto: "en Apoquindo. auto gris" },
      { id: "sen_1", puerta: "llamada", fuente: "llamada", hora: "", lat: null, lon: null, texto },
    ],
  }) as unknown as VistaCaso;

describe("C1: llamada entrante", () => {
  it("la primera lectura solo registra lo que ya existe, sin avisos", () => {
    const r = novedades(null, [inc("a"), inc("b")]);
    assert.deepEqual(r.nuevos, []);
    assert.deepEqual([...r.vistos], ["a", "b"]);
  });

  it("avisa solo lo nuevo, abierto por una llamada y sin resultado; el más reciente primero", () => {
    const previos = new Set(["a"]);
    const r = novedades(previos, [
      inc("a"),
      inc("b", { abierto_en: "2026-12-06T12:50:00.000Z" }),
      inc("c", { abierto_en: "2026-12-06T12:55:00.000Z" }),
      inc("d", { resultado: "atrapado" }),
      inc("e", { llamadas: [] }),
    ]);
    assert.deepEqual(
      r.nuevos.map((i) => i.id),
      ["c", "b"],
    );
    assert.equal(r.vistos.size, 5);
    // No cambia el conjunto anterior.
    assert.deepEqual([...previos], ["a"]);
    assert.deepEqual(novedades(r.vistos, [inc("a"), inc("c")]).nuevos, []);
  });

  it("un incidente recién abierto sin su llamada todavía no queda visto: avisa en la lectura siguiente", () => {
    const ahora = Date.parse("2026-12-06T12:52:30.000Z");
    const r1 = novedades(new Set(), [inc("n", { llamadas: [] })], ahora);
    assert.deepEqual(r1.nuevos, []);
    assert.equal(r1.vistos.has("n"), false);
    const r2 = novedades(r1.vistos, [inc("n")], ahora + 1000);
    assert.deepEqual(
      r2.nuevos.map((i) => i.id),
      ["n"],
    );
    // Pasado el plazo sin llamada, queda visto sin aviso.
    assert.equal(novedades(new Set(), [inc("m", { llamadas: [] })], ahora + 120_000).vistos.has("m"), true);
  });

  it("saca el lugar del texto de la llamada", () => {
    assert.equal(lugarDeLlamada(caso("portonazo. en Kennedy con Manquehue. huyen por Kennedy hacia el poniente. auto gris")), "Kennedy con Manquehue");
    assert.equal(lugarDeLlamada(caso("portonazo")), null);
    assert.equal(lugarDeLlamada(null), null);
  });

  it("pistas para buscar el auto, sin patente", () => {
    assert.deepEqual(pistasDeLlamada(caso("x")), ["huye al poniente", "auto gris"]);
    assert.deepEqual(pistasDeLlamada(null), []);
  });
});
