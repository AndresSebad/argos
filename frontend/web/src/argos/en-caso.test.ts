import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { asignadasDelCaso, sospechosoDe, textoFuenteSenal, textoVelocidad } from "./adaptadores.ts";
import type { UnidadCaso, VistaCaso } from "./tipos.ts";

const base = JSON.parse(readFileSync(new URL("../../fixtures/argos/caso-municipal-13114.json", import.meta.url), "utf8")) as VistaCaso;
const unidad = (id: string, extra: Partial<UnidadCaso>): UnidadCaso => ({ ...base.unidades[0], id, ...extra });

describe("en el caso", () => {
  test("solo las despachadas a este caso; la que lo atrapó primero", () => {
    const caso = {
      ...base,
      unidades: [
        unidad("lc-r1", { estado: "en_ruta", asignada: true, velocidad_kmh: 72 }),
        unidad("lc-r2", { estado: "disponible", en_plan: true }),
        unidad("cb-r2", { estado: "ocupada", asignada: true }),
      ],
      final: { resultado: "atrapado", unidad: "cb-r2" },
    } as VistaCaso;
    assert.deepEqual(asignadasDelCaso(caso).map((u) => u.id), ["cb-r2", "lc-r1"]);
  });

  test("el sospechoso es lo último visto, con su fuente y la velocidad estimada; resuelto, no se muestra", () => {
    const s = base.senales[0];
    const caso = {
      ...base,
      resultado: null,
      senales: [{ ...s, id: "s1", fuente: "camara" }],
      ultimo_avistamiento: { lat: -33.4, lon: -70.57, hora: "2026-12-07T13:32:05Z", senal_id: "s1" },
      zona: { velocidad_kmh: 77, isocronas: [] },
    } as VistaCaso;
    assert.deepEqual(sospechosoDe(caso), { lng: -70.57, lat: -33.4, hora: "2026-12-07T13:32:05Z", fuente: "camara", kmh: 77 });
    assert.equal(sospechosoDe({ ...caso, resultado: "atrapado" }), null);
    assert.equal(textoFuenteSenal("camara"), "cámara");
  });

  test("velocidad en texto", () => {
    assert.equal(textoVelocidad(91.6), "92 km/h");
    assert.equal(textoVelocidad(0), "quieta");
    assert.equal(textoVelocidad(undefined), null);
  });
});

describe("tarjeta de captura", async () => {
  const { tarjetaCaptura } = await import("./captura.ts");
  test("resume quién, cuánto y con qué", () => {
    const s = base.senales[0];
    const caso = {
      ...base,
      resultado: "atrapado",
      incidente: { ...base.incidente, abierto_en: "2026-12-07T13:32:00Z" },
      senales: [{ ...s, id: "a", fuente: "camara" }, { ...s, id: "b", fuente: "camara" }, { ...s, id: "c", fuente: "llamada" }],
      unidades: [unidad("cb-r2", { estado: "ocupada", asignada: true })],
      final: { resultado: "atrapado", hora: "2026-12-07T13:33:03Z", unidad: "cb-r2", central: "carabineros", lat: -33.4, lon: -70.57 },
    } as unknown as VistaCaso;
    const t = tarjetaCaptura(caso)!;
    assert.equal(t.hora, "10:33:03"); // hora de Santiago, no UTC
    assert.match(t.quien!, /^CAR 2 · /);
    assert.deepEqual(t.cifras.slice(0, 3), ["01:03 desde la llamada", "2 cámaras lo vieron", "1 unidad"]);
    // Escapó sin un evento visible: no se sabe dónde, no hay tarjeta.
    assert.equal(tarjetaCaptura({ ...caso, resultado: "escapado", final: { ...(caso as never as { final: object }).final, resultado: "escapado" } } as never), null);
  });

  test("escapó tras un choque: tarjeta naranja donde pasó, sin ids internos", () => {
    const caso = {
      ...base,
      resultado: "escapado",
      final: {
        resultado: "escapado", como: "choque", hora: "2026-12-07T13:33:03Z", unidad: null, central: null, lat: -33.4, lon: -70.57,
        texto: "El auto chocó (calle residencial). vi-r12 llegó, pero los ocupantes escaparon a pie entre las calles. Escapó.",
      },
    } as unknown as VistaCaso;
    const t = tarjetaCaptura(caso)!;
    assert.equal(t.titulo, "Escapó");
    assert.equal(t.evento, "Choque");
    assert.equal(t.como, "El auto chocó (calle residencial). VIT 12 llegó, pero los ocupantes escaparon a pie entre las calles.");
  });

  test("atrapado tras un choque: la primera frase y la probabilidad", () => {
    const caso = {
      ...base,
      resultado: "atrapado",
      unidades: [unidad("vi-r12", { estado: "ocupada", asignada: true })],
      final: {
        resultado: "atrapado", como: "choque", probabilidad: 0.93, hora: "2026-12-07T13:33:03Z", unidad: "vi-r12", central: "municipal-13132", lat: -33.4, lon: -70.57,
        texto: "El auto chocó (autopista con tráfico rápido). vi-r12, con 2 unidades más, llegó de inmediato y detuvo a los ocupantes.",
      },
    } as unknown as VistaCaso;
    const t = tarjetaCaptura(caso)!;
    assert.equal(t.evento, "Choque");
    assert.equal(t.como, "El auto chocó (autopista con tráfico rápido). Probabilidad de detenerlos tras el choque: 93 %.");
    assert.match(t.quien!, /lo detuvo tras el choque/);
  });
});

describe("cámaras del caso", async () => {
  const { camarasDelCaso } = await import("./captura.ts");
  test("marca con la hora las que vieron el auto", () => {
    const camaras = [
      { id: "cam-a", nombre: "A", comuna: null, lat: -33.39, lon: -70.56 },
      { id: "cam-b", nombre: "B", comuna: null, lat: -33.41, lon: -70.6 },
    ];
    const s = base.senales[0];
    const caso = { senales: [{ ...s, fuente: "camara", lat: -33.39, lon: -70.56, hora: "2026-12-07T13:32:05Z" }] };
    assert.deepEqual(camarasDelCaso(camaras, caso).map((c) => c.vio), ["2026-12-07T13:32:05Z", null]);
    assert.deepEqual(camarasDelCaso(camaras, null).map((c) => c.vio), [null, null]);
  });
});
