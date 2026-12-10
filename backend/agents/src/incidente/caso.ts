// Vista del caso para dibujar (GET /api/incidentes/:id/caso). Dueño: incidente. Puro.
//
// Recorte del expediente de una audiencia (~15 KB en vez de ~85 KB): lo visto (señales y su
// recorrido) y lo previsto por el motor (rutas probables, zona, puntos de intercepción), más las
// propuestas que esperan al operador. De las razones de unión, solo el texto y la narrativa de IA
// por señal. No usa plan, hallazgos, consultas, especialistas, mensajes ni propuesta.ruta (hoy
// vacía o en línea recta).
//
// Nunca sale: la patente (ni como campo ni en el texto) ni la ruta real del auto. Esta vista
// solo lee el expediente; la verdad del criminal vive en MundoAgent y no llega aquí.

import type { CodigoComuna, Polilinea, PropuestaCaso, RazonUnion, Unidad, VistaCaso, VistaIncidente } from "../contrato";
import { limpiarTexto } from "../especialistas/privacidad";

export const FUENTE_CASO = "Orquestador de Argos: expediente del incidente (simulado)";

export const LIMITES_CASO =
  "Señales y recorrido: lo que se vio, en orden de hora. Rutas, zona y puntos: predicción del motor " +
  "táctico, no la ruta real del auto (esa no se publica). Rutas con 5 decimales; zona con 1 de cada 2 " +
  "vértices. Despachos y cortes se ejecutan solos al terminar la ventana de veto (D32) salvo que el " +
  "operador de la central dueña los frene o los cambie; cerrar espera al operador. La vista general " +
  "no decide. Las vencidas van aparte. Los avisos a otras centrales se arman cuando la acción se " +
  "ejecuta y no se envían a nadie (simulados). La cuenta del operador solo la ve su propia central. " +
  "Sin la placa del vehículo ni datos personales.";

/** Largo máximo del texto de una señal. */
const TEXTO_MAX = 140;

/** Patentes chilenas (ABCD12, AB·CD·12, BB-1234...). Se ocultan en todo texto que sale. */
const PLACA = String.raw`(?:[A-Z]{2}[\s·.-]?[A-Z]{2}[\s·.-]?\d{2}|[A-Z]{2,4}[\s·-]?\d{2,4})`;
/**
 * La placa con su rótulo ("patente BBCL-23", "PPU: BBCL23"; con rótulo también en minúsculas, como
 * la dicta una transcripción: "patente bbcl 23") y la placa sola en mayúsculas.
 */
const PATENTES: readonly RegExp[] = [
  new RegExp(String.raw`\b(?:patente|ppu|placa)\s*:?\s*${PLACA}\b`, "gi"),
  new RegExp(String.raw`\b${PLACA}\b`, "g"),
];

/** Quita patentes, RUT, teléfonos, correos y nombres de privados. */
export function textoSeguro(texto: string): string {
  let salida = texto;
  for (const p of PATENTES) salida = salida.replace(p, "[placa omitida]");
  return limpiarTexto(salida);
}

/** La razón de la unión de una señal, limpia (el texto del LLM puede traer una patente). */
function unionDe(r: RazonUnion | undefined): Pick<VistaCaso["senales"][number], "union"> {
  if (!r) return {};
  const j = r.justificacion;
  return {
    union: {
      texto: recortar(textoSeguro(r.texto)),
      decidio: r.decidio,
      ...(j ? { justificacion: { texto: recortar(textoSeguro(j.texto), 300), origen: j.origen, simulada: j.simulada } } : {}),
    },
  };
}

function recortar(texto: string, max = TEXTO_MAX): string {
  const t = texto.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** Coordenadas [lon, lat] con 5 decimales (~1 m). */
export function redondearLinea(linea: Polilinea): Polilinea {
  return linea.map((c) => [r5(c[0]), r5(c[1])]);
}

/** Un vértice de cada `paso` y el anillo cerrado (el último punto igual al primero). */
export function aligerarAnillo(anillo: Polilinea, paso = 2): Polilinea {
  if (anillo.length === 0) return [];
  const primero = anillo[0];
  const ultimo = anillo[anillo.length - 1];
  const cerrado = anillo.length > 1 && primero[0] === ultimo[0] && primero[1] === ultimo[1];
  const abierto = cerrado ? anillo.slice(0, -1) : anillo;
  let salida = abierto.filter((_, i) => i % paso === 0);
  if (salida.length < 3) salida = abierto;
  const linea = redondearLinea(salida);
  return [...linea, [...linea[0]]];
}

/** Hora de una señal: la del hecho si se sabe; si no, la de llegada. */
const horaDe = (s: { ocurrio_en: string | null; recibida_en: string }) => s.ocurrio_en ?? s.recibida_en;

/** Señales del incidente en orden de hora. */
function senalesDelCaso(v: VistaIncidente) {
  const inc = v.incidente;
  return [...v.senales]
    .filter((s) => !inc || inc.senales.length === 0 || inc.senales.includes(s.id))
    .sort((a, b) => Date.parse(horaDe(a)) - Date.parse(horaDe(b)));
}

/**
 * Origen del caso: la primera señal con lugar (igual que el motor de rutas), con su hora y comuna.
 * Null si ninguna señal trae lugar.
 */
export function origenCaso(v: VistaIncidente): { lat: number; lon: number; hora: string; comuna: CodigoComuna | null } | null {
  const s = senalesDelCaso(v).find((x) => x.lat !== null && x.lon !== null);
  return s ? { lat: s.lat as number, lon: s.lon as number, hora: horaDe(s), comuna: s.comuna } : null;
}

/**
 * Capas de contexto que arma la ruta: D1 y el plan del turno (#26), y lo que piensa Argos (las
 * líneas de la bitácora, ver pensamiento.ts).
 */
export type ContextoCaso = Partial<Pick<VistaCaso, "puntos_calientes" | "contexto_plan" | "pensamiento">>;

/**
 * Arma la vista del caso. `vivas`: unidades de ahora (null con `t` o si no se pudieron leer; se
 * usan las del expediente). `resultado`: final de la persecución según MundoAgent. `contexto`:
 * puntos calientes y plan del turno (sin ellos, null).
 */
export function vistaCaso(
  v: VistaIncidente,
  vivas: Unidad[] | null,
  resultado: VistaCaso["resultado"],
  ahora: string,
  contexto: ContextoCaso = {},
): VistaCaso {
  const inc = v.incidente;
  if (!inc) throw new Error("El expediente no tiene incidente abierto");

  const senales = senalesDelCaso(v);

  const recorrido: Polilinea = [];
  for (const s of senales) {
    if (s.lat === null || s.lon === null) continue;
    const p = [r5(s.lon), r5(s.lat)];
    const previo = recorrido[recorrido.length - 1];
    if (!previo || previo[0] !== p[0] || previo[1] !== p[1]) recorrido.push(p);
  }

  const ultimaConPunto = [...senales].reverse().find((s) => s.lat !== null && s.lon !== null);
  const ultimo_avistamiento = v.zona
    ? { ...v.zona.ultimo_avistamiento, lat: r5(v.zona.ultimo_avistamiento.lat), lon: r5(v.zona.ultimo_avistamiento.lon) }
    : ultimaConPunto
      ? { lat: r5(ultimaConPunto.lat as number), lon: r5(ultimaConPunto.lon as number), hora: horaDe(ultimaConPunto), senal_id: ultimaConPunto.id }
      : null;

  const rutas = [...(v.prediccion?.rutas ?? [])]
    .filter((r) => r.polilinea.length > 0)
    .sort((a, b) => b.probabilidad - a.probabilidad)
    .map((r) => ({ id: r.id, probabilidad: r.probabilidad, duracion_s: r.duracion_s ?? null, polilinea: redondearLinea(r.polilinea) }));

  const giro = v.giro_ruta ?? null;
  const giro_ruta = giro
    ? {
        ...giro,
        de: { ...giro.de, polilinea: redondearLinea(giro.de.polilinea) },
        senal: giro.senal
          ? { ...giro.senal, lat: giro.senal.lat === null ? null : r5(giro.senal.lat), lon: giro.senal.lon === null ? null : r5(giro.senal.lon) }
          : null,
      }
    : null;

  const zona = v.zona
    ? {
        velocidad_kmh: v.zona.velocidad_estimada,
        isocronas: v.zona.isocronas
          .filter((i) => (i.poligono[0]?.length ?? 0) > 0)
          .sort((a, b) => a.minutos - b.minutos)
          .map((i) => ({ minutos: i.minutos, anillo: aligerarAnillo(i.poligono[0]) })),
      }
    : null;

  const puntos = v.puntos.map((p) => ({
    id: p.id,
    ruta: p.ruta,
    lat: r5(p.lat),
    lon: r5(p.lon),
    eta_auto_s: p.eta_auto,
    unidad: p.unidad,
    eta_unidad_s: p.eta_unidad,
    margen_s: p.margen,
  }));

  const confirmables = new Set(v.puede_confirmar);
  const rechazadas = new Set(v.decisiones.filter((d) => d.rechazada === true).map((d) => d.propuesta_id));
  const todas: PropuestaCaso[] = v.propuestas.map((p) => ({
    id: p.id,
    central: p.central,
    unidad: p.unidad,
    rol: p.rol,
    destino: { lat: r5(p.destino.lat), lon: r5(p.destino.lon), nombre: p.destino.nombre === null ? null : textoSeguro(p.destino.nombre) },
    eta_s: p.eta,
    margen_s: p.margen,
    estado: rechazadas.has(p.id) ? ("rechazada" as const) : p.estado,
    vence_en: p.vence_en,
    motivo: textoSeguro(p.motivo),
    puede_confirmar: confirmables.has(p.id) && p.estado === "pendiente",
    // Solo lo que no es despachar una unidad (aviso.enviar, corte): la vista sigue liviana.
    ...(p.accion !== "unidad.despachar" ? { accion: p.accion } : {}),
    autonomia: p.autonomia,
    /** Segundos de ventana de veto que le quedan (D32). Null si no es una ventana de veto. */
    cuenta_regresiva_s: p.autonomia === "veto" && p.vence_en ? Math.max(0, Math.round((Date.parse(p.vence_en) - Date.parse(ahora)) / 1000)) : null,
  }));
  // Las vencidas van aparte y sin botones: ya no se pueden decidir.
  const propuestas = todas.filter((p) => p.estado !== "vencida");
  const propuestas_vencidas = todas.filter((p) => p.estado === "vencida");

  const enPlan = new Set<string>([
    ...puntos.flatMap((p) => (p.unidad ? [p.unidad] : [])),
    ...propuestas.filter((p) => p.estado !== "rechazada").flatMap((p) => (p.unidad ? [p.unidad] : [])),
    ...v.decisiones.flatMap((d) => (d.cambio_a && !d.rechazada ? [d.cambio_a.unidad] : [])),
    ...inc.centrales.flatMap((c) => c.unidades),
  ]);
  const usarVivas = vivas !== null && vivas.length > 0;
  const unidades = [...(usarVivas ? vivas : v.unidades)]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((u) => ({
      id: u.id,
      central: u.central,
      fuerza: u.fuerza,
      comuna: u.comuna,
      lat: r5(u.lat),
      lon: r5(u.lon),
      estado: u.estado,
      en_plan: enPlan.has(u.id),
      ...(u.mision?.incidente_id === inc.id ? { asignada: true } : {}),
      ...(u.velocidad_kmh != null ? { velocidad_kmh: u.velocidad_kmh } : {}),
      ...(u.mision?.incidente_id === inc.id && u.mision.fase === "ida" && u.mision.ruta.length > 1 ? { ruta_mision: u.mision.ruta } : {}),
      ...(u.mision?.incidente_id === inc.id && u.mision.seguimiento ? { siguiendo: true } : {}),
      actualizada_en: u.actualizada_en,
      simulada: u.simulada,
    }));

  return {
    incidente_id: inc.id,
    version: inc.version,
    audiencia: v.audiencia,
    t: v.t,
    generado_en: ahora,
    incidente: {
      estado: inc.estado,
      tipo: inc.tipo,
      prioridad: inc.prioridad,
      gravedad: inc.gravedad,
      arma: inc.arma,
      vehiculo: inc.vehiculo
        ? {
            color: inc.vehiculo.color,
            marca_modelo: inc.vehiculo.marca_modelo === null ? null : textoSeguro(inc.vehiculo.marca_modelo),
            descripcion: inc.vehiculo.descripcion === null ? null : textoSeguro(inc.vehiculo.descripcion),
          }
        : null,
      huida: inc.huida ? { direccion: inc.huida.direccion, punto: inc.huida.punto === null ? null : textoSeguro(inc.huida.punto) } : null,
      comuna_actual: inc.comuna_actual,
      comuna_origen: senales.find((s) => s.comuna !== null)?.comuna ?? null,
      abierto_en: inc.abierto_en,
      origen: inc.origen,
      fuentes_independientes: inc.fuentes_independientes,
      centrales: inc.centrales.map((c) => ({ central: c.central, motivo: textoSeguro(c.motivo), no_confirmado: c.no_confirmado, unidades: [...c.unidades] })),
    },
    senales: senales.map((s) => ({
      id: s.id,
      puerta: s.puerta,
      fuente: s.fuente,
      hora: horaDe(s),
      lat: s.lat === null ? null : r5(s.lat),
      lon: s.lon === null ? null : r5(s.lon),
      texto: recortar(textoSeguro(s.extracto)),
      ...unionDe(v.razones_union?.[s.id]),
    })),
    recorrido,
    ultimo_avistamiento,
    rutas,
    giro_ruta,
    zona,
    puntos,
    sin_cobertura: v.sin_cobertura.map((s) => ({ ruta: s.ruta, comuna: s.comuna, central: s.central, tramo: redondearLinea(s.tramo) })),
    propuestas,
    propuestas_vencidas,
    decisiones: v.decisiones.map((d) => ({
      propuesta_id: d.propuesta_id,
      central: d.central,
      resultado: d.rechazada === true ? ("rechazada" as const) : d.resultado,
      cambio: d.cambio === null ? null : textoSeguro(d.cambio),
      hora: d.hora,
      // La cuenta del operador (a veces su correo) solo la ve su propia central. "sistema" no es una cuenta.
      operador: d.decidido_por === "sistema" ? "sistema" : v.audiencia === d.central ? d.operador : null,
      decidido_por: d.decidido_por ?? "operador",
      cambio_a: d.cambio_a
        ? {
            ...d.cambio_a,
            destino: {
              lat: r5(d.cambio_a.destino.lat),
              lon: r5(d.cambio_a.destino.lon),
              nombre: d.cambio_a.destino.nombre === null ? null : textoSeguro(d.cambio_a.destino.nombre),
            },
          }
        : null,
    })),
    avisos: (v.avisos_armados ?? []).map((a) => ({
      id: a.id,
      propuesta_id: a.propuesta_id,
      origen: a.origen,
      destino: a.destino,
      texto: textoSeguro(a.texto),
      armado_en: a.armado_en,
      entrega: "simulado_no_enviado" as const,
      simulado: true as const,
    })),
    unidades,
    unidades_vivas: usarVivas,
    resultado,
    puntos_calientes: contexto.puntos_calientes ?? null,
    contexto_plan: contexto.contexto_plan ?? null,
    pensamiento: contexto.pensamiento ?? [],
    fuente_tiempos: v.plan?.fuente_tiempos ?? "Sin plan táctico todavía",
    fuente: FUENTE_CASO,
    limites: LIMITES_CASO,
    simulado: true,
  };
}
