// Unidad de contacto: la patrulla que se topa con el auto pasa a seguirlo.
//
// Antes, una unidad que se cruzaba con el auto daba la señal y seguía a su punto. Ahora, en cada
// revisión del mundo, si una unidad lo tiene a la vista (≤ radio_avistamiento_m) y no está
// cortando más adelante, Argos la pasa a seguirlo por su misma calle, unos metros atrás. Es una
// sola a la vez: las demás siguen cortando. Lo valioso no es que lo detenga (eso lo decide la
// captura), sino que no se pierda: mientras lo sigue avisa dónde va y el motor predice mejor.
//
// La decisión es de un algoritmo (rápido y repetible, corre cada pocos segundos); queda como una
// Propuesta normal (rol seguir) que Argos ejecuta solo (D32) y su motivo va a la bitácora.
//
// El trayecto de seguimiento sí usa la huida real: la unidad ve el auto, va detrás de él. Esa
// línea nunca se publica (D30): la Unidad del contrato la oculta (flota.ts, `seguimiento`).
//
// Puro: se prueba en Node.

import { CONFIG } from "../config";
import type { Coordenada, Polilinea, Propuesta, Unidad } from "../contrato";
import { idDeterminista } from "../ids";
import { distanciaM, largoM, proyectar, puntoALo, recortar } from "../tactico";
import type { Trayecto } from "./rondas";

/** Marca de las propuestas de este módulo (va al inicio del motivo). */
export const MARCA_CONTACTO = "Contacto";

/** Una unidad a menos de esto de la línea del auto va «por su misma calle», metros. */
const EN_LINEA_M = 40;
/** Roles que cortan adelante: una unidad así no se saca de su punto. */
const CORTAN = new Set(["interceptar", "cubrir"]);

export interface EntradaContacto {
  incidente_id: string;
  /** La huida real (solo para medir quién va detrás y armar el trayecto; nunca se publica). */
  linea: Polilinea;
  /** Metros que lleva el auto en su línea. */
  auto_m: number;
  /** Unidades que lo tienen a la vista en esta revisión (revisarCriminal.cerca). */
  cerca: readonly string[];
  unidades: readonly Unidad[];
  propuestas: readonly Propuesta[];
  /** La unidad de contacto actual, si hay. */
  actual: string | null;
}

/**
 * La unidad que pasa a seguir el auto, o null. Sin contacto actual, entre las que lo tienen a la
 * vista: no está en otro caso ni en la escena, y no tiene un corte confirmado más adelante en la
 * línea del auto (esa sigue cortando). Primero las que van por su misma calle y detrás de él
 * (mismo sentido); después, la más cercana. Empate: el ID menor.
 */
export function elegirContacto(e: EntradaContacto): Unidad | null {
  if (e.actual || e.linea.length < 2) return null;
  const cerca = new Set(e.cerca);
  const autoEn = puntoALo(e.linea, e.auto_m) as Coordenada;
  const cortesAdelante = new Set(
    e.propuestas
      .filter((p) => p.unidad && p.incidente_id === e.incidente_id && (p.estado === "confirmada" || p.estado === "cambiada") && CORTAN.has(p.rol))
      .filter((p) => {
        const r = proyectar(e.linea, [p.destino.lon, p.destino.lat]);
        return r.distancia <= CONFIG.criminal.radio_atrapado_m && r.metros > e.auto_m;
      })
      .map((p) => p.unidad as string),
  );
  const candidatas = e.unidades
    .filter((u) => cerca.has(u.id) && u.estado !== "fuera_de_servicio")
    .filter((u) => !u.mision || u.mision.incidente_id === e.incidente_id)
    .filter((u) => !cortesAdelante.has(u.id))
    .map((u) => {
      const r = proyectar(e.linea, [u.lon, u.lat]);
      const detras = r.distancia <= EN_LINEA_M && r.metros <= e.auto_m;
      return { u, detras, d: distanciaM([u.lon, u.lat], autoEn) };
    })
    .sort((a, b) => Number(b.detras) - Number(a.detras) || a.d - b.d || (a.u.id < b.u.id ? -1 : 1));
  return candidatas[0]?.u ?? null;
}

/**
 * El trayecto de la unidad de contacto: la línea del auto desde `atras_m` detrás de él hasta el
 * final, a la velocidad del auto en el reloj del mundo (`mps_mundo`, con el ritmo) para que vaya
 * siempre detrás. `velocidad_kmh` es la de la calle (la que se le muestra al operador).
 */
export function trayectoSeguimiento(linea: Polilinea, auto_m: number, atras_m: number, mps_mundo: number, velocidad_kmh: number, t_ms: number): Trayecto {
  const total = largoM(linea);
  const desde = Math.max(0, auto_m - atras_m);
  const geometria = recortar(linea, desde, total);
  const largo_m = largoM(geometria);
  const dur_ms = mps_mundo > 0 ? Math.round((largo_m / mps_mundo) * 1000) : 0;
  return { geometria, largo_m, desde_ms: t_ms, hasta_ms: t_ms + dur_ms, velocidad_kmh: Math.round(velocidad_kmh) };
}

/**
 * La propuesta de seguir para la unidad de contacto: rol seguir, al punto donde está el auto ahora
 * (el mundo la pasa después a ir detrás de él). Argos la ejecuta solo (D32).
 */
export async function propuestaContacto(op: {
  incidente: { id: string; version: number; simulada: boolean };
  unidad: Unidad;
  punto: Coordenada;
  lugar: string | null;
  evidencia: string[];
  ahora: string;
  plazo_s?: number;
}): Promise<Propuesta> {
  const plazo_s = op.plazo_s ?? CONFIG.autonomia.veto_s;
  const donde = op.lugar ? ` en ${op.lugar}` : "";
  const cuando = plazo_s > 0 ? ` Se ejecuta en ${plazo_s} s, salvo que el operador frene o cambie.` : "";
  return {
    id: await idDeterminista("pro", `${op.incidente.id}:contacto:${op.unidad.id}`),
    incidente_id: op.incidente.id,
    central: op.unidad.central,
    unidad: op.unidad.id,
    rol: "seguir",
    destino: { lat: op.punto[1], lon: op.punto[0], nombre: op.lugar },
    ruta: [],
    eta: 0,
    margen: null,
    motivo:
      `${MARCA_CONTACTO}: ${op.unidad.id} tiene el auto a la vista${donde} y pasa a seguirlo por su misma calle, ` +
      `sin perderlo, mientras las demás cortan más adelante.${cuando}`,
    evidencia: op.evidencia,
    accion: "unidad.despachar",
    autonomia: "veto",
    estado: "pendiente",
    version_plan: op.incidente.version,
    creada_en: op.ahora,
    vence_en: new Date(Date.parse(op.ahora) + plazo_s * 1000).toISOString(),
    simulada: op.incidente.simulada,
  };
}
