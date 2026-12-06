// Pruebas de los perfiles de zona: normalización y reconocimiento de comuna. Dueño: ingesta.
// Primero con perfiles mínimos armados aquí (la lógica) y después con los perfiles
// generados de OpenStreetMap (data/perfiles), con textos tipo post.

import { describe, expect, it } from "vitest";
import { PERFILES_EMPAQUETADOS } from "../data/perfiles/index";
import { COMUNAS_ETAPA } from "../src/config";
import { enPoligono } from "../src/perfiles/geo";
import { aliasLugar, aliasVia, claveVia, normalizar } from "../src/perfiles/normalizar";
import { Reconocedor, decidir } from "../src/perfiles/reconocer";
import type { Hito, PerfilZona } from "../src/perfiles/tipos";

const COMUNAS = new Set(["las condes", "vitacura", "providencia", "lo barnechea"]);

function via(nombre: string, coord: number[], tramo: Hito["tramo"] = null): Hito {
  return { clave: claveVia(nombre), nombre, tipo: "via", alias: aliasVia(nombre, COMUNAS), coord, tramo };
}

function lugar(nombre: string, tipo: Hito["tipo"], coord: number[]): Hito {
  return { clave: normalizar(nombre), nombre, tipo, alias: aliasLugar(nombre, tipo), coord, tramo: null };
}

function perfil(codigo: string, nombre: string, hitos: Hito[], cruces: PerfilZona["cruces"], caja: number[]): PerfilZona {
  const [o, s, e, n] = caja;
  return {
    version: 1,
    codigo,
    nombre,
    generado_en: "2026-12-06T00:00:00Z",
    fuentes: ["prueba"],
    bbox: caja,
    poligonos: [[[[o, s], [e, s], [e, n], [o, n], [o, s]]]],
    hitos,
    cruces,
    cuentas: [],
  };
}

// Kennedy cruza las dos comunas; el tramo con número decide.
const LAS_CONDES = perfil(
  "13114",
  "Las Condes",
  [
    via("Avenida Presidente Kennedy", [-70.57, -33.4], { desde: 4000, hasta: 9000, paridad: "impar", muestras: 40 }),
    via("Avenida Padre Hurtado Norte", [-70.55, -33.39]),
    via("Avenida Apoquindo", [-70.57, -33.41], { desde: 3000, hasta: 8000, paridad: null, muestras: 80 }),
    via("Avenida Manquehue Norte", [-70.571, -33.398]),
    lugar("Mall Parque Arauco", "mall", [-70.578, -33.402]),
    lugar("Escuela Militar", "metro", [-70.575, -33.413]),
  ],
  [
    { a: "padre hurtado", b: "presidente kennedy", coord: [-70.552, -33.392] },
    { a: "manquehue", b: "presidente kennedy", coord: [-70.571, -33.398] },
  ],
  [-70.6, -33.45, -70.45, -33.36],
);
const VITACURA = perfil(
  "13132",
  "Vitacura",
  [
    via("Avenida Presidente Kennedy", [-70.59, -33.395], { desde: 4000, hasta: 9000, paridad: "par", muestras: 30 }),
    via("Avenida Vitacura", [-70.59, -33.39]),
    via("Avenida Padre Hurtado Norte", [-70.55, -33.38]),
  ],
  [],
  [-70.62, -33.4, -70.52, -33.35],
);
const PERFILES_PRUEBA = [LAS_CONDES, VITACURA];

describe("normalizar", () => {
  it("quita tildes, puntuación y unifica formas cortas", () => {
    expect(normalizar("Av. Pdte. Kennedy N° 5413")).toBe("av presidente kennedy numero 5413");
    expect(normalizar("Ñuñoa, ESQUINA Irarrázaval")).toBe("nunoa esquina irarrazaval");
  });

  it("la clave de una vía no lleva prefijo ni sufijo de sección", () => {
    expect(claveVia("Avenida Padre Hurtado Norte")).toBe("padre hurtado");
    expect(claveVia("Avenida Presidente Kennedy Lateral")).toBe("presidente kennedy");
    expect(claveVia("Costanera Norte")).toBe("costanera norte");
  });

  it("una vía que se llama como una comuna solo se reconoce con 'av'", () => {
    expect(aliasVia("Avenida Vitacura", COMUNAS)).toEqual(["av vitacura"]);
    expect(aliasVia("Avenida Presidente Kennedy", COMUNAS)).toEqual(
      expect.arrayContaining(["presidente kennedy", "kennedy", "av kennedy"]),
    );
  });

  it("los alias de un mall y de una estación", () => {
    expect(aliasLugar("Mall Parque Arauco", "mall")).toEqual(expect.arrayContaining(["parque arauco", "mall parque arauco"]));
    expect(aliasLugar("Escuela Militar", "metro")).toEqual(expect.arrayContaining(["metro escuela militar", "escuela militar"]));
  });
});

describe("reconocer (perfiles de prueba)", () => {
  const r = new Reconocedor(PERFILES_PRUEBA);

  it("cruce 'X con Y': decide la comuna del cruce", () => {
    const x = r.reconocer("Portonazo en Kennedy con Padre Hurtado, se fueron al poniente");
    expect(x.comuna).toBe("13114");
    expect(x.evidencia.find((e) => e.tipo === "cruce")?.texto).toBe("kennedy con padre hurtado");
    expect(x.coord).toEqual([-70.552, -33.392]);
  });

  it("mall: 'balazos en Parque Arauco'", () => {
    const x = r.reconocer("BALAZOS en Parque Arauco!!");
    expect(x).toMatchObject({ comuna: "13114", comunas_posibles: [] });
  });

  it("una vía sola que cruza comunas deja comunas posibles", () => {
    const x = r.reconocer("encerrona en av. kennedy");
    expect(x.comuna).toBeNull();
    expect(x.comunas_posibles).toEqual(["13114", "13132"]);
  });

  it("el número de la dirección elige el tramo (y la paridad)", () => {
    expect(r.reconocer("robo en Kennedy 5413").comuna).toBe("13114");
    expect(r.reconocer("robo en Kennedy #5412").comuna).toBe("13132");
    expect(r.reconocer("asalto en Apoquindo al 3000").comuna).toBe("13114");
  });

  it("el nombre de la comuna cuenta; 'Av. Vitacura' es una vía", () => {
    expect(r.reconocer("turbazo en Vitacura").comuna).toBe("13132");
    const via = r.reconocer("choque en Av. Vitacura");
    expect(via.comuna).toBe("13132");
    expect(via.evidencia[0].tipo).toBe("via");
  });

  it("un texto sin hitos no reconoce nada", () => {
    expect(r.reconocer("hubo un asalto")).toMatchObject({ comuna: null, comunas_posibles: [] });
  });

  it("la coordenada de la fuente manda", () => {
    expect(r.reconocer("asalto en kennedy", { lat: -33.37, lon: -70.61 }).comuna).toBe("13132");
  });

  it("la comuna que trae la fuente afina", () => {
    expect(r.reconocer("encerrona en Kennedy", { comuna_fuente: "LAS CONDES" }).comuna).toBe("13114");
  });
});

describe("decidir", () => {
  it("afina el nivel alto con los de abajo", () => {
    const x = decidir([
      { tipo: "cruce", texto: "a con b", comunas: ["1", "2"], coord: null, nivel: 3 },
      { tipo: "lugar", texto: "mall", comunas: ["2"], coord: [1, 2], nivel: 2 },
    ]);
    expect(x).toMatchObject({ comuna: "2", coord: [1, 2] });
  });

  it("dos comunas nombradas quedan como posibles", () => {
    const x = decidir([
      { tipo: "comuna", texto: "las condes", comunas: ["13114"], coord: null, nivel: 3 },
      { tipo: "comuna", texto: "vitacura", comunas: ["13132"], coord: null, nivel: 3 },
    ]);
    expect(x).toMatchObject({ comuna: null, comunas_posibles: ["13114", "13132"] });
  });
});

describe("perfiles generados (data/perfiles)", () => {
  const r = new Reconocedor(PERFILES_EMPAQUETADOS);

  it("hay un perfil por comuna de la etapa, con hitos, cruces y cuentas", () => {
    for (const codigo of COMUNAS_ETAPA) {
      const p = PERFILES_EMPAQUETADOS.find((x) => x.codigo === codigo);
      expect(p, codigo).toBeDefined();
      expect(p?.hitos.length).toBeGreaterThan(0);
      expect(p?.cuentas.some((c) => c.estado === "verificada")).toBe(true);
    }
  });

  it("los hitos y cruces caen dentro de su comuna (salvo redondeo en el borde)", () => {
    for (const p of PERFILES_EMPAQUETADOS) {
      const puntos = [...p.hitos.map((h) => h.coord), ...p.cruces.map((c) => c.coord)];
      const fuera = puntos.filter((c) => !p.poligonos.some((pol) => enPoligono(c, pol)));
      // El punto se redondea a 5 decimales (~1 m) después de ubicarlo: uno en el borde puede salir.
      expect(fuera.length, p.codigo).toBeLessThanOrEqual(Math.ceil(puntos.length * 0.01));
    }
  });

  it("'portonazo en Kennedy con Padre Hurtado' cae en Las Condes o en el límite con Vitacura", () => {
    const x = r.reconocer("portonazo en Kennedy con Padre Hurtado");
    const comunas = x.comuna ? [x.comuna] : x.comunas_posibles;
    expect(comunas).toContain("13114");
    expect(comunas.every((c) => c === "13114" || c === "13132")).toBe(true);
    expect(x.evidencia.some((e) => e.tipo === "cruce")).toBe(true);
  });

  it("'balazos en Parque Arauco' cae en Las Condes", () => {
    expect(r.reconocer("balazos en Parque Arauco").comuna).toBe("13114");
  });

  it("'encerrona en Av. Apoquindo con Manquehue' cae en Las Condes", () => {
    expect(r.reconocer("encerrona en Av. Apoquindo con Manquehue").comuna).toBe("13114");
  });

  it("'asalto en metro Manuel Montt' cae en Providencia", () => {
    expect(r.reconocer("asalto en metro Manuel Montt").comuna).toBe("13123");
  });

  it("'auto robado visto en La Dehesa' cae en Lo Barnechea", () => {
    expect(r.reconocer("auto robado visto en La Dehesa").comuna).toBe("13115");
  });
});
