import { describe, test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import {
  armarAlertas,
  direccionDe,
  distanciaM,
  FaltaConfirmacion,
  LugarAmbiguo,
  normalizarLugar,
  proponer,
  resolverCorredor,
  resolverLugar,
  rutaDesde,
} from "../src/durante";
import { CORREDORES, EVENTOS, LUGARES, UNIDADES } from "../src/escenario";
import { FUENTE_RUTAS } from "../../shared/tactico";

const PORTONAZO = {
  tipo: "portonazo",
  categoria: "ROBOS CON VIOLENCIA E INTIMIDACIÓN",
  lugar: "Kennedy con Manquehue",
  huida: "por Kennedy hacia el poniente",
  vehiculo: "sedán gris",
  personas: 2,
  arma: "si" as const,
  hora: "21:04",
};

// Límites comunales reales (BCN), los mismos que dibuja el mapa.
type Anillo = number[][];
const geo = JSON.parse(readFileSync(join(process.cwd(), "ui/geo/comunas.json"), "utf8")) as {
  features: { properties: { nombre: string }; geometry: { type: string; coordinates: Anillo[] | Anillo[][] } }[];
};
function dentro([x, y]: number[], anillo: Anillo): boolean {
  let c = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function comunaReal(lng: number, lat: number): string | undefined {
  for (const f of geo.features) {
    const poligonos = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as Anillo[][];
    if (poligonos.some((p) => dentro([lng, lat], p[0]))) return f.properties.nombre.toUpperCase();
  }
}

describe("escenario", () => {
  test("cada lugar cae en su comuna según los límites de la BCN", () => {
    for (const l of LUGARES) assert.equal(comunaReal(l.lng, l.lat), l.comuna, l.id);
  });

  test("cada unidad municipal está dentro de su comuna", () => {
    for (const u of UNIDADES.filter((u) => u.jurisdiccion !== "region")) {
      assert.equal(comunaReal(u.lng, u.lat), u.jurisdiccion, u.id);
    }
  });

  test("los eventos y corredores apuntan a lugares que existen", () => {
    const ids = new Set(LUGARES.map((l) => l.id));
    for (const e of EVENTOS) if (e.lugar) assert.ok(ids.has(e.lugar), e.lugar);
    for (const c of CORREDORES) for (const p of c.puntos) assert.ok(ids.has(p), p);
  });
});

describe("resolverLugar", () => {
  test("acepta texto parcial, sin tildes y en minúsculas", () => {
    assert.equal(resolverLugar("kennedy con manquehue").id, "kennedy-manquehue");
    assert.equal(resolverLugar("PARQUE ARAUCO").id, "kennedy-parque-arauco");
    assert.equal(resolverLugar("alonso de cordova con kennedy").id, "kennedy-alonso-cordova");
  });

  test("el alias más específico gana", () => {
    assert.equal(resolverLugar("Apoquindo con Manquehue").id, "apoquindo-manquehue");
  });

  test("si no lo ubica, devuelve los lugares conocidos", () => {
    assert.throws(() => resolverLugar("Plaza de Armas"), /Lugares conocidos/);
  });

  test("tolera \"Av.\", \"y\" y \"esquina\" en vez de \"con\"", () => {
    assert.equal(normalizarLugar("Av. Kennedy y Manquehue"), "KENNEDY CON MANQUEHUE");
    assert.equal(resolverLugar("Av. Kennedy y Manquehue").id, "kennedy-manquehue");
    assert.equal(resolverLugar("kennedy esquina alonso de córdova").id, "kennedy-alonso-cordova");
  });

  test("si es ambiguo, devuelve las opciones en vez de adivinar", () => {
    assert.throws(
      () => resolverLugar("kennedy"),
      (e: unknown) => e instanceof LugarAmbiguo && e.opciones.length === 3 && e.opciones.every((o) => o.id.startsWith("kennedy")),
    );
  });

  test("acepta coordenadas en texto, en cualquier orden", () => {
    assert.equal(resolverLugar("-70.5955,-33.403").comuna, "VITACURA");
    assert.equal(resolverLugar("-33.403, -70.5955").comuna, "VITACURA");
  });

  test("con coordenadas usa la comuna del lugar más cercano", () => {
    assert.equal(resolverLugar({ lng: -70.5955, lat: -33.403 }).comuna, "VITACURA");
  });
});

describe("ruta", () => {
  test("Kennedy al poniente parte en el punto más cercano y los tiempos crecen", () => {
    const corredor = resolverCorredor("huyen por Kennedy hacia el poniente")!;
    assert.equal(corredor.id, "kennedy-poniente");
    const ruta = rutaDesde(corredor, resolverLugar("Kennedy con Manquehue"));
    assert.equal(ruta[0].lugar, "Av. Kennedy con Manquehue");
    for (let i = 1; i < ruta.length; i++) assert.ok(ruta[i].minutos > ruta[i - 1].minutos);
  });

  test("distancia razonable (Manquehue → Alonso de Córdova por Kennedy ≈ 1,4 km)", () => {
    const d = distanciaM(resolverLugar("Kennedy con Manquehue"), resolverLugar("Kennedy con Alonso de Cordova"));
    assert.ok(d > 1000 && d < 1800, String(d));
  });
});

// proponer ahora es async: los tiempos salen del motor táctico compartido (backend/shared/tactico)
// con el cliente de rutas. Sin cliente usa las fixtures grabadas de Mapbox: corre sin red.
describe("proponer", async () => {
  const p = await proponer(PORTONAZO);

  test("detecta el cruce a Vitacura con hora estimada", () => {
    assert.equal(p.cruce?.comuna, "VITACURA");
    assert.match(p.cruce!.hora_estimada!, /^21:\d{2}$/);
  });

  test("con arma: la unidad municipal sigue a distancia, sin interceptar", () => {
    const seguir = p.acciones[0];
    assert.equal(seguir.accion, "seguir");
    assert.ok(seguir.unidad!.startsWith("LC-"));
    assert.match(seguir.motivo, /sin interceptar/);
  });

  test("no propone unidades ocupadas", () => {
    assert.ok(!p.acciones.some((a) => a.unidad === "LC-B03"));
  });

  test("Carabineros corta la ruta y una unidad de Vitacura toma el seguimiento", () => {
    assert.ok(p.acciones.some((a) => a.accion === "cortar_ruta" && a.unidad?.startsWith("CB-")));
    assert.ok(p.acciones.some((a) => a.accion === "sumar_central"));
    const vitacura = p.acciones.find((a) => a.unidad?.startsWith("VI-"));
    assert.ok(vitacura);
    assert.equal(vitacura!.llega_antes, true);
  });

  test("avisa a las tres centrales", () => {
    assert.deepEqual(p.centrales.map((c) => c.id).sort(), ["carabineros", "sc-las-condes", "sc-vitacura"]);
  });

  test("el arma sube la gravedad a alta como mínimo", async () => {
    assert.ok((await proponer({ ...PORTONAZO, categoria: "HURTOS" })).incidente.gravedad >= 6);
  });

  test("sin huida no hay ruta ni cruce, y la unidad acude al lugar", async () => {
    const q = await proponer({ ...PORTONAZO, huida: undefined, arma: "no", categoria: "HURTOS" });
    assert.equal(q.ruta.length, 0);
    assert.equal(q.cruce, null);
    assert.equal(q.acciones[0].accion, "acudir");
    assert.ok(!q.centrales.some((c) => c.id === "carabineros"));
  });
});

describe("proponer con el motor compartido (#21)", async () => {
  const p = await proponer(PORTONAZO);

  test("tiempos por calle leídos de rutas grabadas, sin red ni avisos de respaldo", () => {
    assert.equal(p.supuestos.proveedor_rutas, "fixtures");
    assert.equal(p.supuestos.fuente_tiempos, FUENTE_RUTAS);
    assert.equal(p.supuestos.tramos_con_ruta, p.supuestos.tramos_total);
    assert.equal(p.supuestos.intercepcion?.etas_con_matriz, p.supuestos.intercepcion?.etas_total);
    assert.ok(p.linea.length > p.ruta.length, "la línea sigue las calles");
    assert.equal(p.origen_datos.unidades, "demo");
  });

  test("cada acción con unidad trae rol, punto, ETA de la unidad, ETA del vehículo y margen", () => {
    for (const a of p.acciones.filter((x) => x.unidad && x.accion !== "acudir")) {
      assert.ok(a.rol, a.unidad);
      assert.ok(a.punto, a.unidad);
      assert.equal(a.margen_s, a.eta_vehiculo_s! - a.eta_unidad_s!);
      assert.ok(a.margen_s! > 0, `${a.unidad} llega antes`);
    }
  });

  test("con arma ninguna unidad municipal corta la ruta", () => {
    const municipales = p.acciones.filter((a) => a.unidad && !a.unidad.startsWith("CB-"));
    assert.ok(municipales.length > 0);
    assert.ok(municipales.every((a) => a.accion !== "cortar_ruta" && a.rol !== "interceptar"));
  });

  test("puntos cada ~300 m más cruces y márgenes solo positivos", () => {
    const i = p.intercepcion!;
    assert.ok(i.puntos.length >= 6);
    assert.ok(i.puntos.some((x) => x.tipo === "cruce"));
    assert.ok(i.margenes.every((m) => m.margen_s > 0));
  });

  test("D19: el cruce a Vitacura queda a más de 3 min, la central se propone sin sumarse sola", () => {
    const sumar = p.acciones.find((a) => a.accion === "sumar_central")!;
    assert.match(sumar.motivo, /D19/);
    assert.ok(p.intercepcion!.centrales_a_sumar.some((c) => c.central === "carabineros"));
  });

  test("es determinista", async () => {
    assert.equal(JSON.stringify(await proponer(PORTONAZO)), JSON.stringify(p));
  });
});

describe("proponer usa el mismo planTactico que argos-agents", async () => {
  const p = await proponer(PORTONAZO);

  test("lee la dirección de la huida", () => {
    assert.equal(direccionDe("por Kennedy hacia el poniente"), "poniente");
    assert.equal(direccionDe("se fue al nororiente"), "nororiente");
    assert.equal(direccionDe("no se sabe"), null);
    assert.equal(direccionDe("huyeron al oeste"), "poniente");
    assert.equal(direccionDe("hacia el noreste"), "nororiente");
    assert.equal(direccionDe("HACIA EL NORTE"), "norte");
  });

  test("trae rutas probables que suman 1, zona, D19 y supuestos con fuente", () => {
    const plan = p.plan!;
    assert.ok(plan.rutas.length > 0);
    const suma = plan.rutas.reduce((s, r) => s + r.probabilidad, 0);
    assert.ok(Math.abs(suma - 1) < 0.01);
    assert.ok(plan.zona);
    assert.ok(plan.centrales_a_sumar.some((c) => c.central === "carabineros"));
    assert.equal(plan.supuestos.proveedor_rutas, "fixtures");
    assert.equal(plan.origen_datos.unidades, "simulado"); // del motor compartido; la salida lo quita
  });

  test("con arma, en el plan ninguna unidad municipal intercepta", () => {
    for (const x of p.plan!.propuestas) if (x.central !== "carabineros") assert.notEqual(x.rol, "interceptar");
  });
});

describe("proponer con señales posteriores (#23)", async () => {
  const sin = await proponer(PORTONAZO);
  const con = await proponer({
    ...PORTONAZO,
    senales: [
      { tipo: "red_social", hora: "21:07", lugar: "parque arauco", fuente: "Grupo de vecinos (simulado)" },
      { tipo: "camara", hora: "21:09", lugar: "Kennedy con Alonso de Cordova", huida: "hacia el norte" },
    ],
  });

  test("sin señales la entrada de antes sigue igual", () => {
    assert.deepEqual(sin.senales, []);
  });

  test("cada señal entra al motor con su confianza por defecto y su efecto", () => {
    assert.equal(con.senales.length, 2);
    assert.equal(con.senales[0].confianza, 0.4);
    assert.equal(con.senales[1].confianza, 0.85);
    assert.equal(con.senales[1].direccion, "norte");
    assert.ok(con.senales.every((s) => s.efecto && s.explicacion));
  });

  test("las señales mueven las probabilidades y la zona parte del último avistamiento confiable", () => {
    assert.notDeepEqual(
      con.plan!.rutas.map((r) => r.probabilidad),
      sin.plan!.rutas.map((r) => r.probabilidad),
    );
    assert.match(con.plan!.zona ?? "", /21:09/);
  });

  test("una señal con lugar ambiguo pide precisarlo", async () => {
    await assert.rejects(
      proponer({ ...PORTONAZO, senales: [{ tipo: "camara", hora: "21:09", lugar: "kennedy" }] }),
      (e: unknown) => e instanceof LugarAmbiguo && e.campo === "senales[0].lugar",
    );
  });
});

describe("armarAlertas", () => {
  const base = {
    centrales: ["sc-vitacura", "carabineros", "Las Condes"],
    resumen: "Portonazo con arma, sedán gris huye por Kennedy al poniente; cruza a Vitacura ~21:08.",
    tipo: "portonazo",
    lugar: "Kennedy con Manquehue",
    arma: "si" as const,
  };

  test("sin confirmación del operador no envía nada", () => {
    assert.throws(() => armarAlertas({ ...base, confirmado_por_operador: false }), FaltaConfirmacion);
  });

  test("con confirmación, la misma alerta para cada central (simulada)", () => {
    const a = armarAlertas({ ...base, confirmado_por_operador: true }, new Date("2026-12-06T00:09:00Z"));
    assert.equal(a.demo, true);
    assert.deepEqual(a.destinatarios.map((d) => d.central).sort(), ["carabineros", "sc-las-condes", "sc-vitacura"]);
  });

  test("central desconocida devuelve las opciones", () => {
    assert.throws(() => armarAlertas({ ...base, centrales: ["PDI"], confirmado_por_operador: true }), /Centrales:/);
  });
});
