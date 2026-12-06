// Extracción por reglas (regex) de la transcripción de una llamada. Dueño: central.
//
// Es el respaldo del LLM: sirve en replay sin caché, cuando el LLM falla o cuando se agota el
// presupuesto. Solo toma lo que se dice de forma explícita. No inventa: si un dato no aparece,
// queda null y su nombre va en `incertidumbre`.
//
// Regla de correcciones: vale lo último que se dijo. Si el denunciante dice "dos personas" y
// luego "no, son tres personas", queda "tres". Una mención negada ("no gris claro") no cuenta.
//
// Puro: sin bindings ni red. Se prueba en Node.

import type { DatosExtraidos, DireccionHuida, Huida, TipoIncidente, Vehiculo } from "../contrato";

// ─── Texto ───────────────────────────────────────────────────────────────────

/**
 * Minúsculas y sin tildes. Conserva el largo del texto en NFC, así una posición en el texto
 * plegado sirve también en el original.
 */
export function plegar(texto: string): string {
  return texto
    .normalize("NFC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

const RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/g;
const TELEFONO = /(?:\+?56[\s-]?)?(?:9[\s-]?\d{4}[\s-]?\d{4}|2[\s-]?\d{4}[\s-]?\d{4})\b/g;
const CORREO = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

/** Frases con las que alguien dice su nombre. Después de "soy" o "habla" solo cuenta un nombre con mayúscula. */
const PRESENTACION = /\b(me llamo|mi nombre es|soy|le habla|habla)(\s+)([^.,;:!?\n]*)/giu;
const SIEMPRE_NOMBRE = new Set(["me llamo", "mi nombre es"]);
/** Palabras que cortan el nombre: lo que sigue ya no es parte de él. */
const FIN_NOMBRE = new Set([
  "y", "e", "o", "vivo", "estoy", "de", "del", "desde", "en", "que", "me", "le", "les", "nos", "acaban",
  "acabo", "la", "el", "los", "las", "un", "una", "vecino", "vecina", "con", "por", "para", "aqui", "aca",
  "necesito", "llamo", "quiero", "tengo", "hay", "a", "al",
]);
const MAX_PALABRAS_NOMBRE = 3;

/** Primera letra mayúscula (un nombre propio en la transcripción). */
function conMayuscula(palabra: string): boolean {
  const primera = palabra.charAt(0);
  return primera !== primera.toLowerCase() && primera === primera.toUpperCase();
}

/**
 * Quita el nombre que alguien dice al presentarse ("me llamo X", "mi nombre es X", "soy X",
 * "le habla X"). Lo cambia por "[nombre omitido]". Después de "soy" o "habla" solo si la palabra
 * empieza con mayúscula ("soy vecino" no es un nombre).
 */
export function quitarNombres(texto: string): string {
  return texto.replace(PRESENTACION, (todo, frase: string, espacio: string, resto: string) => {
    const palabras = resto.split(/(\s+)/);
    const siempre = SIEMPRE_NOMBRE.has(frase.toLowerCase());
    let tomadas = 0;
    let fin = 0;
    for (let i = 0; i < palabras.length; i++) {
      const p = palabras[i];
      if (/^\s+$/.test(p) || p === "") continue;
      const plegada = plegar(p).replace(/[^a-z]/g, "");
      if (FIN_NOMBRE.has(plegada) || tomadas >= MAX_PALABRAS_NOMBRE) break;
      if (!siempre && !conMayuscula(p)) break;
      tomadas += 1;
      fin = i + 1;
    }
    if (tomadas === 0) return todo;
    return `${frase}${espacio}[nombre omitido]${palabras.slice(fin).join("")}`;
  });
}

/**
 * Quita RUT, teléfonos, correos y el nombre de quien se presenta. El foco es territorial: no
 * guardamos datos de privados.
 */
export function sanear(texto: string): string {
  return quitarNombres(
    texto
      .normalize("NFC")
      .replace(RUT, "[RUT omitido]")
      .replace(TELEFONO, "[teléfono omitido]")
      .replace(CORREO, "[correo omitido]"),
  );
}

interface Coincidencia {
  /** Índice global en el texto unido. */
  inicio: number;
  fin: number;
  /** Índice del segmento. */
  segmento: number;
  grupos: (string | undefined)[];
  /** El texto coincidente en el original (con mayúsculas y tildes). */
  original: string;
}

/** Los segmentos unidos y plegados, con sus límites. */
interface Corpus {
  original: string;
  plegado: string;
  /** Inicio de cada segmento en el texto unido. */
  inicios: number[];
}

function armarCorpus(segmentos: readonly string[]): Corpus {
  const partes = segmentos.map((s) => s.normalize("NFC"));
  const inicios: number[] = [];
  let original = "";
  for (const p of partes) {
    inicios.push(original.length);
    original += `${p}\n`;
  }
  return { original, plegado: plegar(original), inicios };
}

function segmentoDe(corpus: Corpus, indice: number): number {
  let s = 0;
  for (let i = 0; i < corpus.inicios.length; i++) if (corpus.inicios[i] <= indice) s = i;
  return s;
}

/** Todas las coincidencias de `patron` sobre el texto plegado (o el original si `enOriginal`). */
function buscar(corpus: Corpus, patron: RegExp, enOriginal = false): Coincidencia[] {
  const flags = patron.flags.includes("g") ? patron.flags : `${patron.flags}g`;
  const re = new RegExp(patron.source, flags);
  const texto = enOriginal ? corpus.original : corpus.plegado;
  const salida: Coincidencia[] = [];
  for (const m of texto.matchAll(re)) {
    const inicio = m.index ?? 0;
    const fin = inicio + m[0].length;
    salida.push({
      inicio,
      fin,
      segmento: segmentoDe(corpus, inicio),
      grupos: m.slice(1),
      original: corpus.original.slice(inicio, fin),
    });
  }
  return salida;
}

/** true si la mención viene negada ("no gris claro", "no dos"). */
function negada(corpus: Corpus, c: Coincidencia): boolean {
  const antes = corpus.plegado.slice(Math.max(0, c.inicio - 12), c.inicio);
  return /\bno\s+(?:es\s+|era\s+|son\s+|eran\s+)?$/.test(antes) || /\bno se si\s+[a-z]*\s*$/.test(antes);
}

function ultima<T>(lista: readonly T[]): T | null {
  return lista.length > 0 ? lista[lista.length - 1] : null;
}

function solapan(a: Coincidencia, b: Coincidencia): boolean {
  return a.inicio < b.fin && b.inicio < a.fin;
}

function limpiarLugar(texto: string): string {
  return texto.replace(/[\s.,;:]+$/g, "").replace(/\s+/g, " ").trim();
}

// ─── Tipo ────────────────────────────────────────────────────────────────────

/** Patrones por tipo, en orden de prioridad: el primero que aparece gana. */
const PATRONES_TIPO: readonly [TipoIncidente, RegExp][] = [
  ["secuestro", /\bsecuestr\w*/],
  ["disparos", /\b(?:disparos?|dispararon|balazos?|baleo|balacera|tiros|balearon)\b/],
  [
    "robo_vehiculo",
    /\b(?:portonazo|encerrona|(?:robaron|robo|se llevaron|llevaron|quitaron)\s+(?:el|la|mi|su|un|una)?\s*(?:auto|camioneta|vehiculo|carro|moto))\b/,
  ],
  [
    "robo_telefono",
    /\b(?:lanzazo|(?:robaron|robo|quitaron|sacaron|arrebataron)\s+(?:el|mi|su|un)?\s*(?:celular|telefono))\b/,
  ],
  [
    "nino_perdido",
    /\b(?:(?:nino|nina|hijo|hija|guagua)\s+(?:perdid[oa]|extraviad[oa])|se (?:me )?perdio (?:mi|el|la|un|una)\s+(?:nino|nina|hijo|hija))\b/,
  ],
  ["robo_sin_urgencia", /\b(?:robo|robaron|asalto|asaltaron|hurto|turbazo)\b/],
];

function extraerTipo(corpus: Corpus): TipoIncidente | null {
  for (const [tipo, patron] of PATRONES_TIPO) {
    if (buscar(corpus, patron).some((c) => !negada(corpus, c))) return tipo;
  }
  return null;
}

// ─── Arma ────────────────────────────────────────────────────────────────────

const ARMA_SI =
  /\b(?:armas?|pistolas?|revolver|escopeta|cuchillos?|navaja|fusil|armad[oa]s?|balazos?|disparos?|dispararon)\b/;
const ARMA_NO =
  /\b(?:sin armas?|no (?:vi|vio|tenian|tenia|andaban con|llevaban|portaban|habia)\s+(?:ningun\s+|ninguna\s+|un\s+|una\s+)?armas?|desarmad[oa]s?)\b/;

function extraerArma(corpus: Corpus): boolean | null {
  const no = buscar(corpus, ARMA_NO).map((c) => ({ c, valor: false }));
  const si = buscar(corpus, ARMA_SI)
    .filter((c) => !no.some((n) => solapan(n.c, c)) && !negada(corpus, c))
    .map((c) => ({ c, valor: true }));
  const todas = [...no, ...si].sort((a, b) => a.c.inicio - b.c.inicio);
  return ultima(todas)?.valor ?? null;
}

// ─── Vehículo ────────────────────────────────────────────────────────────────

const SUSTANTIVO_VEHICULO =
  /\b(auto|camioneta|vehiculo|carro|moto|motocicleta|jeep|furgon|sedan|station|suv|taxi|colectivo|van)\b/;
const MARCAS =
  "toyota|nissan|hyundai|kia|chevrolet|suzuki|mazda|peugeot|mitsubishi|ford|volkswagen|subaru|honda|bmw|audi|mercedes|chery|mg|jeep|renault|citroen|great wall|jac|changan|fiat|volvo|tesla|byd";
const MARCA = new RegExp(`\\b(${MARCAS})(?:\\s+([a-z0-9-]{2,}))?\\b`);
const NO_MODELO = new RegExp(
  `^(?:gris|blanc[oa]|negr[oa]|roj[oa]|azul|con|de|el|la|y|que|se|al|hacia|en|por|${MARCAS})$`,
);
const COLOR =
  /\b(gris|blanc[oa]|negr[oa]|roj[oa]|azul|platead[oa]|plata|verde|amarill[oa]|cafe|beige|burdeo|dorad[oa]|naranj[oa]|morad[oa]|celeste)(?:\s+(oscur[oa]|clar[oa]|metalic[oa]))?\b/;
/** Patente chilena: BBBB12 o AB1234. En mayúsculas, o después de la palabra "patente". */
const PATENTE_MAYUS = /\b([A-Z]{4}|[A-Z]{2}[\s.-]?[A-Z]{2})[\s.-]?(\d{2})\b|\b([A-Z]{2})[\s.-]?(\d{2})[\s.-]?(\d{2})\b/;
const PATENTE_DICHA = /\bpatente\s+(?:es\s+)?([a-z]{2}[\s.-]?[a-z]{2}[\s.-]?\d{2}|[a-z]{2}[\s.-]?\d{2}[\s.-]?\d{2})\b/;

function normalizarPatente(texto: string): string {
  return texto.replace(/[\s.-]/g, "").toUpperCase();
}

function extraerVehiculo(corpus: Corpus): Vehiculo | null {
  const sustantivos = buscar(corpus, SUSTANTIVO_VEHICULO);
  const marcas = buscar(corpus, MARCA).filter((c) => !negada(corpus, c));
  const segmentosConVehiculo = new Set([...sustantivos, ...marcas].map((c) => c.segmento));

  // Un color cuenta solo si el mismo segmento habla de un vehículo ("auto gris").
  const colores = buscar(corpus, COLOR).filter((c) => segmentosConVehiculo.has(c.segmento) && !negada(corpus, c));
  const patentes = [
    ...buscar(corpus, PATENTE_MAYUS, true).map((c) => normalizarPatente(c.original)),
    ...buscar(corpus, PATENTE_DICHA).map((c) => normalizarPatente(c.grupos[0] ?? "")),
  ].filter((p) => p.length === 6);

  const marca = ultima(marcas);
  let marcaModelo: string | null = null;
  if (marca) {
    const modelo = marca.grupos[1];
    marcaModelo = modelo && !NO_MODELO.test(modelo) ? `${marca.grupos[0]} ${modelo}` : (marca.grupos[0] ?? null);
  }
  const color = ultima(colores);
  const sustantivo = ultima(sustantivos);
  const patente = ultima(patentes);

  if (!sustantivo && !marcaModelo && !patente) return null;
  return {
    marca_modelo: marcaModelo,
    color: color ? [color.grupos[0], color.grupos[1]].filter(Boolean).join(" ") : null,
    patente,
    descripcion: sustantivo?.grupos[0] ?? null,
  };
}

// ─── Ocupantes ───────────────────────────────────────────────────────────────

const NUMEROS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };
const OCUPANTES =
  /\b(un|una|uno|dos|tres|cuatro|cinco|seis|\d)\s+(?:personas?|tipos?|sujetos?|hombres?|mujeres?|individuos?|delincuentes?|ocupantes?|jovenes|cabros|gallos|antisociales|encapuchados?)\b/;

function extraerOcupantes(corpus: Corpus): number | null {
  const c = ultima(buscar(corpus, OCUPANTES).filter((x) => !negada(corpus, x)));
  if (!c) return null;
  const palabra = c.grupos[0] ?? "";
  const n = NUMEROS[palabra] ?? Number.parseInt(palabra, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ─── Lugar ───────────────────────────────────────────────────────────────────

const PARADA = "con|cerca|al|hacia|y|en|que|para|por|frente|esquina|a|viene|venia|se|un|una|no|porque|donde|como|ya";
const NOMBRE = `[a-z0-9n.]+(?:\\s+(?!(?:${PARADA})\\b)[a-z0-9n.]+){0,3}`;
const CALLE = new RegExp(
  `\\b(?:avenida|av\\.?|calle|pasaje|psje\\.?|camino|autopista|costanera|plaza)\\s+(?!(?:${PARADA})\\b)${NOMBRE}(?:\\s+(?:con|esquina(?:\\s+con)?)\\s+${NOMBRE})?`,
);
const MAYUS = "[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñ]+";
const HITO = new RegExp(
  `\\b(?:frente a(?:l)?|cerca de(?:l)?|afuera de(?:l)?|al lado de(?:l)?|en el|en la)\\s+(${MAYUS}(?:\\s+(?:de\\s+)?${MAYUS})*)`,
);

function extraerCalles(corpus: Corpus): Coincidencia[] {
  return buscar(corpus, CALLE).filter((c) => !negada(corpus, c));
}

function extraerLugar(corpus: Corpus): string | null {
  const calle = ultima(extraerCalles(corpus));
  if (calle) return limpiarLugar(calle.original);
  const hito = ultima(buscar(corpus, HITO, true));
  return hito?.grupos[0] ? limpiarLugar(hito.grupos[0]) : null;
}

// ─── Huida ───────────────────────────────────────────────────────────────────

const DIRECCIONES: Record<string, DireccionHuida> = {
  norte: "norte",
  sur: "sur",
  oriente: "oriente",
  este: "oriente",
  poniente: "poniente",
  oeste: "poniente",
  nororiente: "nororiente",
  noreste: "nororiente",
  norponiente: "norponiente",
  noroeste: "norponiente",
  suroriente: "suroriente",
  sureste: "suroriente",
  surponiente: "surponiente",
  suroeste: "surponiente",
};
const DIRECCION =
  /\b(?:hacia|al|para el|para|rumbo al|rumbo a|direccion al|direccion|en direccion al)\s+(?:el\s+)?(nororiente|norponiente|suroriente|surponiente|noreste|noroeste|sureste|suroeste|norte|sur|oriente|poniente)\b|\b(?:hacia|al|para|rumbo al)\s+el\s+(este|oeste)\b|\bal\s+(oeste)\b/;
const VERBO_HUIDA =
  /\b(?:huyeron|huyo|escaparon|escapo|arrancaron|arranco|se fueron|se fue|se van|se va|se dieron a la fuga|se arrancaron|salieron arrancando|van hacia|iban hacia)\b/;

function extraerHuida(corpus: Corpus): Huida | null {
  const direccion = ultima(buscar(corpus, DIRECCION).filter((c) => !negada(corpus, c)));
  if (direccion) {
    const palabra = direccion.grupos.find((g) => g !== undefined) ?? "";
    // Punto: la última calle dicha en el mismo segmento, antes de la dirección.
    const calle = ultima(
      extraerCalles(corpus).filter((c) => c.segmento === direccion.segmento && c.fin <= direccion.fin),
    );
    return {
      direccion: DIRECCIONES[palabra] ?? "desconocido",
      punto: calle ? limpiarLugar(calle.original) : null,
      lat: null,
      lon: null,
      hora: null,
    };
  }
  if (buscar(corpus, VERBO_HUIDA).length > 0) {
    return { direccion: "desconocido", punto: null, lat: null, lon: null, hora: null };
  }
  return null;
}

// ─── Incertidumbre ───────────────────────────────────────────────────────────

/** Campos que se pueden extraer. Su nombre va en `incertidumbre` cuando faltan. */
export const CAMPOS_EXTRAIDOS = ["tipo", "lugar", "arma", "vehiculo", "ocupantes", "huida"] as const;

/** Nombres de los datos que faltan. */
export function calcularIncertidumbre(d: Omit<DatosExtraidos, "incertidumbre">): string[] {
  const faltan: string[] = [];
  if (d.tipo === null) faltan.push("tipo");
  if (d.lugar === null) faltan.push("lugar");
  if (d.arma === null) faltan.push("arma");
  if (d.vehiculo === null) faltan.push("vehiculo");
  else {
    if (d.vehiculo.color === null) faltan.push("vehiculo.color");
    if (d.vehiculo.patente === null) faltan.push("vehiculo.patente");
  }
  if (d.ocupantes === null) faltan.push("ocupantes");
  if (d.huida === null) faltan.push("huida");
  else if (d.huida.direccion === "desconocido") faltan.push("huida.direccion");
  return faltan;
}

// ─── Entrada ─────────────────────────────────────────────────────────────────

/** Extrae los datos de la llamada con reglas. Los segmentos van en orden. */
export function extraerPorReglas(segmentos: readonly string[]): DatosExtraidos {
  const corpus = armarCorpus(segmentos.map(sanear));
  const datos = {
    tipo: extraerTipo(corpus),
    arma: extraerArma(corpus),
    vehiculo: extraerVehiculo(corpus),
    ocupantes: extraerOcupantes(corpus),
    huida: extraerHuida(corpus),
    lugar: extraerLugar(corpus),
  };
  return { ...datos, incertidumbre: calcularIncertidumbre(datos) };
}

/** Datos vacíos: nada se sabe todavía. */
export function datosVacios(): DatosExtraidos {
  const datos = { tipo: null, arma: null, vehiculo: null, ocupantes: null, huida: null, lugar: null };
  return { ...datos, incertidumbre: calcularIncertidumbre(datos) };
}
