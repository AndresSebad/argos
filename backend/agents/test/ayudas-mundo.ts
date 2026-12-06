// Ayudas compartidas por las pruebas del mundo vivo (re-objetivo #43 y tabla de autonomía).
// Sin red: red, rutas y matriz empaquetadas.

import type { Decision, Incidente, PlanTactico, Propuesta, PuntoIntercepcion, RutaProbable } from "../src/contrato";
import { armarMoviles, FLOTA } from "../src/mundo/flota";
import type { Movil } from "../src/mundo/rondas";
import { aRutaProbable, grafoEmpaquetado, NODOS_TRONCAL, rutasProbables, type ClienteRutas } from "../src/tactico";

export const grafo = grafoEmpaquetado();
export const INC = "inc_mundo";
export const INICIO = "2026-12-06T21:04:00-03:00";
export const T = Date.parse(INICIO);
export const MIN = 60_000;
export const HORA = 60 * MIN;
export const KM = NODOS_TRONCAL.find((n) => n.id === "kennedy-manquehue")!.coord;

/** Un móvil de la flota, en ronda. */
export const movil = (id: string): Movil => {
  const s = FLOTA.find((x) => x.unidad_id === id)!;
  return armarMoviles(grafo, s.central).find((m) => m.unidad_id === id)!;
};

export const coord = (p: { lon: number; lat: number }) => [p.lon, p.lat];

/** Cliente de rutas sin matriz: las ETAs salen de la estimación por distancia. */
export const clienteSinMatriz = {
  matriz: async () => {
    throw new Error("Sin matriz en la prueba");
  },
} as unknown as ClienteRutas;

/** Rutas probables del motor desde Kennedy con Manquehue (fixtures). */
export async function rutasDePrueba(): Promise<RutaProbable[]> {
  const r = await rutasProbables({ id: "LLA-prueba", origen: { lat: KM[1], lon: KM[0] }, hora: INICIO, direccion: "poniente", simulada: true });
  return r.rutas.map(aRutaProbable);
}

export function incidente(cambios: Partial<Incidente> = {}): Incidente {
  return {
    id: INC,
    version: 3,
    estado: "abierto",
    tipo: "portonazo",
    gravedad: 4,
    prioridad: "alta",
    arma: false,
    vehiculo: null,
    huida: null,
    comuna_actual: "13114",
    ruta_probable: null,
    senales: ["sen_1"],
    procedencia: {},
    centrales: [{ central: "municipal-13114", motivo: "origen", sumada_en: INICIO, no_confirmado: false, unidades: ["lc-r1"] }],
    origen: "llamada",
    fuentes_independientes: 1,
    confianza: 0.9,
    abierto_en: INICIO,
    actualizado_en: INICIO,
    cerrado_en: null,
    playbook_id: null,
    simulada: true,
    ...cambios,
  } as Incidente;
}

export function propuesta(unidad: string, cambios: Partial<Propuesta> = {}): Propuesta {
  const rol = cambios.rol ?? "interceptar";
  return {
    id: `P-${unidad}`,
    incidente_id: INC,
    central: FLOTA.find((s) => s.unidad_id === unidad)?.central ?? "municipal-13114",
    unidad,
    rol,
    destino: { lat: KM[1], lon: KM[0], nombre: null },
    ruta: [],
    eta: 120,
    margen: 30,
    motivo: "prueba",
    evidencia: ["sen_1"],
    accion: rol === "interceptar" ? "ruta.cortar" : "unidad.despachar",
    autonomia: "aprobacion",
    estado: "confirmada",
    version_plan: 1,
    creada_en: INICIO,
    vence_en: null,
    simulada: true,
    ...cambios,
  };
}

export function decision(p: Propuesta, resultado: Decision["resultado"] = "confirmada", hora = INICIO): Decision {
  return { propuesta_id: p.id, incidente_id: p.incidente_id, central: p.central, operador: "op-1", resultado, cambio: null, hora, version_plan: p.version_plan };
}

/** Punto del motor para una unidad sobre una ruta. */
export function punto(ruta: RutaProbable, unidad: string, lat: number, lon: number): PuntoIntercepcion {
  return { id: `pi_${unidad}_${ruta.id}`, incidente_id: INC, ruta: ruta.id, lat, lon, eta_auto: 300, unidad, eta_unidad: 180, margen: 120, simulada: true };
}

/** Plan con `primera` como ruta más probable. */
export function plan(rutas: RutaProbable[], primera: string, puntos: PuntoIntercepcion[], version = 3): PlanTactico {
  const otras = rutas.length - 1;
  return {
    incidente_id: INC,
    version,
    prediccion: {
      incidente_id: INC,
      rutas: rutas.map((r) => ({ ...r, probabilidad: r.id === primera ? 0.6 : otras ? 0.4 / otras : 0 })),
      area_alcanzable: null,
      calculada_en: INICIO,
      simulada: true,
    },
    zona: null,
    puntos,
    propuestas: [],
    cobertura_minima: [],
    sin_cobertura: [],
    fuente_tiempos: "fixtures",
    calculado_en: INICIO,
    simulada: true,
  };
}
