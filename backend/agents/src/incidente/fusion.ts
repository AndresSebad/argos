// Fusión de datos en el Incidente: lo que aporta cada señal o hallazgo, con su procedencia.
// Dueño: incidente. Puro: sin bindings, se prueba en Node (test/incidente*.test.ts).
//
// Reglas de fusión (cada dato guarda qué señales y hallazgos lo respaldan):
// - tipo: el primero que llega se queda. Una señal que dice lo mismo suma procedencia.
// - gravedad: la más alta.
// - arma: "sí" gana. "No" solo llena un dato vacío.
// - vehículo: se llenan los campos vacíos; no se pisa un dato que ya existe.
// - huida: la más reciente manda (los campos nuevos pisan a los viejos).
// - comuna_actual: la de la señal más reciente que trae comuna.

import { confianzaIncidente } from "../autonomia";
import { CONFIG } from "../config";
import type {
  CampoIncidente,
  CodigoComuna,
  DatosAbrirIncidente,
  Gravedad,
  Hallazgo,
  Huida,
  Incidente,
  Procedencia,
  Senal,
  TipoIncidente,
  Vehiculo,
} from "../contrato";
import { TIPOS_INCIDENTE } from "../contrato";

/** Lo que una señal o un hallazgo aporta al incidente. Null: no dice nada de ese dato. */
export interface Aporte {
  tipo: TipoIncidente | null;
  gravedad: Gravedad | null;
  arma: boolean | null;
  vehiculo: Vehiculo | null;
  huida: Huida | null;
  comuna: CodigoComuna | null;
}

const APORTE_VACIO: Aporte = { tipo: null, gravedad: null, arma: null, vehiculo: null, huida: null, comuna: null };

/**
 * Arma según una señal. El dato extraído por el LLM manda. Si no hay, se usa Jev:
 * P(arma) >= CONFIG.autonomia.aviso_arma (D16: 0,8) cuenta como "sí".
 * Una P baja no prueba que no haya arma: queda null.
 */
export function armaDeSenal(senal: Senal): boolean | null {
  if (senal.datos?.arma != null) return senal.datos.arma;
  const p = senal.clasificacion?.arma_p;
  if (p != null && p >= CONFIG.autonomia.aviso_arma) return true;
  return null;
}

/** Lo que aporta una señal. */
export function aporteDeSenal(senal: Senal): Aporte {
  return {
    tipo: senal.datos?.tipo ?? senal.clasificacion?.tipo ?? null,
    gravedad: senal.clasificacion?.gravedad ?? null,
    arma: armaDeSenal(senal),
    vehiculo: vehiculoConDatos(senal.datos?.vehiculo ?? null),
    huida: huidaConDatos(senal.datos?.huida ?? null),
    comuna: senal.comuna,
  };
}

/**
 * Lo que aporta un hallazgo. Solo los hallazgos de tipo "dato" o "senal" cambian el
 * incidente; una contradicción, una pregunta o un descarte quedan en el expediente y nada más.
 */
export function aporteDeHallazgo(h: Hallazgo): Aporte {
  if (h.tipo !== "dato" && h.tipo !== "senal") return APORTE_VACIO;
  const d = h.datos ?? {};
  return {
    tipo: esTipo(d.tipo) ? d.tipo : null,
    gravedad: esGravedad(d.gravedad) ? d.gravedad : null,
    arma: typeof d.arma === "boolean" ? d.arma : null,
    vehiculo: vehiculoConDatos(comoVehiculo(d.vehiculo)),
    huida: huidaConDatos(comoHuida(d.huida)),
    comuna: typeof d.comuna === "string" && d.comuna.length > 0 ? d.comuna : null,
  };
}

/**
 * Aplica un aporte al incidente y suma `ref` (ID de señal o hallazgo) a la procedencia de cada
 * dato que respalda. No cambia version ni actualizado_en: eso lo hace quien llama.
 */
export function fusionarAporte(inc: Incidente, aporte: Aporte, ref: string): Incidente {
  const salida: Incidente = { ...inc, procedencia: { ...inc.procedencia } };

  if (aporte.tipo) {
    if (salida.tipo === null) salida.tipo = aporte.tipo;
    if (salida.tipo === aporte.tipo) sumarProcedencia(salida.procedencia, "tipo", ref);
  }

  if (aporte.gravedad) {
    if (salida.gravedad === null || aporte.gravedad > salida.gravedad) salida.gravedad = aporte.gravedad;
    if (salida.gravedad === aporte.gravedad) sumarProcedencia(salida.procedencia, "gravedad", ref);
  }

  if (aporte.arma !== null) {
    if (aporte.arma === true) salida.arma = true;
    else if (salida.arma === null) salida.arma = false;
    if (salida.arma === aporte.arma) sumarProcedencia(salida.procedencia, "arma", ref);
  }

  if (aporte.vehiculo) {
    salida.vehiculo = llenarVehiculo(salida.vehiculo, aporte.vehiculo);
    sumarProcedencia(salida.procedencia, "vehiculo", ref);
  }

  if (aporte.huida) {
    salida.huida = actualizarHuida(salida.huida, aporte.huida);
    sumarProcedencia(salida.procedencia, "huida", ref);
  }

  if (aporte.comuna) {
    salida.comuna_actual = aporte.comuna;
    sumarProcedencia(salida.procedencia, "comuna_actual", ref);
  }

  return salida;
}

/** Une una señal al incidente: suma su ID (una vez) y lo que aporta. */
export function fusionarSenal(inc: Incidente, senal: Senal): Incidente {
  const base = inc.senales.includes(senal.id) ? inc : { ...inc, senales: [...inc.senales, senal.id] };
  return { ...fusionarAporte(base, aporteDeSenal(senal), senal.id), simulada: inc.simulada || senal.simulada };
}

/** Cuántas `fuente_raiz` distintas hay entre las señales del incidente (eco de fuente). */
export function contarFuentes(idsIncidente: readonly string[], senales: readonly Senal[]): number {
  const ids = new Set(idsIncidente);
  return new Set(senales.filter((s) => ids.has(s.id)).map((s) => s.fuente_raiz)).size;
}

/**
 * Arma el Incidente al abrirlo. Jev ya clasificó (tipo con Choice, gravedad con Score) y el
 * orquestador lo pasa en `datos.clasificacion`. Luego se funde cada señal.
 */
export function crearIncidente(datos: DatosAbrirIncidente, t: string): Incidente {
  const c = datos.clasificacion;
  const idsSenales = datos.senales.map((s) => s.id);
  const armaJev = c.arma_p != null && c.arma_p >= CONFIG.autonomia.aviso_arma ? true : null;

  let inc: Incidente = {
    id: datos.id,
    version: 1,
    estado: "abierto",
    tipo: c.tipo,
    gravedad: c.gravedad,
    prioridad: c.prioridad,
    arma: armaJev,
    vehiculo: null,
    huida: null,
    comuna_actual: null,
    ruta_probable: null,
    senales: [],
    procedencia: {
      tipo: [...idsSenales],
      gravedad: [...idsSenales],
      ...(armaJev ? { arma: [...idsSenales] } : {}),
    },
    centrales: [],
    origen: datos.senales.some((s) => s.puerta === "llamada") ? "llamada" : "monitoreo",
    fuentes_independientes: 0,
    abierto_en: t,
    actualizado_en: t,
    cerrado_en: null,
    playbook_id: null,
    simulada: datos.senales.some((s) => s.simulada),
  };
  for (const s of datos.senales) inc = fusionarSenal(inc, s);
  inc.fuentes_independientes = contarFuentes(inc.senales, datos.senales);
  inc.confianza = confianzaIncidente(inc.senales, datos.senales);
  return inc;
}

// ─── Auxiliares ──────────────────────────────────────────────────────────────

function sumarProcedencia(p: Procedencia, campo: CampoIncidente, ref: string): void {
  const actual = p[campo] ?? [];
  if (!actual.includes(ref)) p[campo] = [...actual, ref];
}

function llenarVehiculo(actual: Vehiculo | null, nuevo: Vehiculo): Vehiculo {
  if (!actual) return { ...nuevo };
  return {
    marca_modelo: actual.marca_modelo ?? nuevo.marca_modelo,
    color: actual.color ?? nuevo.color,
    patente: actual.patente ?? nuevo.patente,
    descripcion: actual.descripcion ?? nuevo.descripcion,
  };
}

function actualizarHuida(actual: Huida | null, nueva: Huida): Huida {
  if (!actual) return { ...nueva };
  return {
    direccion: nueva.direccion !== "desconocido" ? nueva.direccion : actual.direccion,
    punto: nueva.punto ?? actual.punto,
    lat: nueva.lat ?? actual.lat,
    lon: nueva.lon ?? actual.lon,
    hora: nueva.hora ?? actual.hora,
  };
}

/** Null si el vehículo no trae ningún dato. */
function vehiculoConDatos(v: Vehiculo | null): Vehiculo | null {
  if (!v) return null;
  return v.marca_modelo || v.color || v.patente || v.descripcion ? v : null;
}

/** Null si la huida no trae ningún dato útil. */
function huidaConDatos(h: Huida | null): Huida | null {
  if (!h) return null;
  return h.direccion !== "desconocido" || h.punto || h.lat != null || h.hora ? h : null;
}

function esTipo(x: unknown): x is TipoIncidente {
  return typeof x === "string" && (TIPOS_INCIDENTE as readonly string[]).includes(x);
}

function esGravedad(x: unknown): x is Gravedad {
  return x === 1 || x === 2 || x === 3 || x === 4 || x === 5;
}

function texto(x: unknown): string | null {
  return typeof x === "string" && x.length > 0 ? x : null;
}

function numero(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function comoVehiculo(x: unknown): Vehiculo | null {
  if (!x || typeof x !== "object") return null;
  const v = x as Record<string, unknown>;
  return {
    marca_modelo: texto(v.marca_modelo),
    color: texto(v.color),
    patente: texto(v.patente),
    descripcion: texto(v.descripcion),
  };
}

const DIRECCIONES: readonly Huida["direccion"][] = [
  "norte",
  "sur",
  "oriente",
  "poniente",
  "nororiente",
  "norponiente",
  "suroriente",
  "surponiente",
  "desconocido",
];

function comoHuida(x: unknown): Huida | null {
  if (!x || typeof x !== "object") return null;
  const h = x as Record<string, unknown>;
  const direccion = DIRECCIONES.includes(h.direccion as Huida["direccion"])
    ? (h.direccion as Huida["direccion"])
    : "desconocido";
  return { direccion, punto: texto(h.punto), lat: numero(h.lat), lon: numero(h.lon), hora: texto(h.hora) };
}
