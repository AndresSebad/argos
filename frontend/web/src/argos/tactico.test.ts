import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { carreraPorRuta, cortesDelCaso, huecoPrincipal, marcasTiempo, metros, misionesDelCaso, tareaMapa, textoHueco, textoMarca } from "./tactico.ts";
import type { PropuestaCaso, VistaCaso } from "./tipos.ts";

const base = JSON.parse(readFileSync(new URL("../../fixtures/argos/caso-municipal-13114.json", import.meta.url), "utf8")) as VistaCaso;
const T = "2026-12-11T12:00:00.000Z";

function propuesta(unidad: string, rol: PropuestaCaso["rol"], destino: [number, number], extra: Partial<PropuestaCaso> = {}): PropuestaCaso {
  return {
    ...base.propuestas[0],
    id: `pro-${unidad}-${rol}`,
    unidad,
    central: unidad.startsWith("cb") ? "carabineros" : "municipal-13114",
    rol,
    destino: { lon: destino[0], lat: destino[1], nombre: null },
    estado: "confirmada",
    margen_s: null,
    accion: "unidad.despachar",
    ...extra,
  };
}

/** Caso con CAR 2 cortando R1 en su punto, LCO 1 siguiéndolo y LCO 2 detrás de apoyo. */
function caso(cambios: Partial<VistaCaso> = {}): VistaCaso {
  const p1 = base.puntos[0]; // R1, cb-r2, margen 48
  const unidades = base.unidades.map((u) => {
    if (u.id === "cb-r2") return { ...u, estado: "ocupada" as const, lon: p1.lon, lat: p1.lat };
    if (u.id === "lc-r1") return { ...u, estado: "en_ruta" as const, siguiendo: true, velocidad_kmh: 41 };
    if (u.id === "lc-r2") return { ...u, estado: "en_ruta" as const, siguiendo: true, velocidad_kmh: 40.6 };
    return u;
  });
  return {
    ...base,
    unidades,
    propuestas: [
      propuesta("cb-r2", "interceptar", [p1.lon, p1.lat]),
      propuesta("lc-r1", "seguir", [-70.57, -33.4]),
      propuesta("lc-r2", "seguir", [-70.57, -33.4], { motivo: "Contacto: lc-r2 tiene el auto a la vista y se suma de apoyo detrás de lc-r1" }),
    ],
    decisiones: [],
    ...cambios,
  };
}

describe("mapa táctico", () => {
  test("misiones: la confirmada manda; la frenada no cuenta", () => {
    const c = caso();
    const frenada = propuesta("vi-r1", "interceptar", [-70.58, -33.4], { id: "fr" });
    const m = misionesDelCaso({ ...c, propuestas: [...c.propuestas, frenada], decisiones: [{ propuesta_id: "fr", central: "x", resultado: "frenada", cambio: null, hora: T, operador: null }] });
    assert.ok(m.has("cb-r2"));
    assert.ok(!m.has("vi-r1"));
  });

  test("cortes: la unidad en su punto, con la ruta y el margen del punto", () => {
    const [corte, ...resto] = cortesDelCaso(caso());
    assert.equal(resto.length, 0);
    assert.equal(corte.unidad, "cb-r2");
    assert.equal(corte.ruta, "R1");
    assert.equal(corte.margen_s, 48);
    assert.equal(corte.en_posicion, true);
    assert.ok(corte.rumbo != null && corte.rumbo >= 0 && corte.rumbo < 360);
  });

  test("cortes: ninguno con el caso resuelto", () => {
    assert.deepEqual(cortesDelCaso(caso({ resultado: "atrapado" })), []);
  });

  test("carrera por ruta: la más probable primero, con su corte y margen", () => {
    const filas = carreraPorRuta(caso());
    assert.deepEqual(filas.map((f) => f.ruta), ["R1", "R2", "R3"]);
    assert.equal(filas[0].favorita, true);
    assert.equal(filas[0].corte?.unidad, "cb-r2");
    assert.equal(filas[0].margen_s, 48);
    assert.ok(filas[0].auto_s != null && filas[0].auto_s > 0);
    assert.equal(filas[1].corte, null);
    assert.ok(filas[1].auto_s != null && filas[1].auto_s > 0);
  });

  test("hueco: la favorita sin corte, con quién lo sigue", () => {
    const c = caso({ propuestas: caso().propuestas.filter((p) => p.unidad !== "cb-r2") });
    const h = huecoPrincipal(c);
    assert.equal(h?.titulo, "R1 · SIN CORTE");
    assert.equal(h?.detalle, "LO SIGUEN LCO 1 Y LCO 2");
    assert.match(textoHueco(c, carreraPorRuta(c)) ?? "", /^Ninguna unidad alcanza a llegar antes por esa ruta\. Lo siguen LCO 1 y LCO 2\.$/);
    assert.equal(huecoPrincipal(caso()), null);
  });

  test("marcas cada 30 s desde donde va el auto", () => {
    const r = base.rutas[0];
    const marcas = marcasTiempo(r.polilinea, 36, r.polilinea[0]);
    assert.ok(marcas.length >= 2);
    assert.equal(marcas[0].s, 30);
    assert.ok(Math.abs(metros(r.polilinea[0], [marcas[0].lng, marcas[0].lat]) - 300) < 60);
    assert.equal(textoMarca(90), "+1:30");
  });

  test("rótulo de cada unidad: qué hace, corto", () => {
    const c = caso();
    const m = misionesDelCaso(c);
    const u = (id: string) => c.unidades.find((x) => x.id === id)!;
    assert.equal(tareaMapa(u("lc-r1"), m.get("lc-r1"), undefined), "SIGUE · 41 km/h");
    assert.equal(tareaMapa(u("lc-r2"), m.get("lc-r2"), undefined), "DETRÁS · 41 km/h");
    const corte = cortesDelCaso(c)[0];
    assert.equal(tareaMapa(u("cb-r2"), m.get("cb-r2"), corte), null);
    assert.equal(tareaMapa({ ...u("cb-r2"), estado: "en_ruta", velocidad_kmh: 60 }, m.get("cb-r2"), { ...corte, en_posicion: false }), "VA A R1");
    assert.equal(tareaMapa({ ...u("vi-r1"), estado: "en_ruta" }, { ...m.get("lc-r1")!, apoyo: false }, undefined), "VA A SEGUIRLO");
  });
});

test("cortes por punto: dos unidades en el mismo lugar, una barrera", async () => {
  const { cortesPorPunto } = await import("./tactico.ts");
  const [a] = cortesDelCaso(caso());
  const juntos = cortesPorPunto([a, { ...a, id: "corte-x", unidad: "lc-r9", unidades: ["lc-r9"], margen_s: 70, en_posicion: false }]);
  assert.equal(juntos.length, 1);
  assert.deepEqual(juntos[0].unidades, ["cb-r2", "lc-r9"]);
  assert.equal(juntos[0].margen_s, 70);
});

describe("secuencia del caso", () => {
  test("pasado, ahora y lo que sigue; sin intentos fallidos", async () => {
    const { pasosSecuencia } = await import("./tactico.ts");
    const t = (s: number) => new Date(Date.parse(T) + s * 1000).toISOString();
    const p1 = base.puntos[0];
    const c = caso({
      generado_en: t(63),
      incidente: { ...base.incidente, abierto_en: t(0), tipo: "robo_vehiculo", arma: true },
      senales: [{ ...base.senales[0], id: "v", fuente: "terreno", hora: t(21), texto: "El móvil vi-r7 ve un auto que calza con el aviso, a unos 80 m." }],
      recorrido: [[-70.57, -33.39], [-70.57, -33.4]],
      pensamiento: [{ id: "x", hora: t(40), actor: "argos", central: null, texto: "El caso cruza de Vitacura a Las Condes.", fuente: "" }],
      unidades: caso().unidades.map((u) => (u.id === "cb-r2" ? { ...u, estado: "en_ruta" as const, lon: p1.lon + 0.01 } : u)),
      propuestas: [propuesta("cb-r2", "interceptar", [p1.lon, p1.lat], { id: "c6", eta_s: 70 }), propuesta("lc-r1", "seguir", [-70.57, -33.4])],
      decisiones: [{ propuesta_id: "c6", central: "carabineros", resultado: "confirmada", cambio: null, hora: t(10), operador: null }],
    });
    const pasos = pasosSecuencia(c);
    assert.deepEqual(pasos.map((p) => p.titulo), ["Llamada", "Despacho", "A la vista", "Cruce", "Ahora", "Sigue"]);
    assert.equal(pasos[0].detalle, "Robo con arma");
    assert.equal(pasos[1].detalle, "Argos manda a CAR 2");
    assert.equal(pasos[2].detalle, "VIT 7 ve el auto");
    assert.equal(pasos[3].detalle, "Pasa a Las Condes");
    assert.equal(pasos[4].cuando, "01:03");
    assert.equal(pasos[4].detalle, "LCO 1 lo sigue al sur");
    assert.equal(pasos[5].cuando, "En 0:17");
    assert.equal(pasos[5].detalle, "CAR 2 en posición en R1");
  });
});
