// Puntos de intercepción y margen por unidad (issue #21). Funciones puras: los tiempos de las
// unidades salen de la matriz del cliente de rutas (D20: Mapbox, con fixtures en la demo).
//
// 1. Puntos cada ~300 m sobre las rutas con más de 15 % de probabilidad, más los cruces con vías
//    principales (puntos clave de la red troncal, accesos a autopista y los que dé quien llama).
// 2. Con matriz(), cuánto tarda cada unidad disponible en llegar a cada punto.
// 3. margen = llegada del auto − llegada de la unidad. Solo se proponen márgenes positivos.
// 4. Rol según el arma: con arma posible (sí o no se sabe), la seguridad municipal solo observa
//    o sigue a distancia y solo Carabineros intercepta. Sin arma, cualquier fuerza puede cortar.
// 5. Tramos sin cobertura: partes de la ruta donde ninguna unidad llega antes que el auto.
// 6. Centrales a sumar (D19): la misma regla de limites.ts (centralesPorRutas).
// El motor propone: cada propuesta espera a la central dueña de la unidad.

import { formatoTiempo, nombreFuerza } from "./asignacion";
import { comunaDe, comunaDeCentral, idCentralMunicipal, nombreComuna, tramosPorComuna } from "./comunas";
import { centralesPorRutas } from "./limites";
import { distanciaM, largoM, proyectar, puntoALo, recortar, redondearCoord } from "./geo";
import { conParametros, type CambiosParametros, type Parametros } from "./parametros";
import { FUENTE_RUTAS, LIMITES_MAPBOX, type ClienteRutas, type MatrizCalle, type Respuesta } from "./rutas/cliente";
import { salidasCandidatas } from "./salidas";
import { RED } from "./tiempos";
import type {
  CentralASumar,
  CentralId,
  CodigoComuna,
  Coordenada,
  Origen,
  Polilinea,
  RolUnidad,
  RutaProbable,
  TipoFuerza,
  UnidadMotor,
} from "./tipos";

// ─── Entrada ─────────────────────────────────────────────────────────────────

/** Ruta probable con los tiempos del auto. Sin tiempos, se usa velocidad_auto_kmh. */
export interface RutaIntercepcion extends RutaProbable {
  /** Segundos del auto desde el inicio de la polilínea hasta cada vértice (mismo largo). */
  tiempos_s?: number[];
  /** Segundos del auto de punta a punta (si no hay tiempos_s). */
  segundos?: number;
  /** Nombre para los textos ("Av. Kennedy al poniente"). */
  nombre?: string;
}

/** Cruce con una vía principal, para sumarlo a los puntos de la ruta. */
export interface CruceVia {
  nombre: string;
  coord: Coordenada;
}

export interface OpcionesIntercepcion {
  cliente: ClienteRutas;
  incidente_id: string;
  /** true: hay arma. null: no se sabe (cuenta como arma posible). false: no hay. */
  arma: boolean | null;
  /** Segundos desde el inicio de las rutas (última señal) hasta ahora. */
  transcurrido_s: number;
  /** Cruces extra (por ejemplo, las esquinas de un corredor). */
  cruces?: CruceVia[];
  /** Comuna donde está el auto ahora. Si falta, la del inicio de la ruta. */
  comuna_actual?: CodigoComuna | null;
  parametros?: CambiosParametros;
  /** Cambios a las reglas de este módulo. */
  reglas?: Partial<ReglasIntercepcion>;
}

/** Reglas de intercepción (#21). Configurables y declaradas en cada salida. */
export interface ReglasIntercepcion {
  /** Distancia entre puntos sobre la ruta, metros. */
  paso_m: number;
  /** Rutas con esta probabilidad o menos no generan puntos. */
  prob_min_ruta: number;
  /** Un cruce cuenta si queda a esta distancia de la ruta, metros. */
  radio_cruce_m: number;
  /** Un punto de tramo a menos de esto de un cruce se descarta, metros. */
  separacion_min_m: number;
  /** Margen mínimo para proponer, segundos (0 = cualquier margen positivo). */
  margen_min_s: number;
  /** Para cortar u observar se prefiere el primer punto con al menos este margen, segundos. */
  margen_holgura_s: number;
  /** Respaldo sin matriz: velocidad de una unidad en línea recta × tortuosidad, km/h. */
  velocidad_unidad_respaldo_kmh: number;
  /**
   * Con una flota grande, solo estas unidades piden ETA por calle (una matriz de Mapbox cada
   * una): las más cercanas en línea recta a los destinos. Las demás quedan con la línea recta,
   * que para una unidad lejana siempre es más lenta. Así un replan no pide cientos de matrices.
   */
  max_unidades_matriz?: number;
  /** De esas, al menos tantas por destino (las más cercanas a cada punto de la ruta). */
  unidades_por_destino?: number;
}

export const REGLAS_INTERCEPCION: ReglasIntercepcion = {
  paso_m: 300,
  prob_min_ruta: 0.15,
  radio_cruce_m: 40,
  separacion_min_m: 100,
  margen_min_s: 0,
  margen_holgura_s: 30,
  velocidad_unidad_respaldo_kmh: 40,
  max_unidades_matriz: 12,
  unidades_por_destino: 2,
};

// ─── Salida ──────────────────────────────────────────────────────────────────

export type TipoPunto = "cruce" | "tramo";

export interface PuntoRuta {
  id: string;
  ruta: string;
  tipo: TipoPunto;
  nombre: string;
  lat: number;
  lon: number;
  /** Metros desde el inicio de la ruta. */
  metros: number;
  comuna: CodigoComuna | null;
  /** Segundos del auto al punto, desde ahora. */
  eta_auto_s: number;
}

export type AccionIntercepcion = "cortar_ruta" | "seguir" | "observar";
export type FuenteEta = "matriz" | "linea_recta";

/** Una unidad que llega antes que el auto a un punto. */
export interface MargenUnidad {
  unidad: string;
  punto: string;
  eta_unidad_s: number;
  eta_auto_s: number;
  margen_s: number;
  eta_fuente: FuenteEta;
}

/** Propuesta de rol para una unidad. Siempre espera a la central dueña. */
export interface PropuestaIntercepcion {
  id: string;
  incidente_id: string;
  unidad: string;
  fuerza: TipoFuerza;
  fuerza_nombre: string;
  central: CentralId;
  rol: RolUnidad;
  accion: AccionIntercepcion;
  punto: { id: string; nombre: string; lat: number; lon: number; ruta: string; comuna: CodigoComuna | null; tipo: TipoPunto };
  eta_unidad_s: number;
  eta_auto_s: number;
  margen_s: number;
  eta_fuente: FuenteEta;
  motivo: string;
  requiere_aprobacion: true;
  simulada: boolean;
}

/** Parte de una ruta donde ninguna unidad llega antes que el auto. */
export interface TramoSinCoberturaRuta {
  incidente_id: string;
  ruta: string;
  principal: boolean;
  comuna: CodigoComuna | null;
  /** Central municipal de esa comuna (a quien se le pide cubrirlo). */
  central: CentralId | null;
  tramo: Polilinea;
  desde_m: number;
  hasta_m: number;
  eta_auto_desde_s: number;
  eta_auto_hasta_s: number;
  motivo: string;
}

export interface SupuestosIntercepcion extends ReglasIntercepcion {
  /** Con arma posible (sí o no se sabe) la seguridad municipal no corta. */
  arma_posible: boolean;
  roles: Record<TipoFuerza, RolUnidad[]>;
  factor_unidad_emergencia: number;
  velocidad_auto_kmh: number;
  sumar_central: Parametros["sumar_central"];
  horizonte_s: number;
  etas_con_matriz: number;
  etas_total: number;
  proveedor_rutas: string;
  fuente_tiempos: string;
  avisos: string[];
}

export interface ResultadoIntercepcion {
  puntos: PuntoRuta[];
  /** Solo márgenes positivos. */
  margenes: MargenUnidad[];
  propuestas: PropuestaIntercepcion[];
  tramos_sin_cobertura: TramoSinCoberturaRuta[];
  centrales_a_sumar: CentralASumar[];
  supuestos: SupuestosIntercepcion;
  origen_datos: { calles: Origen; unidades: Origen; rutas: string };
  fuente: string;
}

// ─── Roles ───────────────────────────────────────────────────────────────────

/**
 * Roles que puede tomar una fuerza. Con arma posible (true o null) rigen los roles base
 * (Carabineros intercepta; la seguridad municipal sigue u observa). Sin arma, cualquier fuerza
 * puede además cortar la ruta (interceptar).
 */
export function rolesPermitidos(fuerza: TipoFuerza, arma: boolean | null, p: Parametros = conParametros()): RolUnidad[] {
  const base = [...(p.roles_por_fuerza[fuerza] ?? [])];
  if (arma === false && !base.includes("interceptar")) base.unshift("interceptar");
  return base;
}

export function comunaDeUnidadMotor(u: UnidadMotor): CodigoComuna | null {
  return u.comuna ?? comunaDeCentral(u.central) ?? comunaDe([u.lon, u.lat]);
}

// ─── Tiempos del auto sobre la ruta ──────────────────────────────────────────

/** Función metros → segundos del auto desde el inicio de la ruta. */
export function tiempoEnRuta(r: RutaIntercepcion, velocidad_kmh: number): (metros: number) => number {
  const linea = r.polilinea;
  const acumulado = [0];
  for (let i = 1; i < linea.length; i++) acumulado.push(acumulado[i - 1] + distanciaM(linea[i - 1], linea[i]));
  const largo = acumulado[acumulado.length - 1] ?? 0;
  const t = r.tiempos_s;
  if (t && t.length === linea.length && linea.length >= 2) {
    return (m) => {
      if (m <= 0) return t[0];
      if (m >= largo) return t[t.length - 1];
      let i = 1;
      while (i < acumulado.length - 1 && acumulado[i] < m) i++;
      const tramo = acumulado[i] - acumulado[i - 1];
      const f = tramo > 0 ? (m - acumulado[i - 1]) / tramo : 1;
      return t[i - 1] + (t[i] - t[i - 1]) * f;
    };
  }
  if (r.segundos !== undefined && largo > 0) return (m) => (r.segundos! * Math.max(0, Math.min(m, largo))) / largo;
  const v = velocidad_kmh / 3.6;
  return (m) => Math.max(0, Math.min(m, largo)) / v;
}

// ─── Puntos ──────────────────────────────────────────────────────────────────

/** Cruces con vías principales: puntos clave de la red troncal y accesos a autopista. */
export function crucesPrincipales(extra: CruceVia[] = []): CruceVia[] {
  return [
    ...extra,
    ...RED.nodos.map((n) => ({ nombre: n.nombre, coord: n.coord })),
    ...salidasCandidatas({ tipo: "autopista" }).map((s) => ({ nombre: s.nombre, coord: [s.lon, s.lat] })),
  ];
}

/**
 * Puntos de una ruta delante del auto: cada `paso_m` metros y en los cruces con vías
 * principales, dentro del horizonte de intercepción. Ordenados por distancia.
 */
export function puntosDeRuta(
  r: RutaIntercepcion,
  transcurrido_s: number,
  cruces: CruceVia[],
  reglas: ReglasIntercepcion,
  p: Parametros,
): PuntoRuta[] {
  const linea = r.polilinea;
  if (linea.length < 2) return [];
  const largo = largoM(linea);
  const tiempo = tiempoEnRuta(r, p.velocidad_auto_kmh);
  const crudos: { tipo: TipoPunto; nombre: string; coord: Coordenada; metros: number }[] = [];
  // Cruces sobre la ruta (también los del inicio: sirven para nombrar los puntos de tramo).
  const sobre: { nombre: string; punto: Coordenada; metros: number }[] = [];
  for (const c of cruces) {
    const q = proyectar(linea, c.coord);
    if (q.distancia > reglas.radio_cruce_m) continue;
    if (sobre.some((x) => x.nombre === c.nombre || Math.abs(x.metros - q.metros) < reglas.separacion_min_m / 2)) continue;
    sobre.push({ nombre: c.nombre, punto: q.punto, metros: q.metros });
  }
  sobre.sort((a, b) => a.metros - b.metros);
  for (const c of sobre) {
    if (c.metros < reglas.separacion_min_m / 2) continue;
    crudos.push({ tipo: "cruce", nombre: c.nombre, coord: redondearCoord(c.punto), metros: c.metros });
  }
  for (let m = reglas.paso_m; m < largo + reglas.paso_m / 3; m += reglas.paso_m) {
    const metros = Math.min(m, largo);
    if (crudos.some((x) => Math.abs(x.metros - metros) < reglas.separacion_min_m)) continue;
    const previo = [...sobre].reverse().find((x) => x.metros <= metros);
    const nombre = previo
      ? `${Math.round((metros - previo.metros) / 10) * 10} m después de ${previo.nombre}`
      : `${r.nombre ?? r.id}, km ${(metros / 1000).toFixed(1).replace(".", ",")}`;
    crudos.push({ tipo: "tramo", nombre, coord: redondearCoord(puntoALo(linea, metros)), metros });
  }
  // Comuna de cada punto según los tramos por comuna (sin saltos cuando la vía es el límite).
  const tramosComuna = tramosPorComuna(linea);
  const comunaEn = (m: number) => (tramosComuna.find((t) => m >= t.desde_m && m <= t.hasta_m) ?? tramosComuna[tramosComuna.length - 1])?.comuna ?? null;
  crudos.sort((a, b) => a.metros - b.metros || (a.nombre < b.nombre ? -1 : 1));
  const salida: PuntoRuta[] = [];
  for (const c of crudos) {
    const eta = tiempo(c.metros) - transcurrido_s;
    if (eta <= 0 || eta > p.horizonte_intercepcion_s) continue;
    salida.push({
      id: `${r.id}-p${String(salida.length + 1).padStart(2, "0")}`,
      ruta: r.id,
      tipo: c.tipo,
      nombre: c.nombre,
      lat: c.coord[1],
      lon: c.coord[0],
      metros: Math.round(c.metros),
      comuna: comunaEn(c.metros) ?? comunaDe(c.coord),
      eta_auto_s: Math.round(eta),
    });
  }
  return salida;
}

// ─── ETAs de las unidades ────────────────────────────────────────────────────

export interface EtasPuntos {
  /** unidad → (índice del destino → segundos en emergencia). */
  porUnidad: Map<string, { segundos: number; fuente: FuenteEta }[]>;
  con_matriz: number;
  total: number;
  avisos: string[];
}

/**
 * Segundos de cada unidad a cada destino. Una matriz por unidad (la fixture no depende de qué
 * otras unidades hay). Ya con el factor de emergencia. Sin matriz: línea recta × tortuosidad.
 */
export async function etasADestinos(
  cliente: ClienteRutas,
  unidades: UnidadMotor[],
  destinos: Coordenada[],
  p: Parametros,
  reglas: ReglasIntercepcion = REGLAS_INTERCEPCION,
): Promise<EtasPuntos> {
  const porUnidad = new Map<string, { segundos: number; fuente: FuenteEta }[]>();
  const avisos = new Set<string>();
  const todas = [...unidades].sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!destinos.length) return { porUnidad, con_matriz: 0, total: todas.length, avisos: [] };
  const v = reglas.velocidad_unidad_respaldo_kmh / 3.6;
  const rectas = (u: UnidadMotor) =>
    destinos.map((d) => ({ segundos: (distanciaM([u.lon, u.lat], d) * p.tortuosidad) / v, fuente: "linea_recta" as const }));
  // Las lejanas no piden matriz: línea recta, sin aviso (no es una falla del cliente de rutas).
  const conCalle = cercanasADestinos(todas, destinos, reglas.max_unidades_matriz ?? REGLAS_INTERCEPCION.max_unidades_matriz!, reglas.unidades_por_destino ?? REGLAS_INTERCEPCION.unidades_por_destino!);
  for (const u of todas) if (!conCalle.has(u.id)) porUnidad.set(u.id, rectas(u));
  const lista = todas.filter((u) => conCalle.has(u.id));
  // Mapbox pide al menos 2 elementos por matriz: con un destino se usa la ruta, y si el último
  // bloque quedaría de 1 × 1 se repite el primer destino (la columna extra se ignora).
  const porBloque = LIMITES_MAPBOX.matriz_coordenadas - 1;
  const pedidos = destinos.length > 1 && destinos.length % porBloque === 1 ? [...destinos, destinos[0]] : destinos;
  const respuestas = await Promise.all(
    lista.map(async (u): Promise<Respuesta<MatrizCalle>> => {
      if (pedidos.length > 1) return cliente.matriz([[u.lon, u.lat]], pedidos);
      const r = await cliente.ruta([u.lon, u.lat], destinos[0]);
      return r.ok ? { ok: true, proveedor: r.proveedor, fuente: r.fuente, claves: r.claves, segundos: [[r.segundos]], metros: [[r.metros]] } : r;
    }),
  );
  let conMatriz = 0;
  respuestas.forEach((r, k) => {
    const u = lista[k];
    const recta = (j: number) => ({ segundos: (distanciaM([u.lon, u.lat], destinos[j]) * p.tortuosidad) / v, fuente: "linea_recta" as const });
    if (!r.ok) {
      avisos.add(
        r.codigo === "sin_fixture"
          ? `Sin matriz de rutas para algunas unidades: su ETA es línea recta × ${p.tortuosidad} a ${reglas.velocidad_unidad_respaldo_kmh} km/h.`
          : r.mensaje,
      );
      porUnidad.set(u.id, destinos.map((_, j) => recta(j)));
      return;
    }
    conMatriz += 1;
    porUnidad.set(
      u.id,
      r.segundos[0].slice(0, destinos.length).map((s, j) => (s !== null && s >= 0 ? { segundos: s * p.factor_unidad_emergencia, fuente: "matriz" as const } : recta(j))),
    );
  });
  return { porUnidad, con_matriz: conMatriz, total: todas.length, avisos: [...avisos] };
}

/**
 * Las unidades que piden ETA por calle: las `por_destino` más cercanas en línea recta a cada
 * destino y, hasta `max`, las más cercanas a cualquiera de ellos. Con `max` o menos unidades,
 * todas. Determinista: empata por id.
 */
export function cercanasADestinos(unidades: readonly UnidadMotor[], destinos: readonly Coordenada[], max: number, por_destino: number): Set<string> {
  if (unidades.length <= max || !destinos.length) return new Set(unidades.map((u) => u.id));
  const minima = new Map(unidades.map((u) => [u.id, Math.min(...destinos.map((d) => distanciaM([u.lon, u.lat], d)))]));
  const porCercania = [...unidades].sort((a, b) => minima.get(a.id)! - minima.get(b.id)! || (a.id < b.id ? -1 : 1));
  const elegidas = new Set<string>();
  for (const d of destinos) {
    [...unidades]
      .sort((a, b) => distanciaM([a.lon, a.lat], d) - distanciaM([b.lon, b.lat], d) || (a.id < b.id ? -1 : 1))
      .slice(0, por_destino)
      .forEach((u) => elegidas.add(u.id));
  }
  // Tope: si las de cada destino superan `max`, quedan las más cercanas; si faltan, se completa.
  const salida = new Set(porCercania.filter((u) => elegidas.has(u.id)).slice(0, max).map((u) => u.id));
  for (const u of porCercania) {
    if (salida.size >= max) break;
    salida.add(u.id);
  }
  return salida;
}

// ─── Intercepción ────────────────────────────────────────────────────────────

const ACCION: Record<RolUnidad, AccionIntercepcion> = {
  interceptar: "cortar_ruta",
  seguir: "seguir",
  observar: "observar",
  cubrir: "observar",
};

interface Opcion {
  u: UnidadMotor;
  pt: PuntoRuta;
  eta: number;
  fuente: FuenteEta;
  margen: number;
}

const porId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Puntos de intercepción, margen por unidad, propuestas por rol, tramos sin cobertura y
 * centrales a sumar. Determinista: mismo escenario y misma hora, mismo resultado.
 */
export async function intercepcion(
  rutas: RutaIntercepcion[],
  unidades: UnidadMotor[],
  o: OpcionesIntercepcion,
): Promise<ResultadoIntercepcion> {
  const p = conParametros(o.parametros);
  const reglas: ReglasIntercepcion = { ...REGLAS_INTERCEPCION, ...o.reglas };
  const arma_posible = o.arma !== false;
  const avisos: string[] = [];

  // 1. Puntos.
  const elegibles = [...rutas]
    .filter((r) => r.probabilidad > reglas.prob_min_ruta && r.polilinea.length >= 2)
    .sort((a, b) => b.probabilidad - a.probabilidad || (a.id < b.id ? -1 : 1));
  if (rutas.length && !elegibles.length) avisos.push(`Ninguna ruta supera ${Math.round(reglas.prob_min_ruta * 100)} %: no hay puntos.`);
  const cruces = crucesPrincipales(o.cruces);
  const puntos = elegibles.flatMap((r) => puntosDeRuta(r, o.transcurrido_s, cruces, reglas, p));
  if (elegibles.some((r) => !r.tiempos_s && r.segundos === undefined)) {
    avisos.push(`Rutas sin tiempos: el auto va a ${p.velocidad_auto_kmh} km/h.`);
  }

  // 2. ETAs: una matriz por unidad disponible contra los puntos (sin repetir coordenadas).
  const disponibles = unidades.filter((u) => u.estado === "disponible").sort(porId);
  const claves = [...new Set(puntos.map((x) => `${x.lon},${x.lat}`))];
  const destinos = claves.map((k) => k.split(",").map(Number));
  const indice = new Map(claves.map((k, i) => [k, i]));
  const etas = await etasADestinos(o.cliente, disponibles, destinos, p, reglas);
  avisos.push(...etas.avisos);

  // 3. Márgenes positivos.
  const opciones: Opcion[] = [];
  for (const u of disponibles) {
    const fila = etas.porUnidad.get(u.id);
    if (!fila) continue;
    for (const pt of puntos) {
      const e = fila[indice.get(`${pt.lon},${pt.lat}`)!];
      const margen = pt.eta_auto_s - e.segundos;
      if (margen > reglas.margen_min_s) opciones.push({ u, pt, eta: e.segundos, fuente: e.fuente, margen });
    }
  }
  const margenes: MargenUnidad[] = opciones.map((x) => ({
    unidad: x.u.id,
    punto: x.pt.id,
    eta_unidad_s: Math.round(x.eta),
    eta_auto_s: x.pt.eta_auto_s,
    margen_s: Math.round(x.margen),
    eta_fuente: x.fuente,
  }));

  // 4. Roles. Cada unidad una vez. La seguridad municipal actúa solo en su comuna.
  const puede = (u: UnidadMotor, rol: RolUnidad) => rolesPermitidos(u.fuerza, o.arma, p).includes(rol);
  const enSuComuna = (u: UnidadMotor, pt: PuntoRuta) => u.fuerza !== "seguridad_municipal" || comunaDeUnidadMotor(u) === pt.comuna;
  const usadas = new Set<string>();
  const propuestas: PropuestaIntercepcion[] = [];
  const principal = elegibles[0];
  const comunaActual = o.comuna_actual ?? (principal ? comunaDe(principal.polilinea[0]) : null);

  /** El primer punto con holgura; si no hay, el de mayor margen. */
  const mejorPunto = (lista: Opcion[]) => {
    const orden = [...lista].sort((a, b) => a.pt.eta_auto_s - b.pt.eta_auto_s || b.margen - a.margen || (a.pt.id < b.pt.id ? -1 : 1));
    return orden.find((x) => x.margen >= reglas.margen_holgura_s) ?? [...lista].sort((a, b) => b.margen - a.margen || (a.pt.id < b.pt.id ? -1 : 1))[0];
  };
  /** Entre unidades: la que actúa antes (punto más temprano), luego más margen. */
  const mejorUnidad = (lista: Opcion[]) => {
    const porUnidad = new Map<string, Opcion[]>();
    for (const x of lista) porUnidad.set(x.u.id, [...(porUnidad.get(x.u.id) ?? []), x]);
    const mejores = [...porUnidad.values()].map(mejorPunto).filter(Boolean);
    const holgadas = mejores.filter((x) => x.margen >= reglas.margen_holgura_s);
    const pool = holgadas.length ? holgadas : mejores;
    return pool.sort((a, b) => a.pt.eta_auto_s - b.pt.eta_auto_s || b.margen - a.margen || porId(a.u, b.u))[0] ?? null;
  };

  const proponer = (x: Opcion, rol: RolUnidad, r: RutaIntercepcion) => {
    usadas.add(x.u.id);
    propuestas.push({
      id: `int-${o.incidente_id}-${x.u.id}`,
      incidente_id: o.incidente_id,
      unidad: x.u.id,
      fuerza: x.u.fuerza,
      fuerza_nombre: nombreFuerza(x.u.fuerza),
      central: x.u.central,
      rol,
      accion: ACCION[rol],
      punto: { id: x.pt.id, nombre: x.pt.nombre, lat: x.pt.lat, lon: x.pt.lon, ruta: x.pt.ruta, comuna: x.pt.comuna, tipo: x.pt.tipo },
      eta_unidad_s: Math.round(x.eta),
      eta_auto_s: x.pt.eta_auto_s,
      margen_s: Math.round(x.margen),
      eta_fuente: x.fuente,
      motivo: motivo(x, rol, r, arma_posible),
      requiere_aprobacion: true,
      simulada: x.u.simulada,
    });
  };

  // 4a. Cortar: una unidad por ruta.
  for (const r of elegibles) {
    const x = mejorUnidad(opciones.filter((y) => y.pt.ruta === r.id && !usadas.has(y.u.id) && puede(y.u, "interceptar") && enSuComuna(y.u, y.pt)));
    if (x) proponer(x, "interceptar", r);
  }
  // 4b. Seguir a distancia por la ruta principal: la municipal que llega antes a un punto de su
  //     comuna (primero la comuna donde está el auto).
  if (principal) {
    const lista = opciones.filter(
      (y) => y.pt.ruta === principal.id && !usadas.has(y.u.id) && puede(y.u, "seguir") && y.u.fuerza === "seguridad_municipal" && enSuComuna(y.u, y.pt),
    );
    const x = [...lista].sort(
      (a, b) =>
        Number(a.pt.comuna !== comunaActual) - Number(b.pt.comuna !== comunaActual) ||
        Number(a.margen < reglas.margen_holgura_s) - Number(b.margen < reglas.margen_holgura_s) ||
        a.eta - b.eta ||
        a.pt.eta_auto_s - b.pt.eta_auto_s ||
        porId(a.u, b.u),
    )[0];
    if (x) proponer(x, "seguir", principal);
  }
  // 4c. Observar: en cada comuna de cada ruta, una municipal de esa comuna.
  for (const r of elegibles) {
    const comunas = [...new Set(puntos.filter((x) => x.ruta === r.id && x.comuna).map((x) => x.comuna!))];
    for (const comuna of comunas) {
      if (propuestas.some((x) => x.punto.ruta === r.id && x.punto.comuna === comuna && x.fuerza === "seguridad_municipal")) continue;
      const x = mejorUnidad(
        opciones.filter((y) => y.pt.ruta === r.id && y.pt.comuna === comuna && !usadas.has(y.u.id) && puede(y.u, "observar") && enSuComuna(y.u, y.pt)),
      );
      if (x) proponer(x, "observar", r);
    }
  }

  // 5. Tramos sin cobertura: puntos seguidos donde ninguna unidad elegible llega antes.
  const cubierto = new Set(opciones.filter((y) => enSuComuna(y.u, y.pt) && rolesPermitidos(y.u.fuerza, o.arma, p).length > 0).map((y) => y.pt.id));
  const tramos_sin_cobertura: TramoSinCoberturaRuta[] = [];
  for (const r of elegibles) {
    const lista = puntos.filter((x) => x.ruta === r.id);
    const largo = largoM(r.polilinea);
    let grupo: PuntoRuta[] = [];
    const cerrar = () => {
      if (!grupo.length) return;
      const desde = Math.max(0, grupo[0].metros - reglas.paso_m / 2);
      const hasta = Math.min(largo, grupo[grupo.length - 1].metros + reglas.paso_m / 2);
      const comunas = [...new Set(grupo.map((x) => x.comuna))];
      for (const comuna of comunas) {
        const g = grupo.filter((x) => x.comuna === comuna);
        const d = comunas.length > 1 ? Math.max(desde, g[0].metros - reglas.paso_m / 2) : desde;
        const h = comunas.length > 1 ? Math.min(hasta, g[g.length - 1].metros + reglas.paso_m / 2) : hasta;
        tramos_sin_cobertura.push({
          incidente_id: o.incidente_id,
          ruta: r.id,
          principal: r === principal,
          comuna,
          central: comuna ? idCentralMunicipal(comuna) : null,
          tramo: recortar(r.polilinea, d, h).map(redondearCoord),
          desde_m: Math.round(d),
          hasta_m: Math.round(h),
          eta_auto_desde_s: g[0].eta_auto_s,
          eta_auto_hasta_s: g[g.length - 1].eta_auto_s,
          motivo: `Ninguna unidad llega antes que el auto entre ${g[0].nombre} y ${g[g.length - 1].nombre}${
            comuna ? ` (${nombreComuna(comuna)})` : ""
          }.`,
        });
      }
      grupo = [];
    };
    for (const x of lista) {
      if (cubierto.has(x.id)) cerrar();
      else grupo.push(x);
    }
    cerrar();
  }

  // 6. Centrales a sumar (D19).
  const centrales_a_sumar = principal
    ? centralesPorRutas(
        elegibles.map((r) => ({
          id: r.id,
          probabilidad: r.probabilidad,
          camino: { geometria: r.polilinea, tiempo_s: tiempoEnRuta(r, p.velocidad_auto_kmh)(largoM(r.polilinea)) },
        })),
        { origen: principal.polilinea[0], transcurrido_s: o.transcurrido_s, arma: o.arma, parametros: p },
      ).centrales
    : o.arma === true && p.sumar_central.carabineros_si_arma
      ? [{ central: "carabineros", motivo: "Hay un arma: se suma Carabineros (regla D19)." }]
      : [];

  const roles = Object.fromEntries(
    (["carabineros", "seguridad_municipal", "pdi"] as TipoFuerza[]).map((f) => [f, rolesPermitidos(f, o.arma, p)]),
  ) as Record<TipoFuerza, RolUnidad[]>;
  if (etas.total && etas.con_matriz < etas.total) avisos.push(`${etas.con_matriz} de ${etas.total} unidades con ETA de la matriz de rutas.`);
  return {
    puntos,
    margenes,
    propuestas,
    tramos_sin_cobertura,
    centrales_a_sumar,
    supuestos: {
      ...reglas,
      arma_posible,
      roles,
      factor_unidad_emergencia: p.factor_unidad_emergencia,
      velocidad_auto_kmh: p.velocidad_auto_kmh,
      sumar_central: p.sumar_central,
      horizonte_s: p.horizonte_intercepcion_s,
      etas_con_matriz: etas.con_matriz,
      etas_total: etas.total,
      proveedor_rutas: o.cliente.proveedor,
      fuente_tiempos: etas.con_matriz ? FUENTE_RUTAS : `línea recta × ${p.tortuosidad} (respaldo)`,
      avisos: [...new Set(avisos)],
    },
    origen_datos: {
      calles: "real",
      unidades: unidades.some((u) => u.simulada) ? "simulado" : "real",
      rutas: "calculadas por el motor (no son una certeza)",
    },
    fuente: FUENTE_RUTAS,
  };
}

function motivo(x: Opcion, rol: RolUnidad, r: RutaIntercepcion, arma_posible: boolean): string {
  const ruta = r.probabilidad < 1 ? `${r.nombre ?? r.id} (${Math.round(r.probabilidad * 100)} %)` : (r.nombre ?? r.id);
  const tiempos = `${x.u.id} llega a ${x.pt.nombre} en ${formatoTiempo(x.eta)}; el auto, en ${formatoTiempo(x.pt.eta_auto_s)} (margen ${formatoTiempo(x.margen)}).`;
  switch (rol) {
    case "interceptar":
      return x.u.fuerza === "carabineros"
        ? `${tiempos} Corta la ruta ${ruta}. Carabineros intercepta, sin límite comunal.`
        : `${tiempos} Corta la ruta ${ruta}. Sin arma: cualquier fuerza puede cortar.`;
    case "seguir":
      return `${tiempos} Sigue a distancia por ${ruta}, observa y reporta.${arma_posible ? " Arma posible: sin interceptar." : ""}`;
    default:
      return `${tiempos} Observa y reporta el paso del auto en ${nombreComuna(x.pt.comuna)} (${ruta}).${arma_posible ? " Arma posible: sin interceptar." : ""}`;
  }
}
