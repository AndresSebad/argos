import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { estadoCaso, resolverEscenario, resumenCaso } from "../src/caso";
import { estadoReplay } from "../src/replay";

// estado_caso (#23): el caso de T02 (#15) a una hora, con el motor compartido y fixtures (sin red).
describe("estado_caso", async () => {
  const inicio = await estadoCaso({ hora: "21:04" });
  const medio = await estadoCaso({ hora: "21:07" });
  const fin = await estadoCaso({ hora: "21:09" });

  test("trae todo lo de replay_incidente: el panel de hoy lo lee igual", () => {
    const viejo = estadoReplay("21:07");
    assert.deepEqual(medio.escenario, viejo.escenario);
    assert.deepEqual(medio.incidentes, viejo.incidentes);
    assert.deepEqual(medio.fuente, viejo.fuente);
  });

  test("rutas con trazado por calle y probabilidades que suman 1", () => {
    for (const e of [inicio, medio, fin]) {
      assert.ok(e.rutas.length > 0);
      assert.ok(Math.abs(e.rutas.reduce((s, r) => s + r.probabilidad, 0) - 1) < 0.01);
      for (const r of e.rutas) {
        assert.ok(r.linea.length >= 2 && r.linea.every((c) => c.length === 2));
        assert.ok(r.explicacion);
      }
    }
  });

  test("zona con isócronas (polígonos) desde el último avistamiento confiable", () => {
    assert.ok(fin.zona && fin.zona.isocronas.length > 0);
    assert.ok(fin.zona.isocronas[0].poligono[0].length > 3);
    assert.match(fin.zona.ultimo_avistamiento.hora, /21:09/);
    // La publicación de vecinos (confianza 0,4) no ancla la zona.
    assert.match(medio.zona!.ultimo_avistamiento.hora, /21:04/);
  });

  test("cada señal mueve las rutas y queda en la bitácora en orden", () => {
    const horas = fin.bitacora.map((b) => b.hora);
    assert.deepEqual(horas, [...horas].sort());
    assert.equal(fin.bitacora.filter((b) => b.tipo === "senal").length, 3);
    assert.ok(fin.bitacora.some((b) => b.tipo === "motor" && b.hora === "21:09"));
    assert.ok(fin.rutas[0].probabilidad > inicio.rutas[0].probabilidad);
  });

  test("patrullas de las tres centrales y propuestas pendientes, sin despachar", () => {
    assert.deepEqual([...new Set(fin.patrullas.map((p) => p.central))].sort(), ["carabineros", "sc-las-condes", "sc-vitacura"]);
    for (const e of [inicio, medio, fin]) {
      assert.ok(e.propuestas.length > 0);
      for (const p of e.propuestas) {
        assert.equal(p.estado, "pendiente");
        assert.equal(p.requiere_confirmacion, true);
      }
    }
    assert.ok(fin.patrullas.some((p) => p.propuesta));
  });

  test("con arma, ninguna unidad municipal intercepta", () => {
    assert.equal(inicio.incidente?.arma, "si");
    for (const p of inicio.propuestas) if (p.central !== "carabineros") assert.notEqual(p.rol, "interceptar");
  });

  test("declara fuente, período, supuestos y que es simulado", () => {
    assert.equal(fin.demo, true);
    assert.equal(fin.periodo.desde, "21:04");
    assert.equal(fin.periodo.hasta, "21:09");
    assert.equal(fin.origen_datos.unidades, "simulado"); // del motor compartido; la salida lo quita
    assert.ok(fin.fuentes.tiempos);
    assert.ok(fin.limites.some((l) => /No despacha ni avisa/.test(l)));
  });

  test("cita el mismo período de Ley STOP que el plan del turno (#30)", () => {
    assert.equal(fin.fuentes.plan?.texto, "semanas 47 a 48/2026");
    assert.equal(fin.fuentes.plan?.fuente, "Carabineros de Chile (Ley STOP), semanas 47 a 48/2026");
    assert.equal(fin.fuentes.plan?.texto_completo, "Plan del turno: Carabineros de Chile (Ley STOP), semanas 47 a 48/2026");
  });

  test("antes del primer evento no hay plan", async () => {
    const antes = await estadoCaso({ hora: "20:00" });
    assert.equal(antes.rutas.length, 0);
    assert.equal(antes.propuestas.length, 0);
  });

  test("es determinista", async () => {
    assert.equal(JSON.stringify(await estadoCaso({ hora: "21:09" })), JSON.stringify(fin));
  });

  test("el resumen para el chat no lleva geometrías", () => {
    const texto = JSON.stringify(resumenCaso(fin));
    assert.ok(!texto.includes('"linea"') && !texto.includes('"isocronas"'));
    assert.ok(texto.length < JSON.stringify(fin).length / 2);
  });
});

describe("resolverEscenario", () => {
  test("por id, parte del nombre o sin tildes", () => {
    assert.equal(resolverEscenario().id, "las-condes-vitacura");
    assert.equal(resolverEscenario("las condes").id, "las-condes-vitacura");
    assert.equal(resolverEscenario("PORTONAZO").id, "las-condes-vitacura");
  });
  test("si no lo conoce, devuelve los escenarios", () => {
    assert.throws(() => resolverEscenario("maipu"), /Escenarios: las-condes-vitacura/);
  });
});
