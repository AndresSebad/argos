import { describe, expect, it } from "vitest";
import { distancia, simplificarHasta, trazado, type Punto } from "../src/mundo/geo";
import { iniciarRondas, proximaAlarma, type EventoMundo } from "../src/mundo/eventos";
import { posicion, posiciones } from "../src/mundo/posiciones";
import { rondasDemo, VELOCIDAD_KMH } from "../src/mundo/rondas";

const rondas = rondasDemo();
const lc = rondas.find((r) => r.unidad === "lc-m12")!;
const T0 = "2026-12-06T21:00:00-03:00";
const masSegundos = (iso: string, s: number) => new Date(Date.parse(iso) + s * 1000).toISOString();

describe("rondas de la demo", () => {
  it("tiene 4 o 5 municipales y 2 de Carabineros por comuna, con bucle cerrado y simulado", () => {
    for (const comuna of ["13114", "13132"]) {
      const de = rondas.filter((r) => r.comuna === comuna);
      const muni = de.filter((r) => r.fuerza === "seguridad_municipal").length;
      expect(muni).toBeGreaterThanOrEqual(4);
      expect(muni).toBeLessThanOrEqual(5);
      expect(de.filter((r) => r.fuerza === "carabineros")).toHaveLength(2);
    }
    for (const r of rondas) {
      expect(r.esquinas.length).toBeGreaterThanOrEqual(4);
      expect(r.esquinas.length).toBeLessThanOrEqual(6);
      expect(r.velocidad_kmh).toBe(VELOCIDAD_KMH[r.tipo]);
      expect(r.fuente).toMatch(/Simulado/);
      expect(r.trazado.puntos.length).toBeLessThanOrEqual(201);
      const p = r.trazado.puntos;
      expect(p[0]).toEqual(p[p.length - 1]);
      expect(r.trazado.largo_m).toBeGreaterThan(1000);
    }
  });
});

describe("posicion", () => {
  it("a t0 está en el primer punto", () => {
    const p = posicion(lc.trazado, T0, 25, T0);
    expect([p.lon, p.lat]).toEqual(lc.trazado.puntos[0]);
    expect(p.avance_m).toBe(0);
  });

  it("al completar el bucle (largo / velocidad) vuelve al inicio", () => {
    const vuelta_s = lc.trazado.largo_m / ((25 * 1000) / 3600);
    const p = posicion(lc.trazado, T0, 25, masSegundos(T0, vuelta_s));
    expect(distancia([p.lon, p.lat], lc.trazado.puntos[0])).toBeLessThan(1);
  });

  it("avanza lo esperado y es determinística", () => {
    const hora = masSegundos(T0, 60);
    const a = posicion(lc.trazado, T0, 25, hora);
    const b = posicion(lc.trazado, T0, 25, hora);
    expect(a).toEqual(b);
    expect(a.avance_m).toBeCloseTo(416.7, 0);
    expect(a.rumbo).toBeGreaterThanOrEqual(0);
    expect(a.rumbo).toBeLessThan(360);
  });
});

describe("posiciones con eventos", () => {
  const destino: Punto = [-70.5727, -33.3988];
  const desde = posiciones([lc], iniciarRondas(["lc-m12"], T0), masSegundos(T0, 120))[0];
  const ruta = trazado([[desde.lon, desde.lat], destino]);
  const hDespacho = masSegundos(T0, 120);
  const hLlegada = masSegundos(T0, 300);
  const eventos: EventoMundo[] = [
    ...iniciarRondas(["lc-m12"], T0),
    { tipo: "crimen", id: "cr-1", hora: masSegundos(T0, 100), lat: destino[1], lon: destino[0] },
    { tipo: "decision", unidad: "lc-m12", crimen_id: "cr-1", resultado: "confirmada", hora: masSegundos(T0, 110) },
    { tipo: "despacho", id: "de-1", unidad: "lc-m12", crimen_id: "cr-1", hora: hDespacho, destino: { lat: destino[1], lon: destino[0] }, trazado: ruta, llegada: hLlegada },
  ];

  it("sin inicio de ronda queda fuera de servicio", () => {
    expect(posiciones([lc], [], T0)[0].estado).toBe("fuera_de_servicio");
  });

  it("decisión confirmada marca asignada", () => {
    expect(posiciones([lc], eventos, masSegundos(T0, 115))[0].estado).toBe("asignada");
  });

  it("despachada va por el trazado y llega a la hora de llegada", () => {
    const medio = posiciones([lc], eventos, masSegundos(T0, 210))[0];
    expect(medio.estado).toBe("en_ruta");
    const mitad = distancia(ruta.puntos[0], [medio.lon, medio.lat]);
    expect(mitad).toBeCloseTo(ruta.largo_m / 2, -1);

    const llego = posiciones([lc], eventos, hLlegada)[0];
    expect(llego.estado).toBe("ocupada");
    expect(distancia([llego.lon, llego.lat], destino)).toBeLessThan(1);
    const despues = posiciones([lc], eventos, masSegundos(T0, 900))[0];
    expect([despues.lon, despues.lat]).toEqual([llego.lon, llego.lat]);
  });

  it("volver a ronda la reincorpora desde el punto más cercano del bucle", () => {
    const hVolver = masSegundos(T0, 600);
    const con = [...eventos, { tipo: "volver", unidad: "lc-m12", hora: hVolver } as const];
    const u = posiciones([lc], con, hVolver)[0];
    expect(u.estado).toBe("disponible");
    expect(distancia([u.lon, u.lat], destino)).toBeLessThan(150);
    const luego = posiciones([lc], con, masSegundos(hVolver, 60))[0];
    expect(distancia([u.lon, u.lat], [luego.lon, luego.lat])).toBeGreaterThan(50);
  });

  it("proximaAlarma da la llegada pendiente y null cuando ya llegó", () => {
    expect(proximaAlarma(eventos.slice(0, 3), hDespacho)).toBeNull();
    expect(proximaAlarma(eventos, hDespacho)).toBe(hLlegada);
    expect(proximaAlarma(eventos, masSegundos(T0, 400))).toBe(hLlegada);
    const conLlegada: EventoMundo[] = [...eventos, { tipo: "llegada", unidad: "lc-m12", despacho_id: "de-1", hora: hLlegada }];
    expect(proximaAlarma(conLlegada, hLlegada)).toBeNull();
    // Un despacho registrado después de `ahora` no cuenta todavía.
    expect(proximaAlarma(eventos, masSegundos(T0, 115))).toBeNull();
  });
});

describe("simplificar", () => {
  it("respeta el máximo de puntos", () => {
    const linea: Punto[] = Array.from({ length: 1000 }, (_, i) => [-70.57 + i * 1e-4, -33.4 + Math.sin(i / 5) * 1e-3]);
    expect(simplificarHasta(linea, 15, 200).length).toBeLessThanOrEqual(200);
  });
});
