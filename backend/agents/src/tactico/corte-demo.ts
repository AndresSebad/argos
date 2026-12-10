import { CONFIG } from "../config";
import type { Expediente, PlanTactico, Propuesta, PuntoIntercepcion, Unidad } from "../contrato";
import { idDeterminista } from "../ids";
import { esPropuestaDelMundo } from "../mundo/reobjetivo";
import { conParametros, crucesPrincipales, etasADestinos, formatoTiempo, puntosDeRuta, REGLAS_INTERCEPCION, rolesPermitidos, type ClienteRutas } from "./index";

/** El ensayo necesita tiempo para mostrar el recorrido antes del cierre. */
const CIERRE_DESDE_S = 120;
const PREFIJO_CORTE_DEMO = "pro_cortedemo";

/** Llamada con arma que abrió un caso de la demo. */
export function llamadaDeDemo(expediente: Expediente) {
  const inc = expediente.incidente;
  // Portonazo con arma o robo de auto en huida, con o sin arma.
  if (!inc?.simulada || (inc.arma !== true && inc.tipo !== "robo_vehiculo")) return undefined;
  return expediente.senales.find((s) => s.simulada && s.puerta === "llamada" && s.fuente_raiz.startsWith("LLA-"));
}

/** Calcula un corte para las patrullas de prueba, con el reloj de la llamada de demo. */
export async function corteDemo(
  expediente: Expediente,
  plan: PlanTactico,
  unidades: Unidad[],
  cliente: ClienteRutas,
  ahora: string,
): Promise<{ propuesta: Propuesta; punto: PuntoIntercepcion } | null> {
  const inc = expediente.incidente;
  const llamada = llamadaDeDemo(expediente);
  if (!inc || !llamada) return null;

  const reloj = Date.parse(ahora);
  // El replan conserva el punto y el vencimiento cuando ya se abrió su ventana.
  const anterior = expediente.propuestas.find((p) =>
    p.id.startsWith(`${PREFIJO_CORTE_DEMO}_`) && p.estado === "pendiente" && p.autonomia === "veto" &&
    p.vence_en && Date.parse(p.vence_en) > reloj,
  );
  const puntoAnterior = anterior && expediente.plan?.puntos.find((p) => p.unidad === anterior.unidad &&
    p.lat === anterior.destino.lat && p.lon === anterior.destino.lon);
  if (anterior && puntoAnterior) return { propuesta: anterior, punto: puntoAnterior };

  const origenRuta = expediente.senales.find((s) => s.id === plan.prediccion.rutas[0]?.senales[0]) ?? llamada;
  // En tiempo de la persecución (CONFIG.criminal.ritmo): el auto ya recorrió `ritmo` veces más.
  const ritmo = CONFIG.criminal.ritmo ?? 1;
  const desdeLlamada = ((reloj - Date.parse(llamada.ocurrio_en ?? llamada.recibida_en)) / 1000) * ritmo;
  const desdeRuta = ((reloj - Date.parse(origenRuta.ocurrio_en ?? origenRuta.recibida_en)) / 1000) * ritmo;
  const horizonte = CONFIG.criminal.max_persecucion_s - desdeLlamada - CONFIG.criminal.revision_s * ritmo;
  const { veto_s } = CONFIG.autonomia;
  if (!(desdeLlamada >= 0 && desdeRuta >= 0 && horizonte > veto_s * ritmo)) return null;

  const reservadas = new Set(expediente.propuestas
    .filter((p) => p.estado === "frenada" || p.estado === "confirmada" || p.estado === "cambiada" ||
      (p.estado === "pendiente" && esPropuestaDelMundo(p)))
    .map((p) => p.unidad));
  const rechazadas = new Set(expediente.decisiones.filter((d) => d.rechazada).map((d) => d.propuesta_id));
  for (const p of expediente.propuestas) {
    if (rechazadas.has(p.id)) reservadas.add(p.unidad);
  }
  const parametros = conParametros({
    ...CONFIG.tactico,
    velocidad_auto_kmh: CONFIG.criminal.velocidad_auto_kmh,
    horizonte_intercepcion_s: horizonte,
    // El móvil de prueba recorre la ruta a la velocidad de la matriz, sin factor de emergencia.
    factor_unidad_emergencia: 1,
  });
  const libres = unidades.filter((u) =>
    u.simulada && u.mundo_vivo && u.estado === "disponible" &&
    rolesPermitidos(u.fuerza, inc.arma, parametros).includes("interceptar") && !reservadas.has(u.id),
  );
  if (!libres.length) return null;

  const cruces = crucesPrincipales();
  // Con la duración de cada ruta (Mapbox × factor de huida), el auto llega a cada punto cuando
  // el plan dice; sin ella, a velocidad_auto_kmh.
  const puntos = plan.prediccion.rutas.flatMap(({ id, polilinea, probabilidad, senales, duracion_s }) =>
    probabilidad > CONFIG.tactico.prob_min_tramo
      ? puntosDeRuta({ id, polilinea, probabilidad, senales, ...(duracion_s ? { segundos: duracion_s } : {}) }, desdeRuta, cruces, REGLAS_INTERCEPCION, parametros)
      : [],
  ).filter((p) => p.eta_auto_s + desdeLlamada >= CIERRE_DESDE_S);
  if (!puntos.length) return null;
  const etas = await etasADestinos(cliente, libres, puntos.map((p) => [p.lon, p.lat]), parametros);
  // puntos conserva el orden de probabilidad de las rutas y, en cada ruta, el orden de paso.
  for (const [i, p] of puntos.entries()) {
    const candidatas = libres.map((u) => ({ u, eta: etas.porUnidad.get(u.id)?.[i]?.segundos ?? Infinity }));
    const { u, eta } = candidatas.reduce((a, b) => b.eta < a.eta ? b : a);
    const margen = Math.round(p.eta_auto_s - eta);
    if (margen <= Math.max(veto_s * ritmo, CONFIG.tactico.margen_min_s)) continue;
    const destino = { lat: p.lat, lon: p.lon, nombre: p.nombre };
    const clave = `${inc.id}:demo:${inc.version}:${u.id}:${p.id}`;
    return {
      punto: {
        id: await idDeterminista("pi", clave),
        incidente_id: inc.id,
        ruta: p.ruta,
        lat: p.lat,
        lon: p.lon,
        eta_auto: p.eta_auto_s,
        unidad: u.id,
        eta_unidad: Math.round(eta),
        margen,
        simulada: true,
      },
      propuesta: {
        id: await idDeterminista(PREFIJO_CORTE_DEMO, clave),
        incidente_id: inc.id,
        central: u.central,
        unidad: u.id,
        rol: "interceptar",
        destino,
        ruta: [[u.lon, u.lat], [p.lon, p.lat]],
        eta: Math.round(eta),
        margen,
        motivo: `${u.id} puede esperar en ${p.nombre} antes de que pase el auto. Margen tras el veto: ${formatoTiempo(margen - veto_s)}.`,
        evidencia: expediente.senales.map((s) => s.id),
        accion: "ruta.cortar",
        autonomia: "aprobacion",
        estado: "pendiente",
        version_plan: inc.version,
        creada_en: ahora,
        vence_en: null,
        simulada: true,
      },
    };
  }
  return null;
}
