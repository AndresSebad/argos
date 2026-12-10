// Alternativas de una propuesta (#25): otra unidad u otro punto antes de confirmar. Dueño:
// incidente. Sin bindings: recibe el cliente de rutas y las unidades.
//
// "Cambiar" una propuesta no inventa tiempos: la llegada de cada unidad a cada punto sale del
// motor táctico compartido (etasADestinos: matriz del cliente de rutas, D20; sin matriz, línea
// recta × tortuosidad, avisado). La llegada del auto es la del plan táctico menos lo que pasó
// desde que se calculó. margen = llegada del auto − llegada de la unidad.
//
// Solo lectura: elegir una opción no decide nada. La decisión la registra el operador con
// POST .../decision (resultado "cambiada" con `alternativa: { unidad, punto }`). Al decidir,
// argos-agents vuelve a calcular las opciones y guarda la elegida en Decision.cambio_a: esa es
// la versión que se ejecuta (D32: dentro de la ventana de veto, el «Cambiar» del operador).

import type { AlternativaElegida, AlternativasPropuesta, CambioEjecutado, Propuesta, Unidad, VistaIncidente } from "../contrato";
import { distanciaM, etasADestinos, FUENTE_RUTAS, formatoTiempo, NODOS_TRONCAL, type ClienteRutas, type Parametros } from "../tactico";
import { textoSeguro } from "./caso";

/** Topes: la matriz cuesta por elemento y el operador no elige entre 50 opciones. */
export const MAX_UNIDADES_ALTERNATIVAS = 8;
export const MAX_PUNTOS_ALTERNATIVAS = 10;

/** Un plan de hace más de esto es de otro reloj (replay): no se descuenta lo transcurrido. */
const MAX_TRANSCURRIDO_S = 3600;

/** Dos destinos a menos de esto son el mismo punto. */
const MISMO_PUNTO_M = 25;
/** Un punto sin nombre toma el del cruce troncal más cercano a esta distancia. */
const RADIO_NOMBRE_M = 250;

export const LIMITES_ALTERNATIVAS =
  "Llegada de cada unidad: matriz del cliente de rutas con el factor de emergencia del motor " +
  "(sin matriz, línea recta × tortuosidad, y se avisa). Llegada del auto: la del plan táctico menos " +
  "lo transcurrido desde que se calculó; no es la verdad del auto. Solo unidades disponibles de la " +
  "central dueña y los puntos del último plan. Elegir una opción no despacha nada: el cambio se " +
  "registra al decidir.";

export type ErrorAlternativas = { ok: false; estado: 400 | 404 | 409; error: string };

/** Valida que la propuesta exista, sea de esa central y siga pendiente. */
export function propuestaParaCambiar(v: VistaIncidente, central: string, propuestaId: string): { ok: true; propuesta: Propuesta } | ErrorAlternativas {
  if (central === "general") return { ok: false, estado: 400, error: "La vista general no decide: elige la central dueña de la propuesta." };
  const p = v.propuestas.find((x) => x.id === propuestaId);
  if (!p) return { ok: false, estado: 404, error: `La propuesta ${propuestaId} no es de ${central} o no existe en este incidente.` };
  if (p.estado !== "pendiente") return { ok: false, estado: 409, error: `La propuesta ${propuestaId} ya no está pendiente (${p.estado}).` };
  return { ok: true, propuesta: p };
}

function nombrePunto(lat: number, lon: number, propuestas: readonly Propuesta[], ruta: string | null): string {
  const conNombre = propuestas.find((p) => p.destino.nombre && distanciaM([p.destino.lon, p.destino.lat], [lon, lat]) <= MISMO_PUNTO_M);
  if (conNombre?.destino.nombre) return textoSeguro(conNombre.destino.nombre);
  let mejor: { nombre: string; d: number } | null = null;
  for (const n of NODOS_TRONCAL) {
    const d = distanciaM(n.coord, [lon, lat]);
    if (d <= RADIO_NOMBRE_M && (!mejor || d < mejor.d)) mejor = { nombre: n.nombre, d };
  }
  if (mejor) return `Cerca de ${mejor.nombre}`;
  return ruta ? `Punto sobre la ruta ${ruta}` : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

/**
 * Opciones de unidad × punto para una propuesta pendiente. `unidades`: las de la central dueña
 * (de ahora si se pudieron leer). `ahora` en ISO.
 */
export async function alternativasPropuesta(
  v: VistaIncidente,
  propuesta: Propuesta,
  unidades: readonly Unidad[],
  cliente: ClienteRutas,
  parametros: Parametros,
  ahora: string,
): Promise<AlternativasPropuesta> {
  const avisos: string[] = [];
  const planMs = v.plan ? Date.parse(v.plan.calculado_en) : Number.NaN;
  const bruto = (Date.parse(ahora) - planMs) / 1000;
  let transcurrido = 0;
  if (Number.isFinite(bruto) && bruto >= 0 && bruto <= MAX_TRANSCURRIDO_S) transcurrido = Math.round(bruto);
  else if (v.plan) avisos.push("El plan es de otro reloj (replay): la llegada del auto es la del plan, sin descontar tiempo.");
  if (!v.plan) avisos.push("Sin plan táctico todavía: solo el destino de la propuesta, sin llegada del auto.");

  // Puntos: los del último plan y, si no calza con ninguno, el destino de la propuesta.
  const puntos: AlternativasPropuesta["puntos"] = [];
  for (const pt of v.puntos) {
    if (puntos.length >= MAX_PUNTOS_ALTERNATIVAS) break;
    puntos.push({
      id: pt.id,
      nombre: nombrePunto(pt.lat, pt.lon, v.propuestas, pt.ruta),
      ruta: pt.ruta,
      lat: pt.lat,
      lon: pt.lon,
      eta_auto_s: Math.round(pt.eta_auto - transcurrido),
      actual: false,
    });
  }
  const destino: [number, number] = [propuesta.destino.lon, propuesta.destino.lat];
  const igual = puntos.find((pt) => distanciaM([pt.lon, pt.lat], destino) <= MISMO_PUNTO_M);
  let puntoActual: string;
  if (igual) {
    igual.actual = true;
    puntoActual = igual.id;
  } else {
    puntoActual = "destino";
    puntos.unshift({
      id: puntoActual,
      nombre: propuesta.destino.nombre ? textoSeguro(propuesta.destino.nombre) : nombrePunto(destino[1], destino[0], [], null),
      ruta: null,
      lat: propuesta.destino.lat,
      lon: propuesta.destino.lon,
      eta_auto_s: null,
      actual: true,
    });
  }

  // Unidades: las disponibles de la central dueña y la de la propuesta.
  const elegibles = unidades
    .filter((u) => u.central === propuesta.central && (u.estado === "disponible" || u.id === propuesta.unidad))
    .sort((a, b) => Number(b.id === propuesta.unidad) - Number(a.id === propuesta.unidad) || a.id.localeCompare(b.id))
    .slice(0, MAX_UNIDADES_ALTERNATIVAS);
  if (!elegibles.length) avisos.push(`${propuesta.central} no tiene unidades disponibles ahora.`);

  const etas = await etasADestinos(
    cliente,
    elegibles.map((u) => ({ id: u.id, fuerza: u.fuerza, central: u.central, comuna: u.comuna, lat: u.lat, lon: u.lon, estado: u.estado, simulada: u.simulada })),
    puntos.map((pt) => [pt.lon, pt.lat]),
    parametros,
  );
  avisos.push(...etas.avisos);

  const opciones: AlternativasPropuesta["opciones"] = [];
  for (const u of elegibles) {
    const fila = etas.porUnidad.get(u.id);
    if (!fila) continue;
    puntos.forEach((pt, j) => {
      const e = fila[j];
      if (!e) return;
      const eta = Math.round(e.segundos);
      opciones.push({
        unidad: u.id,
        punto: pt.id,
        eta_unidad_s: eta,
        eta_auto_s: pt.eta_auto_s,
        margen_s: pt.eta_auto_s === null ? null : pt.eta_auto_s - eta,
        eta_fuente: e.fuente,
      });
    });
  }

  return {
    incidente_id: propuesta.incidente_id,
    propuesta_id: propuesta.id,
    central: propuesta.central,
    rol: propuesta.rol,
    calculado_en: ahora,
    plan_calculado_en: v.plan?.calculado_en ?? null,
    transcurrido_s: transcurrido,
    original: { unidad: propuesta.unidad, punto: puntoActual },
    unidades: elegibles.map((u) => ({ id: u.id, estado: u.estado, actual: u.id === propuesta.unidad })),
    puntos,
    opciones,
    fuente: `Motor táctico de Argos (simulado). Tiempos: ${FUENTE_RUTAS}`,
    limites: LIMITES_ALTERNATIVAS,
    avisos,
    simulado: true,
  };
}

/**
 * La opción elegida por el operador, recalculada ahora. Error si el motor no la calculó (unidad
 * de otra central, no disponible o punto que no está en el plan) o si es igual a la propuesta.
 */
export function elegirAlternativa(alt: AlternativasPropuesta, elegida: AlternativaElegida): { ok: true; cambio: CambioEjecutado } | ErrorAlternativas {
  if (elegida.unidad === alt.original.unidad && elegida.punto === alt.original.punto) {
    return { ok: false, estado: 400, error: "La alternativa es igual a la propuesta: elige otra unidad u otro punto, o deja que se ejecute." };
  }
  const o = alt.opciones.find((x) => x.unidad === elegida.unidad && x.punto === elegida.punto);
  const pt = alt.puntos.find((x) => x.id === elegida.punto);
  if (!o || !pt) {
    return {
      ok: false,
      estado: 409,
      error: `El motor no calculó ${elegida.unidad} al punto ${elegida.punto}: la unidad no está disponible en ${alt.central} o el punto no está en el plan. Pide las alternativas de nuevo.`,
    };
  }
  return {
    ok: true,
    cambio: {
      unidad: o.unidad,
      punto: o.punto,
      destino: { lat: pt.lat, lon: pt.lon, nombre: pt.nombre },
      eta_unidad_s: o.eta_unidad_s,
      eta_auto_s: o.eta_auto_s,
      margen_s: o.margen_s,
      eta_fuente: o.eta_fuente,
      calculado_en: alt.calculado_en,
    },
  };
}

/** "margen 1 min", "llega 30 s tarde" o "sin llegada del auto". */
function textoMargen(margen: number | null): string {
  if (margen === null) return "sin llegada del auto";
  return margen >= 0 ? `margen ${formatoTiempo(margen)}` : `llega ${formatoTiempo(-margen)} tarde`;
}

/** Texto del cambio cuando el operador no lo escribe: qué unidad va a qué punto y con qué margen. */
export function textoCambioEjecutado(p: Pick<Propuesta, "unidad" | "destino">, c: CambioEjecutado): string {
  const partes: string[] = [];
  if (c.unidad !== p.unidad) partes.push(`${c.unidad} en vez de ${p.unidad ?? "sin unidad"}`);
  const lugar = c.destino.nombre ?? `${c.destino.lat.toFixed(4)}, ${c.destino.lon.toFixed(4)}`;
  if (distanciaM([c.destino.lon, c.destino.lat], [p.destino.lon, p.destino.lat]) > MISMO_PUNTO_M) {
    partes.push(`punto «${lugar}» en vez de «${p.destino.nombre ?? "el propuesto"}»`);
  }
  const fuente = c.eta_fuente === "matriz" ? "matriz de rutas" : "línea recta, sin matriz";
  return `Cambio: ${partes.join("; ") || `${c.unidad} a ${lugar}`}. Llega en ${formatoTiempo(c.eta_unidad_s)}, ${textoMargen(c.margen_s)}. Fuente: ${fuente}.`;
}
