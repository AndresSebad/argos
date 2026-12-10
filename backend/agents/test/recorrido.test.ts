import assert from "node:assert/strict";
import { test } from "vitest";
import { caminoEntre } from "../src/mundo/rondas";
import { cargarGrafo, clienteRutasGrabadas } from "../src/tactico";

test("sin ruta grabada, la patrulla va por la red de avenidas y no por un trazado inventado", async () => {
  const grafo = await cargarGrafo();
  // De Vitacura a Kennedy con Manquehue, sin ruta grabada entre ellos.
  const desde = [-70.5983, -33.3957];
  const hasta = [-70.57118, -33.39793];
  assert.equal((await clienteRutasGrabadas().ruta(desde, hasta)).ok, false);
  // Un trazado por avenidas tiene muchos más puntos que una línea recta o una escalera.
  assert.ok(caminoEntre(grafo, desde, hasta).geometria.length > 30);
});
