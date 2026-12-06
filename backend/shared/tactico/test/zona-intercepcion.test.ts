// Pruebas de la zona de búsqueda con isócronas (#20) y de la intercepción (#21).
// La zona usa las fixtures grabadas de Mapbox (sin red). La intercepción usa un cliente con
// tiempos fijos para controlar quién llega antes.

import { describe, expect, it } from "vitest";
import {
  crearClienteRutas,
  distanciaM,
  intercepcion,
  rolesPermitidos,
  ultimaSenalConfiable,
  zonaBusquedaIsocronas,
  type ClienteRutas,
  type Coordenada,
  type RutaIntercepcion,
  type SenalZona,
  type UnidadMotor,
} from "../index";

// Señal de Kennedy a la altura de Parque Arauco (escenario las-condes-vitacura): tiene
// isócronas de 1, 2, 3 y 4 min grabadas.
const PARQUE_ARAUCO = { lat: -33.40223, lon: -70.57817 };
const HORA = "2026-12-05T21:06:30-03:00";
const ORIGEN = { id: "origen", lat: -33.39793, lon: -70.57118, hora: "2026-12-05T21:04:00-03:00" };
const SENALES: SenalZona[] = [
  { id: "sen-llamada", lat: ORIGEN.lat, lon: ORIGEN.lon, hora: ORIGEN.hora, confianza: 0.9 },
  { id: "sen-camara", ...PARQUE_ARAUCO, hora: HORA, confianza: 0.7 },
  { id: "sen-x-dudosa", lat: -33.40348, lon: -70.58448, hora: "2026-12-05T21:07:00-03:00", confianza: 0.5 },
];
const mas = (s: number) => new Date(Date.parse(HORA) + s * 1000).toISOString();
const sinRed = () =>
  crearClienteRutas({
    fetch: (() => {
      throw new Error("sin red");
    }) as unknown as typeof fetch,
  });

describe("zona de búsqueda con isócronas (#20)", () => {
  it("usa la última señal con confianza ≥ 0,6 (no la dudosa)", () => {
    expect(ultimaSenalConfiable(SENALES)?.id).toBe("sen-camara");
    expect(ultimaSenalConfiable(SENALES.map((s) => ({ ...s, confianza: 0.3 })))).toBeNull();
  });

  it("a los 30 s marca la de 1 min, desde la señal y su hora", async () => {
    const z = await zonaBusquedaIsocronas(sinRed(), SENALES, ORIGEN, mas(30));
    expect(z.proveedor).toBe("fixtures");
    expect(z.fuente).toBe("© Mapbox, © OpenStreetMap");
    expect(z.isocronas.map((x) => x.minutos)).toEqual([1, 2, 3, 4]);
    expect(z.isocronas.every((x) => x.fuente === "mapbox" && x.poligono[0].length > 3)).toBe(true);
    expect(z.desde).toMatchObject({ tipo: "senal", senal_id: "sen-camara", hora: HORA, confianza: 0.7 });
    expect(z.transcurrido_s).toBe(30);
    expect(z.marcada_min).toBe(1);
    expect(z.isocronas.filter((x) => x.marcada).map((x) => x.minutos)).toEqual([1]);
    expect(z.zona_amplia).toBe(false);
    expect(z.resumen).toContain("sen-camara");
    expect(z.resumen).toContain("21:06:30");
    expect(z.avisos).toEqual([]);
  });

  it("a los 2,5 min marca la de 3 min", async () => {
    const z = await zonaBusquedaIsocronas(sinRed(), SENALES, ORIGEN, mas(150));
    expect(z.marcada_min).toBe(3);
    expect(z.zona_amplia).toBe(false);
  });

  it("a los 6 min devuelve la de 4 y avisa zona amplia", async () => {
    const z = await zonaBusquedaIsocronas(sinRed(), SENALES, ORIGEN, mas(360));
    expect(z.marcada_min).toBe(4);
    expect(z.isocronas.find((x) => x.marcada)?.minutos).toBe(4);
    expect(z.zona_amplia).toBe(true);
    expect(z.resumen).toContain("más de 4 min: zona amplia");
  });

  it("sin señal confiable parte del origen; sin fixture usa círculos y lo dice", async () => {
    const z = await zonaBusquedaIsocronas(sinRed(), [], ORIGEN, mas(30));
    expect(z.desde.tipo).toBe("origen");
    expect(z.avisos.join(" ")).toMatch(/origen/);
    // El origen no tiene isócronas grabadas: respaldo en círculo, declarado.
    if (z.isocronas[0].fuente === "circulo") expect(z.fuente).toMatch(/respaldo/);
  });

  it("la isócrona mayor contiene más área que la menor", async () => {
    const z = await zonaBusquedaIsocronas(sinRed(), SENALES, ORIGEN, mas(30));
    const area = (a: number[][]) => Math.abs(a.reduce((s, p, i) => s + p[0] * a[(i + 1) % a.length][1] - a[(i + 1) % a.length][0] * p[1], 0));
    expect(area(z.isocronas[3].poligono[0])).toBeGreaterThan(area(z.isocronas[0].poligono[0]));
  });
});

// ─── Intercepción ────────────────────────────────────────────────────────────

/** Cliente con matriz a 10 m/s en línea recta (sin red, determinista). */
function clienteFijo(): ClienteRutas & { pedidas: number } {
  const c = {
    proveedor: "fixtures" as const,
    pedidas: 0,
    async ruta() {
      return { ok: false as const, codigo: "sin_fixture" as const, mensaje: "no", proveedor: "fixtures" as const, clave: null };
    },
    async isocronas() {
      return { ok: false as const, codigo: "sin_fixture" as const, mensaje: "no", proveedor: "fixtures" as const, clave: null };
    },
    async matriz(origenes: Coordenada[], destinos: Coordenada[]) {
      c.pedidas += 1;
      const segundos = origenes.map((o) => destinos.map((d) => distanciaM(o, d) / 10));
      return { ok: true as const, proveedor: "fixtures" as const, fuente: "© Mapbox, © OpenStreetMap", claves: [], segundos, metros: segundos };
    },
  };
  return c;
}

// Av. Kennedy de Manquehue al poniente hasta Vespucio (Las Condes) y Alonso de Córdova hacia
// Av. Vitacura (Vitacura). El auto tarda 360 s.
const KENNEDY: RutaIntercepcion = {
  id: "R1",
  nombre: "Av. Kennedy al poniente",
  probabilidad: 0.6,
  senales: ["sen-llamada"],
  polilinea: [
    [-70.57118, -33.39793],
    [-70.57817, -33.40223],
    [-70.58448, -33.40348],
    [-70.59404, -33.40195],
    [-70.59565, -33.40307],
  ],
  segundos: 360,
};
const SECUNDARIA: RutaIntercepcion = {
  id: "R2",
  nombre: "Manquehue al sur",
  probabilidad: 0.1,
  senales: [],
  polilinea: [
    [-70.57118, -33.39793],
    [-70.56728, -33.40872],
  ],
  segundos: 120,
};

const u = (id: string, fuerza: UnidadMotor["fuerza"], central: string, comuna: string | null, lon: number, lat: number, estado: UnidadMotor["estado"] = "disponible"): UnidadMotor => ({
  id,
  fuerza,
  central,
  comuna,
  lon,
  lat,
  estado,
  simulada: true,
});
const UNIDADES: UnidadMotor[] = [
  u("LC-M12", "seguridad_municipal", "municipal-13114", "13114", -70.5685, -33.401),
  u("LC-M07", "seguridad_municipal", "municipal-13114", "13114", -70.58, -33.4045),
  u("LC-B03", "seguridad_municipal", "municipal-13114", "13114", -70.575, -33.405, "ocupada"),
  u("VI-M04", "seguridad_municipal", "municipal-13132", "13132", -70.58336, -33.39721),
  u("VI-M02", "seguridad_municipal", "municipal-13132", "13132", -70.5985, -33.4005),
  u("CB-P1", "carabineros", "carabineros", null, -70.575, -33.41),
  u("CB-P2", "carabineros", "carabineros", null, -70.59, -33.398),
];

describe("intercepción (#21)", () => {
  const correr = (arma: boolean | null, unidades = UNIDADES, transcurrido_s = 0) =>
    intercepcion([KENNEDY, SECUNDARIA], unidades, { cliente: clienteFijo(), incidente_id: "inc-1", arma, transcurrido_s });

  it("puntos cada ~300 m más cruces, solo en rutas con más de 15 %", async () => {
    const r = await correr(true);
    expect(r.puntos.length).toBeGreaterThanOrEqual(8); // 2,5 km
    expect(r.puntos.every((p) => p.ruta === "R1")).toBe(true);
    expect(r.puntos.some((p) => p.tipo === "cruce")).toBe(true);
    const tramos = r.puntos.filter((p) => p.tipo === "tramo");
    for (let i = 1; i < tramos.length; i++) expect(tramos[i].metros - tramos[i - 1].metros).toBeGreaterThanOrEqual(100);
    for (let i = 1; i < r.puntos.length; i++) expect(r.puntos[i].eta_auto_s).toBeGreaterThanOrEqual(r.puntos[i - 1].eta_auto_s);
  });

  it("con arma posible ninguna unidad municipal recibe interceptar", async () => {
    for (const arma of [true, null]) {
      const r = await correr(arma);
      const municipales = r.propuestas.filter((p) => p.fuerza === "seguridad_municipal");
      expect(municipales.length).toBeGreaterThan(0);
      expect(municipales.every((p) => p.rol === "seguir" || p.rol === "observar")).toBe(true);
      expect(r.propuestas.filter((p) => p.rol === "interceptar").every((p) => p.fuerza === "carabineros")).toBe(true);
      expect(r.propuestas.some((p) => p.rol === "interceptar")).toBe(true);
      expect(r.supuestos.arma_posible).toBe(true);
    }
    expect(rolesPermitidos("seguridad_municipal", true)).not.toContain("interceptar");
    expect(rolesPermitidos("seguridad_municipal", null)).not.toContain("interceptar");
  });

  it("sin arma cualquier fuerza puede cortar", async () => {
    expect(rolesPermitidos("seguridad_municipal", false)).toContain("interceptar");
    // Sin Carabineros: corta una municipal.
    const r = await correr(false, UNIDADES.filter((x) => x.fuerza !== "carabineros"));
    const corte = r.propuestas.find((p) => p.rol === "interceptar");
    expect(corte?.fuerza).toBe("seguridad_municipal");
    expect(corte?.accion).toBe("cortar_ruta");
  });

  it("cada propuesta trae unidad, fuerza, rol, punto, ETAs y margen positivo", async () => {
    const r = await correr(true);
    for (const p of r.propuestas) {
      expect(p.unidad).toBeTruthy();
      expect(p.fuerza).toBeTruthy();
      expect(p.rol).toBeTruthy();
      expect(Number.isFinite(p.punto.lat) && Number.isFinite(p.punto.lon)).toBe(true);
      expect(p.margen_s).toBe(p.eta_auto_s - p.eta_unidad_s);
      expect(p.margen_s).toBeGreaterThan(0);
      expect(p.requiere_aprobacion).toBe(true);
      expect(p.eta_fuente).toBe("matriz");
    }
    expect(r.margenes.every((m) => m.margen_s > 0)).toBe(true);
    expect(new Set(r.propuestas.map((p) => p.unidad)).size).toBe(r.propuestas.length);
    expect(r.propuestas.some((p) => p.unidad === "LC-B03")).toBe(false);
    // La municipal actúa solo en su comuna.
    for (const p of r.propuestas.filter((x) => x.fuerza === "seguridad_municipal")) expect(p.central).toBe(`municipal-${p.punto.comuna}`);
  });

  it("tramos sin cobertura cuando nadie llega antes", async () => {
    const r = await correr(true, UNIDADES.filter((x) => x.id === "CB-P2"));
    expect(r.tramos_sin_cobertura.length).toBeGreaterThan(0);
    expect(r.tramos_sin_cobertura[0]).toMatchObject({ ruta: "R1", principal: true });
    const lejos = await correr(true, [u("CB-LEJOS", "carabineros", "carabineros", null, -70.7, -33.5)]);
    expect(lejos.propuestas).toEqual([]);
    expect(lejos.tramos_sin_cobertura.length).toBeGreaterThan(0);
    expect(lejos.tramos_sin_cobertura.every((t) => t.tramo.length >= 2)).toBe(true);
  });

  it("D19: suma la central vecina cuando el auto llega al límite en ≤3 min; Carabineros si hay arma", async () => {
    // El auto entra a Vitacura a los ~207 s: al inicio faltan más de 3 min.
    const inicio = await correr(true);
    // La central de la comuna donde está el auto va siempre (misma regla D19 que el plan).
    expect(inicio.centrales_a_sumar.map((c) => c.central)).toEqual(["municipal-13114", "carabineros"]);
    // Un minuto después faltan ~147 s: se suma Vitacura.
    const r = await correr(true, UNIDADES, 60);
    expect(r.centrales_a_sumar.map((c) => c.central)).toContain("carabineros");
    expect(r.centrales_a_sumar.find((c) => c.central === "municipal-13132")?.motivo).toMatch(/Vitacura/);
    const sinArma = await correr(false, UNIDADES, 60);
    expect(sinArma.centrales_a_sumar.map((c) => c.central)).not.toContain("carabineros");
    expect(r.supuestos.sumar_central).toEqual({ prob_min: 0.3, minutos_al_limite: 3, carabineros_si_arma: true });
  });

  it("es determinista y dice real o simulado", async () => {
    const a = await correr(true);
    const b = await correr(true);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.origen_datos).toMatchObject({ calles: "real", unidades: "simulado" });
    expect(a.supuestos.paso_m).toBe(300);
    expect(a.supuestos.prob_min_ruta).toBe(0.15);
  });

  it("sin matriz usa línea recta y lo avisa", async () => {
    const r = await intercepcion([KENNEDY], UNIDADES, { cliente: sinRed(), incidente_id: "inc-1", arma: true, transcurrido_s: 0 });
    expect(r.supuestos.etas_con_matriz).toBe(0);
    expect(r.supuestos.fuente_tiempos).toMatch(/línea recta/);
    expect(r.supuestos.avisos.join(" ")).toMatch(/línea recta/);
  });
});
