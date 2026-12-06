import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  anchoRutaPor,
  ANCHO_RUTA,
  claseUnidad,
  colorComunaExpr,
  comunasCaso,
  horaCorta,
  leyendaMapaCaso,
  lugarDeSenal,
  origenSenal,
  popupIntercepcion,
  popupRuta,
  popupUnidad,
  rutasConRotulo,
  sumarSegundos,
  textoChipGiro,
  textoIntercepcion,
  zonaGeoMCP,
} from "./capas.ts";
import type { GiroRuta, VistaCaso } from "./tipos.ts";

const anillo = (d: number): [number, number][] => [
  [0, 0],
  [d, 0],
  [d, d],
  [0, 0],
];

describe("zonaGeoMCP", () => {
  it("marca la isócrona menor y pone la más grande primero", () => {
    const z = zonaGeoMCP({
      zona: { velocidad_kmh: 36, isocronas: [{ minutos: 2, anillo: anillo(1) }, { minutos: 10, anillo: anillo(3) }, { minutos: 5, anillo: anillo(2) }] },
    });
    assert.deepEqual(
      z.features.map((f) => [f.properties.minutos, f.properties.menor]),
      [
        [10, false],
        [5, false],
        [2, true],
      ],
    );
  });
  it("sin zona no hay rasgos", () => {
    assert.equal(zonaGeoMCP({ zona: null }).features.length, 0);
  });
});

describe("comunasCaso", () => {
  it("junta las comunas de las centrales municipales, el origen y la actual", () => {
    const caso = {
      incidente: {
        centrales: [
          { central: "carabineros", motivo: "", no_confirmado: false, unidades: [] },
          { central: "municipal-13132", motivo: "", no_confirmado: false, unidades: [] },
        ],
        comuna_origen: "13114",
        comuna_actual: "13132",
      },
    } as unknown as Pick<VistaCaso, "incidente">;
    assert.deepEqual(comunasCaso(caso), [13114, 13132]);
  });
});

describe("colorComunaExpr", () => {
  it("da el color de la central de cada comuna y gris si no hay", () => {
    const e = colorComunaExpr();
    assert.equal(e[0], "match");
    const i = e.indexOf(13114);
    assert.equal(e[i + 1], "#3fc7bc");
    assert.equal(e[e.length - 1], "#738091");
  });
});

describe("anchoRutaPor", () => {
  it("multiplica el ancho de la ruta y con 1 lo deja igual", () => {
    assert.equal(anchoRutaPor(1), ANCHO_RUTA);
    assert.deepEqual(anchoRutaPor(2.2), ["*", 2.2, ANCHO_RUTA]);
  });
});

describe("intercepción", () => {
  const base = { ruta: "R3", unidad: "cb-r2", eta_auto_s: 283, eta_unidad_s: 60, margen_s: 282 };
  it("dice la sigla y el margen, sin id crudo", () => {
    assert.equal(textoIntercepcion(base), "CAR 2 · 4:42 antes");
    assert.equal(textoIntercepcion({ ...base, margen_s: -30 }), "CAR 2 · 0:30 tarde");
  });
  it("con la unidad ya en el punto dice «en posición»", () => {
    assert.equal(textoIntercepcion({ ...base, eta_unidad_s: 0 }), "CAR 2 en posición");
  });
  it("el popup explica los dos tiempos", () => {
    const p = popupIntercepcion(base);
    assert.equal(p.titulo, "Intercepción en R3");
    assert.deepEqual(p.lineas, ["El auto llegaría en 4 min 43 s", "CAR 2 llega en 1 min: 4 min 42 s antes"]);
    assert.ok(!JSON.stringify(p).includes("cb-r2"));
  });
});

describe("rutas", () => {
  it("no rotula las rutas bajo el 5 %", () => {
    const r = rutasConRotulo([
      { id: "R1", probabilidad: 0.6, polilinea: [[0, 0], [1, 1]] },
      { id: "R2", probabilidad: 0.04, polilinea: [[0, 0], [1, 1]] },
      { id: "R3", probabilidad: 0.36, polilinea: [[0, 0]] },
    ]);
    assert.deepEqual(r.map((x) => x.id), ["R1"]);
  });
  it("el popup dice la probabilidad y el viaje", () => {
    assert.deepEqual(popupRuta({ id: "R1", probabilidad: 0.36, duracion_s: 240 }, true), {
      titulo: "R1 · 36 %",
      lineas: ["La ruta más probable ahora", "4 min de viaje"],
    });
  });
});

describe("textoChipGiro", () => {
  const giro: GiroRuta = {
    hora: "2026-12-06T15:19:00Z",
    de: { id: "R1", probabilidad: 0.4, polilinea: [] },
    a: { id: "R3", probabilidad: 0.77, antes: 0.3 },
    reanclada: false,
    senal: { id: "sen_x", puerta: "llamada", fuente: "llamada", hora: "2026-12-06T15:19:00Z", lat: null, lon: null },
  };
  it("dice la nueva favorita, la anterior y la causa con hora local", () => {
    assert.deepEqual(textoChipGiro(giro), { titulo: "Cambia la ruta más probable: R3 77 %", detalle: "antes R1 · por otra llamada, 12:19" });
  });
  it("re-anclada no compara ids", () => {
    const t = textoChipGiro({ ...giro, reanclada: true, senal: null });
    assert.equal(t.titulo, "Rutas recalculadas desde lo visto: R3 77 %");
    assert.equal(t.detalle, "");
  });
});

describe("señales", () => {
  it("saca solo el lugar del texto", () => {
    assert.equal(lugarDeSenal("portonazo. en Kennedy con Manquehue. huyen al poniente"), "Kennedy con Manquehue");
    assert.equal(lugarDeSenal("sin lugar"), null);
  });
  it("dice quién vio el auto", () => {
    assert.equal(origenSenal({ puerta: "llamada", fuente: "llamada" }), "Llamada");
    assert.equal(origenSenal({ puerta: "monitoreo", fuente: "terreno" }), "Patrulla");
    assert.equal(origenSenal({ puerta: "monitoreo", fuente: "sensor" }), "Monitoreo");
  });
  it("horaCorta usa la hora de Santiago", () => {
    assert.equal(horaCorta("2026-12-06T15:15:30Z"), "12:15");
    assert.equal(horaCorta(null), "");
  });
});

describe("patrullas", () => {
  it("clases según misión, ronda, escena y plan", () => {
    assert.equal(claseUnidad({ estado: "en_ruta", en_plan: true, en_escena: false, mision: true }), "etiqueta unidad con-destino");
    assert.equal(claseUnidad({ estado: "disponible", en_plan: false, en_escena: false, mision: false }), "etiqueta unidad en-ronda fuera-plan");
    assert.equal(claseUnidad({ estado: "ocupada", en_plan: true, en_escena: true, mision: false }), "etiqueta unidad en-escena");
    assert.equal(claseUnidad({ estado: "ocupada", en_plan: true, en_escena: false, mision: false }), "etiqueta unidad ocupada");
  });
  it("el popup dice nombre, estado, central y llegada sin id crudo", () => {
    const p = popupUnidad({ id: "cb-r2", central: "carabineros", estado: "en_ruta", en_plan: true, en_escena: false, mision: true, llega_en: "2026-12-06T15:19:10Z" });
    assert.deepEqual(p, { titulo: "Carabineros 2", lineas: ["En camino · Carabineros", "Llega 12:19"] });
    const q = popupUnidad({ id: "cb-r2", central: "carabineros", estado: "ocupada", en_plan: true, en_escena: true, mision: false });
    assert.deepEqual(q.lineas, ["En escena · Carabineros", "En el lugar"]);
  });
  it("sumarSegundos da la hora de llegada", () => {
    assert.equal(sumarSegundos("2026-12-06T15:00:00.000Z", 90), "2026-12-06T15:01:30.000Z");
    assert.equal(sumarSegundos("x", 90), null);
  });
});

describe("leyendaMapaCaso", () => {
  const caso = {
    rutas: [{ id: "R1", probabilidad: 0.6, duracion_s: 200, polilinea: [[0, 0], [1, 1]] }],
    recorrido: [
      [0, 0],
      [1, 1],
    ],
    zona: { velocidad_kmh: 36, isocronas: [{ minutos: 2, anillo: anillo(1) }] },
    puntos: [{ id: "p", ruta: "R1", lat: 0, lon: 0, eta_auto_s: 1, unidad: "cb-r2", eta_unidad_s: 0, margen_s: 1 }],
    sin_cobertura: [],
    ultimo_avistamiento: { lat: 0, lon: 0, hora: "2026-12-06T15:00:00Z", senal_id: "s" },
    incidente: {
      centrales: [
        { central: "carabineros", motivo: "", no_confirmado: false, unidades: [] },
        { central: "municipal-13114", motivo: "", no_confirmado: false, unidades: [] },
      ],
    },
  } as unknown as VistaCaso;
  it("en curso: solo lo que se dibuja, sin «Sin cobertura» en 0, y una muestra por central", () => {
    assert.deepEqual(
      leyendaMapaCaso(caso, false).map((p) => p.texto),
      ["Ruta probable", "Lo visto", "Auto", "Zona", "Intercepción", "Carabineros", "Las Condes"],
    );
  });
  it("atrapado: lo visto en verde, la captura y las centrales", () => {
    const p = leyendaMapaCaso(caso, true);
    assert.deepEqual(p.map((x) => x.texto), ["Recorrido visto", "Captura", "Carabineros", "Las Condes"]);
    assert.equal(p[0].muestra, "visto-verde");
  });
});
