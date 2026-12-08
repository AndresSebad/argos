// Pruebas de la vista del caso (GET /api/incidentes/:id/caso, src/incidente/caso.ts). Usa la
// VistaIncidente real de argos-agents en local (general y Las Condes) tras un portonazo en Kennedy
// con Manquehue (test/fixtures/vivo). 99-dios.json es la verdad del criminal de esa corrida:
// solo sirve para probar que no sale.

import { describe, expect, it } from "vitest";
import type { Unidad, VistaIncidente } from "../src/contrato";
import { aligerarAnillo, textoSeguro, vistaCaso } from "../src/incidente/caso";
import generalJson from "./fixtures/vivo/04-incidente-general.json";
import lasCondesJson from "./fixtures/vivo/05-incidente-lascondes.json";
import diosJson from "./fixtures/vivo/99-dios.json";

const general = generalJson as unknown as VistaIncidente;
const lasCondes = lasCondesJson as unknown as VistaIncidente;
const dios = diosJson as unknown as { crimenes: { huida: Record<string, unknown>; posicion_ahora: { punto: number[] } }[] };
const AHORA = "2026-12-06T08:59:20.000Z";

const cerrado = (anillo: number[][]) => anillo[0][0] === anillo[anillo.length - 1][0] && anillo[0][1] === anillo[anillo.length - 1][1];

describe("vistaCaso", () => {
  it("resume el incidente sin patente", () => {
    const c = vistaCaso(general, null, null, AHORA);
    expect(c.incidente_id).toBe("inc_aae3gne1ehs4");
    expect(c.version).toBe(11);
    expect(c.audiencia).toBe("general");
    expect(c.t).toBe(general.t);
    expect(c.generado_en).toBe(AHORA);
    expect(c.simulado).toBe(true);
    expect(c.fuente).toMatch(/simulado/);
    expect(c.limites).toMatch(/no la ruta real/);
    expect(c.fuente_tiempos).toBe("© Mapbox, © OpenStreetMap");
    expect(c.incidente).toMatchObject({
      estado: "abierto",
      tipo: "robo_vehiculo",
      prioridad: "critica",
      gravedad: 4,
      arma: true,
      vehiculo: { color: "gris", marca_modelo: null, descripcion: "auto" },
      huida: { direccion: "poniente", punto: null },
      comuna_actual: "13114",
      origen: "llamada",
      fuentes_independientes: 1,
    });
    expect(c.incidente.vehiculo).not.toHaveProperty("patente");
    expect(c.incidente.centrales.map((x) => x.central)).toEqual(["municipal-13114", "carabineros", "municipal-13132"]);
    expect(c.incidente.centrales[1].no_confirmado).toBe(true);
  });

  it("da lo visto: señales, recorrido y último avistamiento", () => {
    const c = vistaCaso(general, null, null, AHORA);
    expect(c.senales).toHaveLength(1);
    expect(c.senales[0]).toMatchObject({ id: "sen_c0dvv2kvp0dc", puerta: "llamada", fuente: "llamada", lat: -33.398, lon: -70.571 });
    expect(c.senales[0].texto.length).toBeLessThanOrEqual(140);
    expect(c.recorrido).toEqual([[-70.571, -33.398]]);
    expect(c.ultimo_avistamiento).toEqual({ lat: -33.398, lon: -70.571, hora: "2026-12-06T08:57:34.000Z", senal_id: "sen_c0dvv2kvp0dc" });
  });

  it("ordena las 3 rutas por probabilidad, con 5 decimales", () => {
    const c = vistaCaso(general, null, null, AHORA);
    expect(c.rutas.map((r) => r.id)).toEqual(["R1", "R2", "R3"]);
    const p = c.rutas.map((r) => r.probabilidad);
    expect([...p].sort((a, b) => b - a)).toEqual(p);
    expect(c.rutas.map((r) => r.polilinea.length)).toEqual([42, 119, 69]);
    for (const r of c.rutas) {
      for (const [lon, lat] of r.polilinea) {
        expect(Math.round(lon * 1e5) / 1e5).toBe(lon);
        expect(Math.round(lat * 1e5) / 1e5).toBe(lat);
      }
    }
  });

  it("da la zona con 3 isócronas cerradas y aligeradas", () => {
    const c = vistaCaso(general, null, null, AHORA);
    expect(c.zona?.velocidad_kmh).toBe(45);
    expect(c.zona?.isocronas.map((i) => i.minutos)).toEqual([2, 5, 10]);
    const originales = general.zona!.isocronas.map((i) => i.poligono[0].length);
    c.zona!.isocronas.forEach((iso, k) => {
      expect(cerrado(iso.anillo)).toBe(true);
      expect(iso.anillo.length).toBeLessThanOrEqual(Math.ceil(originales[k] / 2) + 1);
      expect(iso.anillo.length).toBeGreaterThanOrEqual(4);
    });
  });

  it("da los 6 puntos de intercepción y los tramos sin cobertura", () => {
    const c = vistaCaso(general, null, null, AHORA);
    expect(c.puntos).toHaveLength(6);
    expect(c.puntos[0]).toEqual({
      id: "pi_0btu5la",
      ruta: "R1",
      lat: -33.39947,
      lon: -70.5754,
      eta_auto_s: 207,
      unidad: "cb-r2",
      eta_unidad_s: 159,
      margen_s: 48,
    });
    expect(c.sin_cobertura.map((s) => s.ruta)).toEqual(["R1", "R2", "R3"]);
    expect(c.sin_cobertura.every((s) => s.central === "municipal-13132" && s.tramo.length > 1)).toBe(true);
  });

  it("la vista general ve todas las propuestas y no confirma ninguna", () => {
    const c = vistaCaso(general, null, null, AHORA);
    expect(c.propuestas.map((p) => p.id)).toEqual(["pro_c1phabnp2wpj", "pro_w1ldsjf0alhv", "pro_0btu5la", "pro_0iso0qv"]);
    expect(c.propuestas.every((p) => !p.puede_confirmar)).toBe(true);
    expect(c.propuestas[2]).toMatchObject({ central: "carabineros", unidad: "cb-r2", rol: "interceptar", eta_s: 159, margen_s: 48, estado: "pendiente" });
    expect(c.propuestas[2]).not.toHaveProperty("ruta");
  });

  it("cada señal unida dice por qué, con el texto de IA limpio y marcado (T30)", () => {
    const [primera] = general.senales;
    const segunda = { ...primera, id: "sen_unida" };
    const v: VistaIncidente = {
      ...general,
      senales: [primera, segunda],
      incidente: { ...general.incidente!, senales: [...general.incidente!.senales, segunda.id] },
      razones_union: {
        [segunda.id]: {
          veredicto: "unir",
          decidio: "jev",
          texto: "A 300 m de la ruta R1 en 4 min",
          justificacion: { texto: "Mismo auto, patente BBCL 12, por la ruta probable", origen: "cache", simulada: true },
        } as unknown as VistaIncidente["razones_union"][string],
      },
    };
    const c = vistaCaso(v, null, null, AHORA);
    expect(c.senales.find((s) => s.id === primera.id)?.union).toBeUndefined();
    const u = c.senales.find((s) => s.id === segunda.id)?.union;
    expect(u).toMatchObject({ texto: "A 300 m de la ruta R1 en 4 min", decidio: "jev", justificacion: { origen: "cache", simulada: true } });
    expect(u?.justificacion?.texto).not.toContain("BBCL");
  });

  it("marca el aviso del playbook con su acción; el despacho no la repite", () => {
    const c = vistaCaso(general, null, null, AHORA);
    const accion = new Map(general.propuestas.map((p) => [p.id, p.accion]));
    for (const p of [...c.propuestas, ...(c.propuestas_vencidas ?? [])]) {
      expect(p.accion).toBe(accion.get(p.id) === "unidad.despachar" ? undefined : accion.get(p.id));
    }
    expect([...c.propuestas, ...(c.propuestas_vencidas ?? [])].some((p) => p.accion === "aviso.enviar")).toBe(true);
  });

  it("Las Condes puede confirmar solo su propuesta pendiente", () => {
    const c = vistaCaso(lasCondes, null, null, AHORA);
    expect(c.audiencia).toBe("municipal-13114");
    expect(c.propuestas).toHaveLength(1);
    expect(c.propuestas[0]).toMatchObject({ id: "pro_c1phabnp2wpj", central: "municipal-13114", unidad: "lc-r1", rol: "seguir", puede_confirmar: true });
    expect(c.propuestas[0].destino).toEqual({ lat: -33.398, lon: -70.571, nombre: "Av. Kennedy con Manquehue" });
    // Una propuesta ya decidida no se confirma aunque venga en puede_confirmar.
    const decidida = { ...lasCondes, propuestas: lasCondes.propuestas.map((p) => ({ ...p, estado: "confirmada" as const })) };
    expect(vistaCaso(decidida, null, null, AHORA).propuestas[0].puede_confirmar).toBe(false);
  });

  it("las vencidas van aparte y sin botones (#25)", () => {
    const conVencida = {
      ...lasCondes,
      propuestas: lasCondes.propuestas.map((p) => ({ ...p, estado: "vencida" as const })),
    };
    const c = vistaCaso(conVencida, null, null, AHORA);
    expect(c.propuestas).toHaveLength(0);
    expect(c.propuestas_vencidas.map((p) => p.id)).toEqual(["pro_c1phabnp2wpj"]);
    expect(c.propuestas_vencidas[0].puede_confirmar).toBe(false);
  });

  it("decisiones: el rechazo es explícito y la cuenta del operador solo la ve su central (#25)", () => {
    const d = {
      propuesta_id: "pro_c1phabnp2wpj",
      incidente_id: "inc_aae3gne1ehs4",
      central: "municipal-13114",
      operador: "operadora@muni.cl",
      resultado: "cambiada" as const,
      rechazada: true,
      cambio: "Rechazada por el operador: unidad ocupada",
      hora: "2026-12-06T08:58:00.000Z",
      version_plan: 3,
    };
    const conRechazo = (v: VistaIncidente): VistaIncidente => ({
      ...v,
      decisiones: [d],
      propuestas: v.propuestas.map((p) => (p.id === d.propuesta_id ? { ...p, estado: "cambiada" as const } : p)),
    });
    const propia = vistaCaso(conRechazo(lasCondes), null, null, AHORA);
    expect(propia.decisiones[0]).toMatchObject({ central: "municipal-13114", resultado: "rechazada", operador: "operadora@muni.cl" });
    expect(propia.propuestas[0].estado).toBe("rechazada");
    const otra = vistaCaso(conRechazo(general), null, null, AHORA);
    expect(otra.decisiones[0].operador).toBeNull();
    expect(JSON.stringify(otra)).not.toContain("operadora@muni.cl");
  });

  it("lleva los avisos armados como simulados, no enviados (#25)", () => {
    const aviso = {
      id: "avi_pro_c1phabnp2wpj_carabineros",
      incidente_id: "inc_aae3gne1ehs4",
      propuesta_id: "pro_c1phabnp2wpj",
      origen: "municipal-13114",
      destino: "carabineros",
      texto: "Seguridad municipal de Las Condes confirmó: lc-r1 va a seguir a distancia en Av. Kennedy con Manquehue.",
      armado_en: "2026-12-06T08:58:00.000Z",
      entrega: "simulado_no_enviado" as const,
      simulado: true as const,
    };
    const c = vistaCaso({ ...general, avisos_armados: [aviso] }, null, null, AHORA);
    const { incidente_id: _i, ...sinIncidente } = aviso;
    expect(c.avisos).toEqual([sinIncidente]);
    expect(vistaCaso(general, null, null, AHORA).avisos).toEqual([]);
  });

  it("usa las unidades vivas si las hay y marca las del plan", () => {
    const sinVivas = vistaCaso(general, null, null, AHORA);
    expect(sinVivas.unidades_vivas).toBe(false);
    expect(sinVivas.unidades).toHaveLength(6);
    const enPlan = sinVivas.unidades.filter((u) => u.en_plan).map((u) => u.id);
    expect(enPlan.sort()).toEqual(["cb-r1", "cb-r2", "lc-r1"]);

    const viva: Unidad = { ...general.unidades[0], lat: -33.4, lon: -70.58, estado: "en_ruta", actualizada_en: AHORA };
    const conVivas = vistaCaso(general, [viva], null, AHORA);
    expect(conVivas.unidades_vivas).toBe(true);
    expect(conVivas.unidades).toEqual([
      { id: "lc-r1", central: "municipal-13114", fuerza: "seguridad_municipal", comuna: "13114", lat: -33.4, lon: -70.58, estado: "en_ruta", en_plan: true, actualizada_en: AHORA, simulada: true },
    ]);
    // Una lista vacía (ninguna central respondió con unidades) cae a las del expediente.
    expect(vistaCaso(general, [], null, AHORA).unidades_vivas).toBe(false);
  });

  it("lleva el final de la persecución", () => {
    expect(vistaCaso(general, null, "atrapado", AHORA).resultado).toBe("atrapado");
    expect(vistaCaso(general, null, null, AHORA).resultado).toBeNull();
  });

  it("pesa menos de 25 KB", () => {
    for (const v of [general, lasCondes]) {
      const largo = JSON.stringify(vistaCaso(v, null, null, AHORA)).length;
      expect(largo).toBeLessThan(25_000);
      expect(largo).toBeLessThan(JSON.stringify(v).length / 3);
    }
  });

  it("no publica patentes, datos personales ni la verdad del criminal", () => {
    for (const v of [general, lasCondes]) {
      const texto = JSON.stringify(vistaCaso(v, null, null, AHORA));
      expect(texto).not.toContain("patente");
      for (const clave of ["posicion_ahora", "semilla", "cambio_en_m", "ruta_inicial", "ruta_final", "linea", "hallazgos", "mensajes", "plan"]) {
        expect(texto).not.toContain(`"${clave}"`);
      }
      for (const c of dios.crimenes) {
        expect(texto).not.toContain(JSON.stringify(c.huida.linea));
        expect(texto).not.toContain(String(c.huida.semilla));
        expect(texto).not.toContain(JSON.stringify(c.posicion_ahora.punto));
      }
    }
  });

  it("oculta patentes y datos personales en los textos que salen", () => {
    const senal = { ...general.senales[0], extracto: "Auto gris patente BBCL-23 huye. Llamó don Juan Pérez al +56 9 1234 5678. " + "x".repeat(200) };
    const v = { ...general, senales: [senal] };
    const [s] = vistaCaso(v, null, null, AHORA).senales;
    expect(s.texto).not.toMatch(/BBCL|Juan|1234 5678|patente/);
    expect(s.texto).toContain("Auto gris [placa omitida] huye.");
    expect(s.texto.length).toBeLessThanOrEqual(140);
    expect(textoSeguro("Placa AB·CD·12 y ZZ 1234")).toBe("[placa omitida] y [placa omitida]");
    expect(textoSeguro("PPU: KLRT55, otra AB CD 12")).toBe("[placa omitida], otra [placa omitida]");
    expect(textoSeguro("Patente bbcl-23, huye")).toBe("[placa omitida], huye");
    // Sin placa, el texto no cambia.
    expect(textoSeguro("¿Cuál es la patente del auto del 2020? Va por Av. Kennedy 9001")).toBe("¿Cuál es la patente del auto del 2020? Va por Av. Kennedy 9001");
  });

  it("lanza si el expediente aún no tiene incidente", () => {
    expect(() => vistaCaso({ ...general, incidente: null }, null, null, AHORA)).toThrow(/no tiene incidente/);
  });
});

describe("aligerarAnillo", () => {
  it("toma 1 de cada 2 vértices y cierra el anillo", () => {
    const anillo = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [0, 1], [0, 0]];
    expect(aligerarAnillo(anillo)).toEqual([[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]);
  });

  it("no deja menos de 3 vértices y cierra un anillo abierto", () => {
    expect(aligerarAnillo([[0, 0], [1, 0], [1, 1]])).toEqual([[0, 0], [1, 0], [1, 1], [0, 0]]);
    expect(aligerarAnillo([])).toEqual([]);
  });
});
