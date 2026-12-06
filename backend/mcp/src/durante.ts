// Fase "durante": a partir de un incidente ya extraído (lo extrae el modelo del host desde la
// llamada o el mensaje), predice la ruta de huida, detecta el cruce de límite comunal y
// propone qué unidad sigue, quién corta la ruta y a quién se traspasa. No despacha: propone.
// Las alertas solo se arman con confirmación explícita del operador.

import { normalizar, DatoNoEncontrado } from "./datos";
import { GRAVEDAD } from "./prevencion";
import {
  CENTRALES,
  CORREDORES,
  LUGARES,
  UNIDADES,
  type Central,
  type Corredor,
  type Lugar,
  type Punto,
  type Unidad,
} from "./escenario";

/** Supuestos del modelo (declarados en cada respuesta). */
export const SUPUESTOS = {
  velocidad_sospechoso_kmh: 40,
  velocidad_unidad_kmh: 50,
  factor_calles: 1.3, // la distancia por calles es ~1,3 × la línea recta
} as const;

export const SUPUESTOS_NOTA =
  `Tiempos estimados con ${SUPUESTOS.velocidad_sospechoso_kmh} km/h para el vehículo huyendo, ` +
  `${SUPUESTOS.velocidad_unidad_kmh} km/h para las unidades y distancia por calles = ` +
  `${SUPUESTOS.factor_calles} × línea recta. La ruta es la más probable según el corredor ` +
  "indicado, no una certeza.";

export class FaltaConfirmacion extends DatoNoEncontrado {}

export function distanciaM(a: Punto, b: Punto): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Minutos en recorrer `metros` en línea recta a `kmh`, corregido por calles. */
export function minutos(metros: number, kmh: number): number {
  return (metros * SUPUESTOS.factor_calles) / ((kmh * 1000) / 60);
}

function coincide(entrada: string, textos: string[]): boolean {
  const e = normalizar(entrada);
  return textos.some((t) => {
    const n = normalizar(t);
    return e.includes(n) || n.includes(e);
  });
}

/** Lugar por nombre o parte ("kennedy con manquehue", "parque arauco") o por coordenadas. */
export function resolverLugar(entrada: string | Punto): Lugar {
  if (typeof entrada !== "string") {
    const cercano = [...LUGARES].sort((a, b) => distanciaM(entrada, a) - distanciaM(entrada, b))[0];
    return { ...cercano, id: "coordenadas", nombre: `Coordenadas ${entrada.lat}, ${entrada.lon}`, lat: entrada.lat, lon: entrada.lon };
  }
  const exacto = LUGARES.find((l) => normalizar(l.nombre) === normalizar(entrada) || l.id === entrada);
  if (exacto) return exacto;
  // El alias más específico (más largo) gana: "kennedy con vespucio" antes que "vespucio".
  const candidatos = LUGARES.map((l) => ({
    l,
    largo: Math.max(0, ...l.alias.filter((a) => normalizar(entrada).includes(normalizar(a))).map((a) => a.length)),
  })).filter((c) => c.largo > 0);
  const mejor = Math.max(0, ...candidatos.map((c) => c.largo));
  const empatados = candidatos.filter((c) => c.largo === mejor);
  if (empatados.length === 1) return empatados[0].l;
  const opciones = (empatados.length ? empatados.map((c) => c.l) : LUGARES).map((l) => l.nombre).join("; ");
  throw new DatoNoEncontrado(
    empatados.length
      ? `"${entrada}" coincide con varios lugares: ${opciones}. Indica cuál.`
      : `No ubico "${entrada}" en el escenario. Lugares conocidos: ${opciones}.`,
  );
}

/** Corredor de huida a partir de un texto ("por Kennedy hacia el poniente"). */
export function resolverCorredor(entrada: string): Corredor | null {
  return CORREDORES.find((c) => coincide(entrada, c.alias)) ?? null;
}

export interface PuntoRuta {
  lugar: string;
  comuna: string;
  lat: number;
  lon: number;
  minutos: number; // desde el inicio de la huida
}

/** Puntos del corredor desde el más cercano al origen, con el tiempo estimado del vehículo. */
export function rutaDesde(corredor: Corredor, origen: Punto): PuntoRuta[] {
  const lugares = corredor.puntos.map((id) => LUGARES.find((l) => l.id === id)!);
  let inicio = 0;
  lugares.forEach((l, i) => {
    if (distanciaM(origen, l) < distanciaM(origen, lugares[inicio])) inicio = i;
  });
  const ruta: PuntoRuta[] = [];
  let previo: Punto = origen;
  let acumulado = 0;
  for (const l of lugares.slice(inicio)) {
    acumulado += minutos(distanciaM(previo, l), SUPUESTOS.velocidad_sospechoso_kmh);
    ruta.push({ lugar: l.nombre, comuna: l.comuna, lat: l.lat, lon: l.lon, minutos: redondear1(acumulado) });
    previo = l;
  }
  return ruta;
}

function redondear1(x: number): number {
  return Math.round(x * 10) / 10;
}

function sumarMinutos(hora: string | undefined, min: number): string | undefined {
  if (!hora || !/^\d{1,2}:\d{2}$/.test(hora)) return undefined;
  const [h, m] = hora.split(":").map(Number);
  const total = Math.round(h * 60 + m + min);
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export interface IncidenteEntrada {
  tipo: string;
  categoria?: string; // categoría Ley STOP ya resuelta
  lugar: string | Punto;
  huida?: string;
  vehiculo?: string;
  personas?: number;
  arma: "si" | "no" | "no_se_sabe";
  hora?: string;
}

export interface Accion {
  orden: number;
  accion: "seguir" | "acudir" | "avisar_carabineros" | "cortar_ruta" | "traspasar";
  unidad?: string;
  fuerza: string;
  donde: string;
  motivo: string;
  minutos_unidad?: number;
  minutos_vehiculo?: number;
  llega_antes?: boolean;
}

export interface Propuesta {
  incidente: {
    tipo: string;
    categoria?: string;
    gravedad: number;
    arma: string;
    vehiculo?: string;
    personas?: number;
    lugar: string;
    comuna: string;
    hora?: string;
  };
  ruta: PuntoRuta[];
  ruta_conocida: boolean;
  cruce: { comuna: string; lugar: string; minutos: number; hora_estimada?: string } | null;
  acciones: Accion[];
  centrales: Central[];
}

function masCercana(punto: Punto, filtro: (u: Unidad) => boolean): { unidad: Unidad; min: number } | null {
  const candidatas = UNIDADES.filter((u) => u.estado === "disponible" && filtro(u));
  if (!candidatas.length) return null;
  const u = candidatas.sort((a, b) => distanciaM(punto, a) - distanciaM(punto, b))[0];
  return { unidad: u, min: redondear1(minutos(distanciaM(punto, u), SUPUESTOS.velocidad_unidad_kmh)) };
}

/**
 * Elige la unidad que alcanza a llegar antes que el vehículo al primer punto posible de la
 * ruta (desde `desde`). Si ninguna llega antes, propone la que llega primero al último punto.
 */
function interceptar(ruta: PuntoRuta[], desde: number, filtro: (u: Unidad) => boolean) {
  const puntos = ruta.slice(desde);
  for (const p of puntos) {
    const c = masCercana(p, filtro);
    if (c && c.min < p.minutos) return { ...c, punto: p, llega_antes: true };
  }
  const ultimo = puntos[puntos.length - 1];
  const c = ultimo ? masCercana(ultimo, filtro) : null;
  return c ? { ...c, punto: ultimo, llega_antes: false } : null;
}

function nombreFuerza(id: string): string {
  return CENTRALES.find((c) => c.id === id)?.nombre.replace("Central de monitoreo de ", "") ?? id;
}

export function proponer(inc: IncidenteEntrada): Propuesta {
  const origen = resolverLugar(inc.lugar);
  const corredor = inc.huida ? resolverCorredor(inc.huida) : null;
  const ruta = corredor ? rutaDesde(corredor, origen) : [];
  const gravedadBase = inc.categoria ? (GRAVEDAD[inc.categoria] ?? 3) : 3;
  const gravedad = inc.arma === "si" ? Math.max(gravedadBase, 6) : gravedadBase;

  const iCruce = ruta.findIndex((p) => p.comuna !== origen.comuna);
  const cruce =
    iCruce >= 0
      ? {
          comuna: ruta[iCruce].comuna,
          lugar: ruta[iCruce].lugar,
          minutos: ruta[iCruce].minutos,
          hora_estimada: sumarMinutos(inc.hora, ruta[iCruce].minutos),
        }
      : null;

  const acciones: Accion[] = [];
  const conArma = inc.arma === "si";

  // 1. La unidad municipal más cercana de la comuna de origen.
  const local = masCercana(origen, (u) => u.jurisdiccion === origen.comuna);
  if (local) {
    acciones.push({
      orden: 0,
      accion: ruta.length ? "seguir" : "acudir",
      unidad: local.unidad.id,
      fuerza: nombreFuerza(local.unidad.fuerza),
      donde: ruta.length ? `Desde ${origen.nombre}, por ${corredor!.nombre}` : origen.nombre,
      motivo: conArma
        ? "Hay un arma a la vista: seguir a distancia y reportar posición, sin interceptar."
        : ruta.length
          ? "Es la unidad disponible más cercana; mantiene contacto visual y reporta posición."
          : "Es la unidad disponible más cercana; se desconoce la ruta de huida.",
      minutos_unidad: local.min,
    });
  }

  // 2. Carabineros: con arma o delito grave, se avisa y se propone cortar la ruta.
  if (conArma || gravedad >= 6) {
    const corte = ruta.length ? interceptar(ruta, Math.max(0, iCruce >= 0 ? iCruce - 1 : 1), (u) => u.fuerza === "carabineros") : null;
    const cerca = corte ?? (() => {
      const c = masCercana(origen, (u) => u.fuerza === "carabineros");
      return c ? { ...c, punto: undefined, llega_antes: undefined } : null;
    })();
    acciones.push({
      orden: 0,
      accion: corte ? "cortar_ruta" : "avisar_carabineros",
      unidad: cerca?.unidad.id,
      fuerza: "Carabineros",
      donde: corte?.punto?.lugar ?? origen.nombre,
      motivo: conArma
        ? "Arma a la vista: la intervención corresponde a Carabineros."
        : "Delito de gravedad alta: se avisa a Carabineros.",
      minutos_unidad: cerca?.min,
      minutos_vehiculo: corte?.punto?.minutos,
      llega_antes: corte?.llega_antes,
    });
  }

  // 3. Cruce de límite comunal: traspaso a la central vecina y unidad que espera del otro lado.
  if (cruce) {
    if (local) {
      acciones.push({
        orden: 0,
        accion: "traspasar",
        fuerza: nombreFuerza(local.unidad.fuerza),
        donde: cruce.lugar,
        motivo:
          `La unidad ${local.unidad.id} no puede seguir fuera de ${origen.comuna}: el seguimiento ` +
          `pasa a la central de ${cruce.comuna} antes de que el vehículo cruce (≈ ${cruce.minutos} min).`,
      });
    }
    const vecina = interceptar(ruta, iCruce, (u) => u.jurisdiccion === cruce.comuna);
    if (vecina) {
      acciones.push({
        orden: 0,
        accion: "seguir",
        unidad: vecina.unidad.id,
        fuerza: nombreFuerza(vecina.unidad.fuerza),
        donde: vecina.punto.lugar,
        motivo: conArma
          ? `Toma el seguimiento en ${cruce.comuna}, a distancia y sin interceptar (arma a la vista).`
          : `Toma el seguimiento en ${cruce.comuna}.`,
        minutos_unidad: vecina.min,
        minutos_vehiculo: vecina.punto.minutos,
        llega_antes: vecina.llega_antes,
      });
    }
  }
  acciones.forEach((a, i) => (a.orden = i + 1));

  const fuerzasInvolucradas = new Set<string>();
  for (const u of UNIDADES) if (acciones.some((a) => a.unidad === u.id)) fuerzasInvolucradas.add(u.fuerza);
  CENTRALES.filter((c) => c.jurisdiccion === origen.comuna || c.jurisdiccion === cruce?.comuna).forEach((c) =>
    fuerzasInvolucradas.add(c.id),
  );
  if (conArma || gravedad >= 6) fuerzasInvolucradas.add("carabineros");

  return {
    incidente: {
      tipo: inc.tipo,
      categoria: inc.categoria,
      gravedad,
      arma: inc.arma,
      vehiculo: inc.vehiculo,
      personas: inc.personas,
      lugar: origen.nombre,
      comuna: origen.comuna,
      hora: inc.hora,
    },
    ruta,
    ruta_conocida: corredor != null,
    cruce,
    acciones,
    centrales: CENTRALES.filter((c) => fuerzasInvolucradas.has(c.id)),
  };
}

export interface AlertaEntrada {
  confirmado_por_operador: boolean;
  centrales: string[];
  resumen: string;
  tipo: string;
  lugar: string;
  arma: "si" | "no" | "no_se_sabe";
  vehiculo?: string;
  huida?: string;
  hora?: string;
  acciones?: string[];
}

/** Arma la misma alerta para cada central. Sin confirmación del operador, no hace nada. */
export function armarAlertas(a: AlertaEntrada, ahora: Date = new Date()) {
  if (a.confirmado_por_operador !== true) {
    throw new FaltaConfirmacion(
      "No se envió nada: falta la confirmación explícita del operador. Muéstrale la propuesta y " +
        "vuelve a llamar con confirmado_por_operador = true solo si la aprueba.",
    );
  }
  const centrales = a.centrales.map((entrada) => {
    const c = CENTRALES.find((x) => x.id === entrada || coincide(entrada, [x.nombre, x.jurisdiccion, x.fuerza]));
    if (!c) {
      throw new DatoNoEncontrado(
        `No conozco la central "${entrada}". Centrales: ${CENTRALES.map((x) => `${x.id} (${x.nombre})`).join("; ")}.`,
      );
    }
    return c;
  });
  const unicas = [...new Map(centrales.map((c) => [c.id, c])).values()];
  const id = `ALR-${ahora.getTime().toString(36).toUpperCase()}`;
  const contenido = {
    tipo: a.tipo,
    lugar: a.lugar,
    arma: a.arma,
    vehiculo: a.vehiculo,
    huida: a.huida,
    hora: a.hora,
    resumen: a.resumen,
    acciones: a.acciones ?? [],
  };
  return {
    id,
    enviada_en: ahora.toISOString(),
    simulada: true,
    contenido,
    destinatarios: unicas.map((c) => ({ central: c.id, nombre: c.nombre, fuerza: c.fuerza, estado: "entregada (simulada)" })),
  };
}
