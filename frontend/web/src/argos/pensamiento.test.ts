// Bitácora «Lo que piensa Argos»: rótulos, color y siglas de cada línea.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { colorLinea, lineasBitacora, motivoCaso, rotuloActor, textoCaso, textoLinea } from "./pensamiento.ts";
import type { LineaPensamiento } from "./tipos.ts";

const linea = (l: Partial<LineaPensamiento>): LineaPensamiento => ({
  id: "evt_1",
  hora: "2026-12-06T13:20:42.242Z",
  actor: "argos",
  central: null,
  texto: "Abre el caso.",
  fuente: "Orquestador de Argos",
  ...l,
});

describe("pensamiento", () => {
  it("nombra a cada actor en palabras, no en siglas", () => {
    assert.equal(rotuloActor(linea({ actor: "senal", fuente: "Llamada a la central" })), "Llamada");
    assert.equal(rotuloActor(linea({ actor: "especialista", rol: "intercepcion" })), "Intercepción");
    assert.equal(rotuloActor(linea({ actor: "central", central: "carabineros" })), "Carabineros");
    assert.equal(rotuloActor(linea({ actor: "operador", central: "municipal-13114" })), "Operador · Las Condes");
    assert.equal(rotuloActor(linea({ actor: "sistema", central: "carabineros" })), "Sistema");
    assert.equal(rotuloActor(linea({ actor: "union" })), "Unión");
  });

  it("el color es el de la central; los agentes van en neutro", () => {
    assert.equal(colorLinea(linea({ central: "carabineros" })), "#32a467");
    assert.equal(colorLinea(linea({ central: null })), "#738091");
  });

  it("muestra la sigla de la patrulla, como el mapa", () => {
    assert.equal(textoLinea("cb-r2 corta R3 con 59 s de ventaja; lc-r2 corta R2."), "CAR 2 corta R3 con 59 s de ventaja; LCO 2 corta R2.");
  });

  it("sin ids internos ni marcas técnicas en la pantalla del caso", () => {
    assert.equal(textoCaso("Unida por la regla: actualización de la misma fuente (señal sen_l3rn3qr7zr1i)."), "Unida por la regla: actualización de la misma fuente.");
    assert.equal(textoCaso("[sin respaldo] Propuestas: aviso a Carabineros, prioridad critica, pro_kywudsfzaevh."), "Propuestas: aviso a Carabineros, prioridad crítica.");
  });

  it("el motivo no repite lo que la tarjeta ya dice", () => {
    assert.equal(
      motivoCaso("Patrulla más cercana: vi-r1 llega en ~2 min al lugar del crimen (ETA: © Mapbox, © OpenStreetMap). Simulado. Se ejecuta en 15 s, salvo que el operador frene o cambie."),
      "Patrulla más cercana: VIT 1 llega en ~2 min al lugar del crimen.",
    );
    assert.equal(
      motivoCaso("cb-r2 llega a Av. Kennedy con Américo Vespucio en 18 s; el auto, en 4 min 43 s (margen 4 min 25 s). Corta la ruta hacia Acceso Kennedy (32 %). Carabineros intercepta, sin límite comunal."),
      "Corta la ruta hacia Acceso Kennedy (32 %). Carabineros intercepta, sin límite comunal.",
    );
  });

  it("la bitácora sin repetidas ni ruido", () => {
    const l = lineasBitacora(
      [
        linea({ id: "a", actor: "plan", texto: "Ninguna unidad llega antes que el auto. 2 salidas sin unidad." }),
        linea({ id: "b", actor: "union", texto: "Unida por la regla: actualización de la misma fuente." }),
        linea({ id: "c", actor: "argos", fuente: "Mensaje del playbook", texto: "Incidente en curso en Vitacura." }),
        linea({ id: "d", actor: "argos", fuente: "Mensaje del playbook", texto: "Vista general (Santiago): incidente en curso." }),
        linea({ id: "e", actor: "central", central: "municipal-13132", texto: "Se suma: Tiene una propuesta sobre sus unidades." }),
        linea({ id: "f", actor: "rutas", texto: "Cambia la ruta más probable: ahora R3 (77 %), antes R1. R3 77 %, R1 23 %, R2 0 %." }),
        linea({ id: "g", actor: "central", central: "municipal-13132", texto: "Se suma: Tiene una propuesta sobre sus unidades." }),
      ],
      true,
    );
    assert.deepEqual(
      l.map((x) => x.id),
      ["c", "e", "f"],
    );
    assert.equal(l[2].texto, "Cambia la ruta más probable: ahora R3 (77 %), antes R1.");
    // Sin unidad despachada, la línea del plan sí va.
    assert.equal(lineasBitacora([linea({ actor: "plan", texto: "Ninguna unidad llega antes que el auto." })]).length, 1);
  });
});
