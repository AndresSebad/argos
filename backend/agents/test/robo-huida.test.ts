import { describe, expect, it } from "vitest";
import { tipoPorPalabras, corregirRoboEnHuida } from "../src/orquestador/clasificar";
import type { ClasificacionIncidente, Senal } from "../src/contrato";

const base: ClasificacionIncidente = {
  tipo: "robo_sin_urgencia", tipo_p: 0.7, gravedad: 2, gravedad_p: 0.6, prioridad: "baja", arma_p: 0.1,
} as ClasificacionIncidente;

function senal(datos: Partial<NonNullable<Senal["datos"]>> | null): Senal {
  return { extracto: "", datos: datos && { tipo: null, arma: null, vehiculo: null, ocupantes: null, huida: null, lugar: null, incertidumbre: [], ...datos } } as unknown as Senal;
}

describe("robo de auto en huida", () => {
  it("las palabras reconocen «me acaban de robar … mi auto»", () => {
    expect(tipoPorPalabras("Me acaban de robar en el Apumanque mi auto, es un Suzuki Swift blanco, van dirección al Parque Arauco")).toBe("robo_vehiculo");
  });
  it("un robo sin vehículo sigue sin urgencia", () => {
    expect(tipoPorPalabras("me robaron la bicicleta ayer en la noche")).not.toBe("robo_vehiculo");
  });
  it("con vehículo y huida, la clasificación pasa a robo de vehículo", () => {
    const c = corregirRoboEnHuida(base, [senal({ vehiculo: { marca_modelo: "Suzuki Swift", color: "blanco", patente: null, descripcion: null }, huida: { direccion: "norte" } as never })]);
    expect(c.tipo).toBe("robo_vehiculo");
    expect(c.gravedad).toBeGreaterThanOrEqual(3);
  });
  it("«van dirección al Parque Arauco» cuenta como huida aunque no haya rumbo", () => {
    const s = { ...senal({ vehiculo: { marca_modelo: "Suzuki Swift", color: "blanco", patente: null, descripcion: null } }), extracto: "robo de auto, van dirección al Parque Arauco" } as Senal;
    expect(corregirRoboEnHuida(base, [s]).tipo).toBe("robo_vehiculo");
  });
  it("sin huida no cambia", () => {
    expect(corregirRoboEnHuida(base, [senal({ vehiculo: { marca_modelo: null, color: null, patente: null, descripcion: "auto" } })]).tipo).toBe("robo_sin_urgencia");
  });
  it("una llamada «me acaban de robar el auto» sin huida pasa a robo de vehículo", () => {
    const s = { ...senal(null), puerta: "llamada", extracto: "robo de vehículo. en Universidad de los Andes. Suzuki Swift blanco. Hola Me acaban de robar el auto que era un Suzuki Swift blanco" } as Senal;
    expect(corregirRoboEnHuida(base, [s]).tipo).toBe("robo_vehiculo");
  });
  it("«no me robaron el auto» no cambia la clasificación", () => {
    const s = { ...senal(null), puerta: "llamada", extracto: "no me robaron el auto, solo rompieron el vidrio" } as Senal;
    expect(corregirRoboEnHuida(base, [s]).tipo).toBe("robo_sin_urgencia");
  });
  it("un robo de auto antiguo que llega por monitoreo no cambia", () => {
    const s = { ...senal(null), puerta: "monitoreo", extracto: "la semana pasada le robaron el auto a un vecino" } as Senal;
    expect(corregirRoboEnHuida(base, [s]).tipo).toBe("robo_sin_urgencia");
  });
});
