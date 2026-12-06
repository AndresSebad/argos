// Pruebas de la lógica pura de la CentralAgent: unidades, bandeja y decisiones.
// Dueño: central.

import { describe, expect, it } from "vitest";
import type { AlertaVigia, Aviso, Propuesta, Unidad } from "../src/contrato";
import {
  aceptaAlerta,
  actualizarUnidades,
  agregarAlerta,
  agregarAviso,
  agregarPropuesta,
  aplicarDecision,
  buscarPendiente,
  describirCentral,
  horaDecision,
  LIMITE_HISTORIAL,
  liberarUnidad,
  pendientes,
  prepararDecision,
  puedeDecidir,
  sumarIncidente,
} from "../src/copiloto/central";

const LC = "municipal-13114";
const AHORA = "2026-12-06T21:06:00-03:00";

function unidad(cambios: Partial<Unidad> = {}): Unidad {
  return {
    id: "lc-01",
    fuerza: "seguridad_municipal",
    central: LC,
    comuna: "13114",
    lat: -33.41,
    lon: -70.58,
    estado: "disponible",
    actualizada_en: "2026-12-06T21:04:00-03:00",
    simulada: true,
    ...cambios,
  };
}

function propuesta(cambios: Partial<Propuesta> = {}): Propuesta {
  return {
    id: "pro_1",
    incidente_id: "inc_1",
    central: LC,
    unidad: "lc-01",
    rol: "seguir",
    destino: { lat: -33.4, lon: -70.6, nombre: "Kennedy con Manquehue" },
    ruta: [],
    eta: 120,
    margen: 30,
    motivo: "Mejor margen",
    evidencia: ["sen_1"],
    accion: "unidad.despachar",
    autonomia: "aprobacion",
    estado: "pendiente",
    version_plan: 3,
    creada_en: "2026-12-06T21:05:00-03:00",
    vence_en: null,
    simulada: true,
    ...cambios,
  };
}

describe("describirCentral", () => {
  it("municipal, carabineros, pdi y general", () => {
    expect(describirCentral(LC)).toMatchObject({ tipo: "municipal", comuna: "13114", nombre: "Seguridad municipal de Las Condes" });
    expect(describirCentral("municipal-13101")?.comuna).toBe("13101"); // sirve para todas las comunas
    expect(describirCentral("carabineros")).toMatchObject({ tipo: "carabineros", comuna: null });
    expect(describirCentral("pdi")?.tipo).toBe("pdi");
    expect(describirCentral("general")).toMatchObject({ tipo: "general", fuerza: null });
    expect(describirCentral("municipal-99999")).toBeNull();
    expect(describirCentral("otra")).toBeNull();
  });

  it("la vista general no decide", () => {
    expect(puedeDecidir("general")).toBe(false);
    expect(puedeDecidir(LC)).toBe(true);
  });
});

describe("unidades", () => {
  it("agrega, reemplaza y no acepta un GPS más viejo", () => {
    const r1 = actualizarUnidades(LC, [], unidad());
    expect(r1).toMatchObject({ ok: true, cambio: true });
    if (!r1.ok) return;
    const r2 = actualizarUnidades(LC, r1.unidades, unidad({ lat: -33.42, actualizada_en: "2026-12-06T21:05:00-03:00" }));
    expect(r2.ok && r2.unidades[0].lat).toBe(-33.42);
    if (!r2.ok) return;
    const r3 = actualizarUnidades(LC, r2.unidades, unidad({ lat: -33.0, actualizada_en: "2026-12-06T21:03:00-03:00" }));
    expect(r3).toMatchObject({ ok: true, cambio: false });
    expect(r3.ok && r3.unidades[0].lat).toBe(-33.42);
  });

  it("rechaza unidades de otra central y datos no válidos", () => {
    expect(actualizarUnidades(LC, [], unidad({ central: "carabineros" }))).toMatchObject({ ok: false });
    expect(actualizarUnidades(LC, [], { id: "x" })).toMatchObject({ ok: false });
    expect(actualizarUnidades(LC, [], unidad({ lat: 200 }))).toMatchObject({ ok: false });
  });

  it("libera una unidad del replay que quedó en ruta (reiniciar el mundo no se corta)", () => {
    const enRuta = unidad({ id: "pr-m01", estado: "en_ruta" });
    const otra = unidad({ id: "pr-m02", estado: "ocupada" });
    const r = liberarUnidad([enRuta, otra], "pr-m01", AHORA);
    expect(r?.unidad).toMatchObject({ id: "pr-m01", estado: "disponible", actualizada_en: AHORA, lat: enRuta.lat, lon: enRuta.lon });
    expect(r?.unidad).not.toHaveProperty("mision");
    expect(r?.unidades.map((u) => [u.id, u.estado])).toEqual([
      ["pr-m01", "disponible"],
      ["pr-m02", "ocupada"],
    ]);
    expect(liberarUnidad([enRuta], "lc-b03", AHORA)).toBeNull();
  });
});

describe("bandeja", () => {
  it("solo acepta propuestas de esta central, y nunca en la vista general", () => {
    expect(agregarPropuesta(LC, [], propuesta())).toMatchObject({ aceptada: true });
    expect(agregarPropuesta(LC, [], propuesta({ central: "carabineros" }))).toMatchObject({ aceptada: false });
    expect(agregarPropuesta("general", [], propuesta({ central: "general" }))).toMatchObject({ aceptada: false });
  });

  it("es idempotente por id y acepta cambios de estado", () => {
    const r1 = agregarPropuesta(LC, [], propuesta());
    if (!r1.aceptada) throw new Error("no aceptada");
    const r2 = agregarPropuesta(LC, r1.bandeja, propuesta());
    expect(r2.aceptada && r2.bandeja).toHaveLength(1);
    const r3 = agregarPropuesta(LC, r1.bandeja, propuesta({ estado: "vencida" }));
    expect(r3.aceptada && r3.bandeja[0].estado).toBe("vencida");
    // Una propuesta decidida no vuelve a pendiente
    const r4 = agregarPropuesta(LC, [propuesta({ estado: "confirmada" })], propuesta());
    expect(r4.aceptada && r4.bandeja[0].estado).toBe("confirmada");
  });

  it("busca la pendiente por rol e incidente", () => {
    const bandeja = [
      propuesta({ id: "a", rol: "seguir" }),
      propuesta({ id: "b", rol: "cubrir" }),
      propuesta({ id: "c", rol: "seguir", incidente_id: "inc_2" }),
      propuesta({ id: "d", rol: "seguir", estado: "confirmada" }),
    ];
    expect(pendientes(bandeja).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(buscarPendiente(bandeja, "seguir", null)?.id).toBe("c");
    expect(buscarPendiente(bandeja, "seguir", "inc_1")?.id).toBe("a");
    expect(buscarPendiente(bandeja, "interceptar", null)).toBeNull();
  });
});

describe("decisiones", () => {
  const estado = { bandeja: [propuesta()], unidades: [unidad()], decisiones: [] };

  it("arma la decisión con quién, cuándo y la versión del plan", () => {
    const r = prepararDecision(LC, estado, "pro_1", { resultado: "confirmada", operador: "op-lc-1" }, AHORA);
    expect(r).toEqual({
      ok: true,
      propuesta: estado.bandeja[0],
      decision: {
        propuesta_id: "pro_1",
        incidente_id: "inc_1",
        central: LC,
        operador: "op-lc-1",
        resultado: "confirmada",
        cambio: null,
        hora: AHORA,
        version_plan: 3,
        decidido_por: "operador",
      },
    });
  });

  it("usa la hora simulada si viene", () => {
    const r = prepararDecision(LC, estado, "pro_1", { resultado: "confirmada", operador: "op", t: "2026-12-06T21:05:30-03:00" }, AHORA);
    expect(r.ok && r.decision.hora).toBe("2026-12-06T21:05:30-03:00");
  });

  it("cambiar exige decir qué cambió", () => {
    expect(prepararDecision(LC, estado, "pro_1", { resultado: "cambiada", operador: "op" }, AHORA)).toMatchObject({ ok: false });
    const r = prepararDecision(LC, estado, "pro_1", { resultado: "cambiada", operador: "op", cambio: " Va lc-02 " }, AHORA);
    expect(r.ok && r.decision.cambio).toBe("Va lc-02");
  });

  it("rechaza: vista general, propuesta ajena, ya decidida, inexistente y unidad ajena", () => {
    const datos = { resultado: "confirmada", operador: "op" };
    expect(prepararDecision("general", estado, "pro_1", datos, AHORA)).toMatchObject({ ok: false });
    expect(prepararDecision("municipal-13132", estado, "pro_1", datos, AHORA)).toMatchObject({ ok: false });
    expect(prepararDecision(LC, { ...estado, bandeja: [propuesta({ central: "carabineros" })] }, "pro_1", datos, AHORA)).toMatchObject({
      ok: false,
    });
    expect(prepararDecision(LC, { ...estado, bandeja: [propuesta({ estado: "vencida" })] }, "pro_1", datos, AHORA)).toMatchObject({
      ok: false,
    });
    expect(prepararDecision(LC, estado, "pro_x", datos, AHORA)).toMatchObject({ ok: false });
    expect(
      prepararDecision(LC, { ...estado, unidades: [unidad({ central: "carabineros" })] }, "pro_1", datos, AHORA),
    ).toMatchObject({ ok: false, error: expect.stringContaining("carabineros") });
    expect(prepararDecision(LC, estado, "pro_1", { resultado: "otra", operador: "op" }, AHORA)).toMatchObject({ ok: false });
  });

  it("aplicar: marca la propuesta, guarda la decisión y asigna la unidad", () => {
    const r = prepararDecision(LC, estado, "pro_1", { resultado: "confirmada", operador: "op" }, AHORA);
    if (!r.ok) throw new Error(r.error);
    const a = aplicarDecision(estado, r.decision);
    expect(a.bandeja[0].estado).toBe("confirmada");
    expect(a.decisiones).toEqual([r.decision]);
    expect(a.unidades[0].estado).toBe("asignada");
    expect(a.unidad?.id).toBe("lc-01");
  });

  it("rechazar es explícito: se guarda como cambiada con rechazada y el motivo con prefijo", () => {
    expect(prepararDecision(LC, estado, "pro_1", { resultado: "rechazada", operador: "op" }, AHORA)).toMatchObject({
      ok: false,
      error: expect.stringContaining("por qué"),
    });
    const r = prepararDecision(LC, estado, "pro_1", { resultado: "rechazada", operador: "op", cambio: " unidad en otro procedimiento " }, AHORA);
    if (!r.ok) throw new Error(r.error);
    expect(r.decision).toMatchObject({ resultado: "cambiada", rechazada: true, cambio: "Rechazada por el operador: unidad en otro procedimiento" });
    const otra = prepararDecision(LC, estado, "pro_1", { resultado: "rechazada", operador: "op", cambio: "Rechazada por el operador: x y z" }, AHORA);
    expect(otra.ok && otra.decision.cambio).toBe("Rechazada por el operador: x y z");
    const a = aplicarDecision(estado, r.decision);
    expect(a.bandeja[0].estado).toBe("cambiada");
    expect(a.unidad).toBeNull();
    // Confirmar y cambiar no llevan la marca.
    const c = prepararDecision(LC, estado, "pro_1", { resultado: "cambiada", operador: "op", cambio: "Va lc-02" }, AHORA);
    expect(c.ok && c.decision).not.toHaveProperty("rechazada");
  });

  it("hora de la decisión: real, mundo vivo (reloj real) y replay (otro reloj)", () => {
    const real = "2026-12-06T10:12:00.000Z";
    expect(horaDecision(null, real)).toBe(real);
    expect(horaDecision({ simulada: false, creada_en: "2026-12-06T10:10:00.000Z" }, real)).toBe(real);
    expect(horaDecision({ simulada: true, creada_en: "2026-12-06T10:10:34.000Z" }, real)).toBe(real);
    expect(horaDecision({ simulada: true, creada_en: "2026-12-06T00:04:00.000Z" }, real)).toBe("2026-12-06T00:04:00.000Z");
  });

  it("aplicar: una propuesta cambiada no mueve la unidad", () => {
    const r = prepararDecision(LC, estado, "pro_1", { resultado: "cambiada", operador: "op", cambio: "otra" }, AHORA);
    if (!r.ok) throw new Error(r.error);
    const a = aplicarDecision(estado, r.decision);
    expect(a.bandeja[0].estado).toBe("cambiada");
    expect(a.unidades[0].estado).toBe("disponible");
    expect(a.unidad).toBeNull();
  });
});

describe("incidentes, avisos y alertas", () => {
  it("suma un incidente una sola vez", () => {
    expect(sumarIncidente(sumarIncidente([], "inc_1"), "inc_1")).toEqual(["inc_1"]);
  });

  it("avisos sin repetidos y con tope", () => {
    const aviso: Aviso = {
      incidente_id: "inc_1",
      destino: "carabineros",
      texto: "Hay un arma",
      motivo: "arma",
      no_confirmado: true,
      enviado_en: AHORA,
    };
    expect(agregarAviso([aviso], aviso)).toHaveLength(1);
    let avisos: Aviso[] = [];
    for (let i = 0; i < LIMITE_HISTORIAL + 5; i++) avisos = agregarAviso(avisos, { ...aviso, texto: `a${i}` });
    expect(avisos).toHaveLength(LIMITE_HISTORIAL);
    expect(avisos.at(-1)?.texto).toBe(`a${LIMITE_HISTORIAL + 4}`);
  });

  it("alertas: la municipal recibe solo las de su comuna", () => {
    const alerta: AlertaVigia = {
      id: "ale_1",
      comuna: "13114",
      regla: "concentracion",
      sector: null,
      tipo: "robo_vehiculo",
      senales: [],
      texto: "3 portonazos en una hora",
      emitida_en: AHORA,
      simulada: true,
    };
    expect(aceptaAlerta(describirCentral(LC), alerta)).toBe(true);
    expect(aceptaAlerta(describirCentral("municipal-13132"), alerta)).toBe(false);
    expect(aceptaAlerta(describirCentral("carabineros"), alerta)).toBe(true);
    expect(agregarAlerta([alerta], { ...alerta, texto: "otra" })).toEqual([{ ...alerta, texto: "otra" }]);
  });
});

describe("replay y SAMU", () => {
  it("el replay solo toma propuestas simuladas", () => {
    const real = propuesta({ id: "pro_real", simulada: false });
    const simulada = propuesta({ id: "pro_sim", simulada: true });
    expect(buscarPendiente([simulada, real], null, null)?.id).toBe("pro_real");
    expect(buscarPendiente([simulada, real], null, null, true)?.id).toBe("pro_sim");
    expect(buscarPendiente([real], null, null, true)).toBeNull();
  });

  it("el SAMU es una central que solo recibe avisos", () => {
    expect(describirCentral("samu")).toMatchObject({ id: "samu", tipo: "samu", fuerza: null, comuna: null });
  });
});
