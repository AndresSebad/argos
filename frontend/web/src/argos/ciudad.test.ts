import assert from "node:assert/strict";
import { test } from "node:test";

import { alertaReportes, centroide, conteoComunas, franjaTurno, fuerzaPorCentral, haceCorto, turnoDe } from "./ciudad.ts";

const movil = (id: string, central: string, estado = "disponible", comuna: string | null = "13114", lon = -70.58, lat = -33.41) =>
  ({ id, central, estado, comuna, lon, lat }) as const;

test("fuerza por central: Carabineros primero, luego por tamaño", () => {
  const f = fuerzaPorCentral([
    movil("a", "municipal-13132"), movil("b", "carabineros", "ocupada"), movil("c", "municipal-13114"),
    movil("d", "municipal-13114", "en_ruta"), movil("e", "carabineros"),
  ]);
  assert.deepEqual(f.map((x) => x.central), ["carabineros", "municipal-13114", "municipal-13132"]);
  assert.deepEqual(f[0], { central: "carabineros", total: 2, ronda: 1, ocupadas: 1 });
  assert.equal(f[1].ocupadas, 1);
});

test("alerta de reportes: solo graves de 2 h y cobertura redondeada", () => {
  const ahora = Date.parse("2026-12-11T20:00:00Z");
  const r = (id: string, gravedad: "alta" | "baja", min: number, lng = -70.58, lat = -33.41) =>
    ({ id, tipo: id, gravedad, lng, lat, reportado_en: new Date(ahora - min * 60_000).toISOString() });
  assert.equal(alertaReportes([r("x", "baja", 5)], [], ahora), null);
  assert.equal(alertaReportes([r("x", "alta", 200)], [], ahora), null);
  const a = alertaReportes([r("Robo", "alta", 9), r("Otro", "alta", 90, -70.585)], [movil("m", "carabineros")], ahora)!;
  assert.equal(a.n, 2);
  assert.deepEqual(a.tipos, ["Robo", "Otro"]);
  // ~465 m al segundo reporte → 500 m.
  assert.equal(a.cobertura_m, 500);
  assert.equal(alertaReportes([r("x", "alta", 1)], [], ahora)!.cobertura_m, null);
});

test("haceCorto", () => {
  const ahora = Date.parse("2026-12-11T20:00:00Z");
  assert.equal(haceCorto("2026-12-11T19:51:00Z", ahora), "hace 9 min");
  assert.equal(haceCorto("2026-12-11T17:00:00Z", ahora), "hace 3 h");
});

test("turno: tarde de 14 a 22 en Santiago (UTC−3 en verano)", () => {
  const t = turnoDe(Date.parse("2026-12-11T20:48:30Z")); // 17:48 en Santiago
  assert.equal(t.nombre, "tarde");
  assert.equal(new Date(t.inicio).toISOString(), "2026-12-11T17:00:00.000Z");
  assert.deepEqual(t.siguiente, { nombre: "noche", hora: "22:00" });
  assert.equal(turnoDe(Date.parse("2026-12-12T02:30:00Z")).nombre, "noche"); // 23:30
});

test("franja del turno: inicio, casos del turno, ahora y lo que sigue", () => {
  const ahora = Date.parse("2026-12-11T20:48:00Z");
  const inc = (id: string, hhmmUtc: string, estado: string, resultado: "atrapado" | "escapado" | null = null) =>
    ({ id, tipo: "Encerrona", comuna: "Vitacura", desde: `2026-12-11T${hhmmUtc}:00Z`, estado, resultado, arma: true });
  const f = franjaTurno([inc("viejo", "15:00", "cerrado", "atrapado"), inc("a", "20:40", "cerrado", "escapado"), inc("b", "20:46", "cerrado", "atrapado")], 481, ahora);
  assert.deepEqual(f.map((p) => p.cuando), ["14:00 · TURNO", "17:40 · ESCAPÓ", "17:46 · ATRAPADO", "17:48 · AHORA", "22:00 · SIGUE"]);
  assert.equal(f[3].detalle, "Ciudad en calma · 481 en ronda");
  const g = franjaTurno([inc("c", "20:47", "en_atencion")], 470, ahora);
  assert.equal(g[1].detalle, "Encerrona con arma · Vitacura");
  assert.equal(g[2].detalle, "1 caso en curso · 470 en ronda");
});

test("conteo por comuna y centroide", () => {
  const c = conteoComunas([movil("a", "carabineros"), movil("b", "carabineros", "ocupada"), movil("c", "x", "disponible", "13132")], [{ comuna: "13114" }, { comuna: null }]);
  assert.deepEqual(c.get("13114"), { ronda: 1, camaras: 1 });
  assert.deepEqual(c.get("13132"), { ronda: 1, camaras: 0 });
  assert.deepEqual(centroide([[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]), [1, 1]);
});
