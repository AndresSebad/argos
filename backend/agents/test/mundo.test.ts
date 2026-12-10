// Pruebas del mundo vivo (src/mundo, issue #37): rondas deterministas, misiones por calles y
// vuelta a la ronda. Sin red: usa la red y la matriz empaquetadas.

import { describe, expect, it } from "vitest";
import { armarMoviles, EPOCA_MUNDO, FLOTA, unidadDeMovil } from "../src/mundo/flota";
import { armarRonda, asentar, asignarMision, cortarAlLlegar, liberar, llegada, PARAMETROS_MUNDO, posicionMovil, proximoCambio, puntoDeRetoma, type Movil } from "../src/mundo/rondas";
import { PARAMETROS } from "../../shared/tactico/parametros";
import { centralActiva } from "../src/config";
import { grafoEmpaquetado } from "../src/tactico";
import { distanciaALinea, distanciaM } from "../../shared/tactico/geo";

const grafo = grafoEmpaquetado();
const T = Date.parse("2026-12-06T21:04:00-03:00");
const MIN = 60_000;
const KENNEDY_MANQUEHUE = { lat: -33.39793, lon: -70.57118 };

const movil = (id: string): Movil => {
  const s = FLOTA.find((x) => x.unidad_id === id)!;
  return armarMoviles(grafo, s.central).find((m) => m.unidad_id === id)!;
};
const coord = (p: { lon: number; lat: number }) => [p.lon, p.lat];

describe("flota", () => {
  it("tiene al menos dos móviles por central de la etapa y dos de Carabineros", () => {
    for (const c of ["municipal-13114", "municipal-13132", "municipal-13115", "municipal-13123", "carabineros"]) {
      expect(armarMoviles(grafo, c).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("todos los sectores usan nodos de la red y arman una ronda con largo", () => {
    for (const s of FLOTA) {
      const r = armarRonda(grafo, s.puntos);
      expect(r.largo_m).toBeGreaterThan(500);
      expect(r.geometria.length).toBeGreaterThan(2);
    }
  });

  it("las unidades son simuladas, de su central y con comuna", () => {
    for (const s of FLOTA) {
      const u = unidadDeMovil(movil(s.unidad_id), T)!;
      expect(u.simulada).toBe(true);
      expect(u.central).toBe(s.central);
      expect(u.estado).toBe("disponible");
      expect(u.comuna).not.toBeNull();
      if (s.central.startsWith("municipal-")) expect(centralActiva(s.central)).toBe(true);
    }
  });

  it("dos unidades del mismo sector no parten juntas", () => {
    const [a, b] = armarMoviles(grafo, "municipal-13114");
    expect(a.desfase_m).not.toBe(b.desfase_m);
  });
});

describe("ronda", () => {
  it("misma hora, misma posición; aunque se vuelva a armar", () => {
    const a = posicionMovil(movil("lc-r1"), T);
    const b = posicionMovil(movil("lc-r1"), T);
    expect(a).toEqual(b);
  });

  it("se mueve por la calle a la velocidad de ronda", () => {
    const m = movil("vi-r1");
    const p0 = posicionMovil(m, T);
    const p1 = posicionMovil(m, T + MIN);
    const d = distanciaM(coord(p0), coord(p1));
    // 25 km/h son ~417 m por minuto; en línea recta puede ser menos por las curvas.
    expect(d).toBeGreaterThan(50);
    expect(d).toBeLessThanOrEqual(420);
    expect(distanciaALinea(m.ronda.geometria, coord(p1))).toBeLessThan(5);
  });

  it("a las 21:05:30 cada unidad de la flota está sobre su ronda (a menos de 30 m)", () => {
    const t = Date.parse("2026-12-06T21:05:30-03:00");
    for (const s of FLOTA) {
      const m = movil(s.unidad_id);
      const p = posicionMovil(m, t);
      expect(p.fase).toBe("ronda");
      expect(distanciaALinea(m.ronda.geometria, coord(p)), s.unidad_id).toBeLessThan(30);
    }
  });

  it("es cíclica: una vuelta entera la deja en el mismo punto", () => {
    const m = movil("pr-r1");
    const vuelta = (m.ronda.largo_m / (m.velocidad_kmh / 3.6)) * 1000;
    const a = posicionMovil(m, EPOCA_MUNDO + 5 * MIN);
    const b = posicionMovil(m, EPOCA_MUNDO + 5 * MIN + vuelta);
    expect(distanciaM(coord(a), coord(b))).toBeLessThan(2);
  });
});

describe("misión", () => {
  const m = movil("lc-r1");
  const conMision = asignarMision(grafo, m, T, { destino: KENNEDY_MANQUEHUE, incidente_id: "INC-1", propuesta_id: "P-1" });
  const mi = conMision.mision!;

  it("antes de la confirmación no cambia nada", () => {
    expect(posicionMovil(conMision, T - MIN)).toEqual(posicionMovil(m, T - MIN));
  });

  it("sale desde donde estaba y va por calles al destino", () => {
    const aqui = posicionMovil(m, T);
    expect(distanciaM(mi.ida.geometria[0], coord(aqui))).toBeLessThan(150);
    expect(distanciaM(mi.ida.geometria[mi.ida.geometria.length - 1], coord(KENNEDY_MANQUEHUE))).toBeLessThan(5);
    expect(mi.ida.hasta_ms).toBeGreaterThan(T);
    const medio = posicionMovil(conMision, (T + mi.ida.hasta_ms) / 2);
    expect(medio.fase).toBe("ida");
    expect(medio.incidente_id).toBe("INC-1");
    expect(distanciaALinea(mi.ida.geometria, coord(medio))).toBeLessThan(5);
    expect(unidadDeMovil(conMision, (T + mi.ida.hasta_ms) / 2)!.estado).toBe("en_ruta");
  });

  it("la unidad publica su misión con lo que le falta de la ida", () => {
    const t = (T + mi.ida.hasta_ms) / 2;
    const u = unidadDeMovil(conMision, t)!;
    expect(u.mision?.incidente_id).toBe("INC-1");
    expect(u.mision?.fase).toBe("ida");
    expect(u.mision?.llega_en).toBe(new Date(mi.ida.hasta_ms).toISOString());
    const ruta = u.mision!.ruta;
    expect(ruta.length).toBeGreaterThan(1);
    expect(ruta.length).toBeLessThanOrEqual(80);
    // Empieza donde está la unidad y termina en el destino.
    expect(distanciaM(ruta[0], [u.lon, u.lat])).toBeLessThan(5);
    expect(distanciaM(ruta[ruta.length - 1], coord(KENNEDY_MANQUEHUE))).toBeLessThan(5);
    // Atendiendo: sin ruta. En ronda: sin misión.
    expect(unidadDeMovil(conMision, mi.ida.hasta_ms + MIN)!.mision).toMatchObject({ fase: "atencion", ruta: [] });
    expect(unidadDeMovil(m, T)!.mision).toBeUndefined();
    expect(unidadDeMovil(conMision, mi.vuelta.hasta_ms + MIN)!.mision).toBeUndefined();
  });

  it("atiende en el destino y queda ocupada", () => {
    const t = mi.ida.hasta_ms + MIN;
    const p = posicionMovil(conMision, t);
    expect(p.fase).toBe("atencion");
    expect(distanciaM(coord(p), coord(KENNEDY_MANQUEHUE))).toBeLessThan(5);
    expect(unidadDeMovil(conMision, t)!.estado).toBe("ocupada");
  });

  it("vuelve al punto de su ronda más cercano al incidente y la retoma desde ahí", () => {
    const p = posicionMovil(conMision, mi.vuelta.hasta_ms);
    expect(p.fase).toBe("ronda");
    const retoma = puntoDeRetoma(m, coord(KENNEDY_MANQUEHUE));
    expect(distanciaM(coord(p), retoma.punto)).toBeLessThan(5);
    expect(mi.retoma_m).toBeCloseTo(retoma.metros, 3);
    // Sigue patrullando: un minuto después está sobre su ronda, en otro punto.
    const luego = posicionMovil(conMision, mi.vuelta.hasta_ms + MIN);
    expect(distanciaALinea(m.ronda.geometria, coord(luego))).toBeLessThan(5);
    expect(distanciaM(coord(luego), coord(p))).toBeGreaterThan(50);
    const despues = asentar(conMision, mi.vuelta.hasta_ms + MIN);
    expect(despues.mision).toBeNull();
    expect(posicionMovil(despues, mi.vuelta.hasta_ms + 2 * MIN)).toEqual(posicionMovil(conMision, mi.vuelta.hasta_ms + 2 * MIN));
  });

  it("avisa cada cambio de fase en orden", () => {
    const horas: number[] = [];
    let t = T;
    for (let h = proximoCambio(conMision, t); h !== null; h = proximoCambio(conMision, t)) {
      horas.push(h);
      t = h;
    }
    expect(horas).toEqual([mi.ida.hasta_ms, mi.atiende_hasta_ms, mi.vuelta.hasta_ms]);
    expect(proximoCambio(m, T)).toBeNull();
  });

  it("el operador puede liberarla antes: vuelve desde donde está", () => {
    const t = (T + mi.ida.hasta_ms) / 2;
    const aqui = posicionMovil(conMision, t);
    const libre = liberar(grafo, conMision, t);
    const p = posicionMovil(libre, t + 1000);
    expect(p.fase).toBe("vuelta");
    expect(distanciaM(coord(p), coord(aqui))).toBeLessThan(50);
    expect(distanciaM(libre.mision!.vuelta.geometria.at(-1)!, puntoDeRetoma(m, coord(aqui)).punto)).toBeLessThan(5);
    expect(libre.mision!.liberada_antes).toBe(true);
  });

  it("una nueva misión reemplaza a la anterior desde la posición actual", () => {
    const t = mi.ida.hasta_ms + MIN;
    const otra = asignarMision(grafo, conMision, t, { destino: { lat: -33.4182, lon: -70.6015 }, incidente_id: "INC-2" });
    expect(distanciaM(otra.mision!.ida.geometria[0], coord(KENNEDY_MANQUEHUE))).toBeLessThan(150);
    expect(posicionMovil(otra, t + 1000).incidente_id).toBe("INC-2");
  });
});

describe("misión que resuelve al llegar", () => {
  const m = movil("lc-r1");
  const conMision = asignarMision(grafo, m, T, { destino: KENNEDY_MANQUEHUE, incidente_id: "LLAM-1", resuelve: true });
  const mi = conMision.mision!;

  it("no se queda atendiendo: al llegar vuelve a su ronda", () => {
    expect(mi.resuelve).toBe(true);
    expect(mi.atiende_hasta_ms).toBe(mi.ida.hasta_ms);
    expect(posicionMovil(conMision, mi.ida.hasta_ms + 1000).fase).toBe("vuelta");
  });

  it("anota la llegada a la hora en que llega, no antes", () => {
    expect(llegada(conMision, mi.ida.hasta_ms - 1000)).toBeNull();
    expect(llegada(conMision, mi.ida.hasta_ms + MIN)).toEqual({ incidente_id: "LLAM-1", llamada_id: null, llego_ms: mi.ida.hasta_ms });
    // Una misión normal (sin resuelve) no cuenta como llegada.
    const normal = asignarMision(grafo, m, T, { destino: KENNEDY_MANQUEHUE, incidente_id: "INC-1" });
    expect(llegada(normal, normal.mision!.ida.hasta_ms + MIN)).toBeNull();
  });

  it("si la liberan antes de llegar, no resuelve", () => {
    const libre = liberar(grafo, conMision, (T + mi.ida.hasta_ms) / 2);
    expect(llegada(libre, mi.vuelta.hasta_ms + MIN)).toBeNull();
  });

  it("usa el camino por calle que le pasan (Mapbox) en vez de la red", () => {
    const aqui = posicionMovil(m, T);
    const geometria = [coord(aqui), [-70.58, -33.4], coord(KENNEDY_MANQUEHUE)] as [number, number][];
    const conCalle = asignarMision(grafo, m, T, {
      destino: KENNEDY_MANQUEHUE,
      incidente_id: "LLAM-2",
      resuelve: true,
      calles: { ida: { geometria, tiempo_s: 300 } },
    });
    expect(conCalle.mision!.ida.geometria).toEqual(geometria);
    // A un incidente va en emergencia: el tiempo de Mapbox por el factor del motor táctico.
    expect(conCalle.mision!.ida.hasta_ms).toBe(T + Math.round(300_000 * PARAMETROS_MUNDO.factor_ida_emergencia));
  });

  it("en emergencia llega cuando dice el motor; sin incidente, al tiempo de Mapbox", () => {
    const aqui = posicionMovil(m, T);
    const geometria = [coord(aqui), [-70.58, -33.4], coord(KENNEDY_MANQUEHUE)] as [number, number][];
    expect(PARAMETROS_MUNDO.factor_ida_emergencia).toBe(PARAMETROS.factor_unidad_emergencia);
    const sinIncidente = asignarMision(grafo, m, T, { destino: KENNEDY_MANQUEHUE, calles: { ida: { geometria, tiempo_s: 300 } } });
    expect(sinIncidente.mision!.ida.hasta_ms).toBe(T + 300_000);
  });
});

describe("la patrulla se detiene al llegar a su destino", () => {
  it("corta el camino que pasa por el destino y sigue hasta un retorno; el tiempo baja en proporción", () => {
    // Pasa por el destino (vértice 2) y sigue 1 km más para volver por la otra pista.
    const destino: [number, number] = [-70.5776, -33.4003];
    const geometria: [number, number][] = [[-70.5700, -33.3980], [-70.5740, -33.3992], destino, [-70.5820, -33.4016], [-70.5780, -33.4005]];
    const c = cortarAlLlegar({ geometria, tiempo_s: 300 }, destino);
    expect(c.geometria[c.geometria.length - 1]).toEqual(destino);
    expect(c.geometria.length).toBe(4);
    expect(c.tiempo_s).toBeLessThan(150);
    expect(c.tiempo_s).toBeGreaterThan(0);
  });

  it("sin pasar por el destino antes del final, el camino queda igual", () => {
    const destino: [number, number] = [-70.5776, -33.4003];
    const c = { geometria: [[-70.5700, -33.3980], [-70.5740, -33.3992], destino] as [number, number][], tiempo_s: 100 };
    expect(cortarAlLlegar(c, destino)).toBe(c);
  });
});

describe("flota del resto de Santiago", () => {
  it("una radiopatrulla por cuadrante, con ronda por calles, todas distintas de la flota de D23", async () => {
    const { FLOTA_CIUDAD } = await import("../src/mundo/flota");
    const ids = new Set([...FLOTA, ...FLOTA_CIUDAD].map((s) => s.unidad_id));
    expect(ids.size).toBe(FLOTA.length + FLOTA_CIUDAD.length);
    expect(FLOTA_CIUDAD.length).toBeGreaterThanOrEqual(200);
    for (const s of FLOTA_CIUDAD) {
      expect(s.central).toBe("carabineros");
      expect(s.geometria?.length ?? 0, s.unidad_id).toBeGreaterThanOrEqual(3);
    }
    // Más ciudad, más cuadrantes: Maipú (23 en el Plan Cuadrante) tiene más que San Miguel (3).
    const de = (prefijo: string) => FLOTA_CIUDAD.filter((s) => s.unidad_id.startsWith(prefijo)).length;
    expect(de("cb-maipu-")).toBeGreaterThan(15);
    expect(de("cb-san-miguel-")).toBe(3);
  });
});
